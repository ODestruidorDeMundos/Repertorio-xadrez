import { normalizeFen } from './pgn.js';

function statsFor(statsByFen, fen) {
  const key = normalizeFen(fen);
  return statsByFen instanceof Map
    ? statsByFen.get(key) ?? statsByFen.get(fen) ?? null
    : statsByFen?.[key] ?? statsByFen?.[fen] ?? null;
}

function moveGames(move) {
  if (Number.isFinite(move?.games)) return Math.max(0, move.games);
  return Math.max(0, Number(move?.white ?? 0) + Number(move?.draws ?? 0) + Number(move?.black ?? 0));
}

function normalizedMoves(snapshot) {
  const moves = Array.isArray(snapshot?.moves) ? snapshot.moves : [];
  const result = moves.map(move => ({
    uci: String(move.uci ?? '').trim().toLowerCase(),
    games: moveGames(move)
  })).filter(move => move.uci && move.games > 0);
  const total = result.reduce((sum, move) => sum + move.games, 0);
  return total > 0 ? result.map(move => ({ ...move, frequency: move.games / total })) : null;
}

/**
 * Estimates repertoire coverage over real opening paths.
 * Opponent turns use the full Lichess move distribution. On the repertoire
 * side, only saved moves are considered and their weights are normalized
 * against one another, so unrecorded choices by the learner never dilute coverage.
 */
export function calculateRepertoireCoverage(graph, statsByFen, {
  repertoireColor = 'white',
  maxPlies = 20
} = {}) {
  const roots = graph?.roots ?? [];
  if (!roots.length) return { coverage: null, coveredMass: 0, uncoveredMass: 0, unknownMass: 1, dataCompleteness: 0, missingStatistics: 0, maxPlies };

  const nodesByFen = new Map();
  const pending = [...(graph.nodes ?? []), ...roots];
  const visited = new Set();
  while (pending.length) {
    const node = pending.pop();
    if (!node?.key || visited.has(node.key)) continue;
    visited.add(node.key);
    if (node.fen) {
      const key = normalizeFen(node.fen);
      if (!nodesByFen.has(key)) nodesByFen.set(key, { fen: node.fen, edges: new Map() });
      const entry = nodesByFen.get(key);
      for (const edge of node.edges ?? []) {
        const uci = String(edge.uci ?? '').trim().toLowerCase();
        if (uci && edge.target?.fen) {
          entry.edges.set(uci, edge.target);
          pending.push(edge.target);
        }
      }
    }
  }

  const rootKeys = [...new Set(roots.filter(root => root?.fen).map(root => normalizeFen(root.fen)))];
  let layer = new Map(rootKeys.map(key => [key, 1 / rootKeys.length]));
  let uncoveredMass = 0;
  let unknownMass = 0;
  let missingStatistics = 0;

  for (let ply = 0; ply < maxPlies && layer.size; ply += 1) {
    const next = new Map();
    for (const [fenKey, reach] of layer) {
      const nodeInfo = nodesByFen.get(fenKey);
      if (!nodeInfo) {
        unknownMass += reach;
        continue;
      }
      const sideToMove = nodeInfo.fen.trim().split(/\s+/)[1];
      const isOwnTurn = repertoireColor === 'both'
        ? false
        : (repertoireColor === 'white' ? sideToMove === 'w' : sideToMove === 'b');
      const rawStats = statsFor(statsByFen, nodeInfo.fen);
      const moves = normalizedMoves(rawStats);
      if (globalThis.__coverageDebug) console.log({ fenKey, fen: nodeInfo.fen, sideToMove, isOwnTurn, rawStats, moves, edges: [...nodeInfo.edges.keys()] });
      if (!moves) {
        unknownMass += reach;
        missingStatistics += 1;
        continue;
      }
      const edges = nodeInfo.edges;
      if (isOwnTurn) {
        const saved = moves.filter(move => edges.has(move.uci));
        const savedTotal = saved.reduce((sum, move) => sum + move.games, 0);
        if (!savedTotal) {
          unknownMass += reach;
          continue;
        }
        for (const move of saved) {
          const target = edges.get(move.uci);
          const weight = move.games / savedTotal;
          const key = normalizeFen(target.fen);
          next.set(key, (next.get(key) ?? 0) + reach * weight);
        }
      } else {
        for (const move of moves) {
          const branchMass = reach * move.frequency;
          const target = edges.get(move.uci);
          if (!target) {
            uncoveredMass += branchMass;
            continue;
          }
          const key = normalizeFen(target.fen);
          next.set(key, (next.get(key) ?? 0) + branchMass);
        }
      }
    }
    layer = next;
  }

  const coveredMass = [...layer.values()].reduce((sum, value) => sum + value, 0);
  const knownMass = coveredMass + uncoveredMass;
  return {
    coverage: knownMass > 0 ? coveredMass / knownMass : null,
    coveredMass,
    uncoveredMass,
    unknownMass,
    dataCompleteness: Math.max(0, Math.min(1, knownMass)),
    missingStatistics,
    maxPlies
  };
}
