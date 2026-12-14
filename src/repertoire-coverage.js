import { Chess } from 'chess.js';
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
  const sum = result.reduce((total, move) => total + move.games, 0);
  if (!sum) return null;
  const reportedTotal = Number(snapshot?.total);
  // The position total can include games not represented in the move list.
  // Never let a malformed/inconsistent total make probabilities exceed 100%.
  const denominator = reportedTotal > 0 ? Math.max(reportedTotal, sum) : sum;
  return result.map(move => ({ ...move, frequency: move.games / denominator }));
}

function applyUci(fen, uci) {
  try {
    if (!uci || uci.length < 4) return null;
    const chess = new Chess(fen);
    const move = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci.length > 4 ? { promotion: uci[4] } : {})
    });
    return move ? chess.fen() : null;
  } catch {
    return null;
  }
}

function addMass(target, key, mass) {
  if (mass <= 0) return;
  target.set(key, (target.get(key) ?? 0) + mass);
}

/**
 * Estimates the probability that a game remains inside the saved repertoire.
 * Opponent turns use the complete Lichess move distribution. On the learner's
 * turns, only accepted/saved moves are considered and their frequencies are
 * normalized among those saved alternatives.
 *
 * Saved moves are collected from both graph edges and card.acceptedMoves /
 * card.expectedUci. This matters because the explorer is path-oriented and
 * does not necessarily create an edge for every accepted answer on a card.
 */
export function calculateRepertoireCoverage(graph, statsByFen, {
  repertoireColor = 'white',
  maxPlies = 20
} = {}) {
  const roots = graph?.roots ?? [];
  if (!roots.length) {
    return {
      coverage: null, coveredMass: 0, uncoveredMass: 0, unknownMass: 1,
      dataCompleteness: 0, missingStatistics: 0, maxPlies
    };
  }

  // Canonicalize by normalized FEN so transpositions share one probability state.
  const nodesByFen = new Map();
  const pending = [...(graph?.nodes ?? []), ...roots];
  const visited = new Set();

  while (pending.length) {
    const node = pending.pop();
    if (!node?.key || visited.has(node.key)) continue;
    visited.add(node.key);
    if (!node.fen) continue;

    const fenKey = normalizeFen(node.fen);
    if (!nodesByFen.has(fenKey)) {
      nodesByFen.set(fenKey, { fen: node.fen, savedMoves: new Set(), targets: new Map() });
    }
    const entry = nodesByFen.get(fenKey);
    const position = node.position;

    for (const answer of position?.acceptedMoves ?? []) {
      const uci = String(answer?.uci ?? '').trim().toLowerCase();
      if (uci) entry.savedMoves.add(uci);
    }
    const expectedUci = String(position?.expectedUci ?? '').trim().toLowerCase();
    if (expectedUci) entry.savedMoves.add(expectedUci);

    for (const edge of node.edges ?? []) {
      const uci = String(edge?.uci ?? '').trim().toLowerCase();
      if (!uci || !edge.target?.fen) continue;
      entry.savedMoves.add(uci);
      entry.targets.set(uci, normalizeFen(edge.target.fen));
      pending.push(edge.target);
    }
  }

  // Accepted moves that have no explicit tree edge still have a deterministic
  // resulting position. Derive it legally so their probability can continue.
  for (const entry of nodesByFen.values()) {
    for (const uci of entry.savedMoves) {
      if (entry.targets.has(uci)) continue;
      const targetFen = applyUci(entry.fen, uci);
      if (targetFen) entry.targets.set(uci, normalizeFen(targetFen));
    }
  }

  const rootKeys = [...new Set(roots.filter(root => root?.fen).map(root => normalizeFen(root.fen)))];
  if (!rootKeys.length) {
    return {
      coverage: null, coveredMass: 0, uncoveredMass: 0, unknownMass: 1,
      dataCompleteness: 0, missingStatistics: 0, maxPlies
    };
  }

  let layer = new Map(rootKeys.map(key => [key, 1 / rootKeys.length]));
  let uncoveredMass = 0;
  let unknownMass = 0;
  let missingStatistics = 0;
  const progress = [];

  for (let ply = 0; ply < maxPlies && layer.size; ply += 1) {
    const next = new Map();

    for (const [fenKey, reach] of layer) {
      const nodeInfo = nodesByFen.get(fenKey);
      if (!nodeInfo) {
        // A saved move reached a position with no repertoire card/continuation.
        unknownMass += reach;
        continue;
      }

      const moves = normalizedMoves(statsFor(statsByFen, nodeInfo.fen));
      if (!moves) {
        unknownMass += reach;
        missingStatistics += 1;
        continue;
      }

      const sideToMove = nodeInfo.fen.trim().split(/\s+/)[1];
      const isOwnTurn = repertoireColor === 'both'
        ? false
        : (repertoireColor === 'white' ? sideToMove === 'w' : sideToMove === 'b');

      if (isOwnTurn) {
        // Learner choices are restricted to saved moves; normalize only across
        // those alternatives, never across moves absent from the repertoire.
        const saved = moves.filter(move => nodeInfo.savedMoves.has(move.uci) && nodeInfo.targets.has(move.uci));
        const savedTotal = saved.reduce((total, move) => total + move.games, 0);
        if (!savedTotal) {
          unknownMass += reach;
          continue;
        }
        for (const move of saved) {
          addMass(next, nodeInfo.targets.get(move.uci), reach * move.games / savedTotal);
        }
      } else {
        let representedFrequency = 0;
        for (const move of moves) {
          const branchMass = reach * move.frequency;
          representedFrequency += move.frequency;
          if (!nodeInfo.savedMoves.has(move.uci)) {
            uncoveredMass += branchMass;
            continue;
          }
          const targetKey = nodeInfo.targets.get(move.uci);
          if (!targetKey) {
            // A card says the move is accepted, but it could not be replayed
            // legally. Do not falsely call it covered or uncovered.
            unknownMass += branchMass;
            continue;
          }
          addMass(next, targetKey, branchMass);
        }
        // If the Explorer's position total exceeds the sum of listed moves,
        // the unlisted probability is real but has no repertoire match.
        uncoveredMass += reach * Math.max(0, 1 - representedFrequency);
      }
    }

    layer = next;
    const coveredAtPly = [...layer.values()].reduce((total, value) => total + value, 0);
    const knownAtPly = coveredAtPly + uncoveredMass;
    progress.push({
      ply: ply + 1,
      coveredMass: coveredAtPly,
      uncoveredMass,
      unknownMass,
      coverage: knownAtPly > 0 ? coveredAtPly / knownAtPly : null,
      dataCompleteness: Math.max(0, Math.min(1, knownAtPly))
    });
  }

  // Probability mass that survives all plies is fully covered through the horizon.
  const coveredMass = [...layer.values()].reduce((total, value) => total + value, 0);
  const knownMass = coveredMass + uncoveredMass;
  return {
    coverage: knownMass > 0 ? coveredMass / knownMass : null,
    coveredMass,
    uncoveredMass,
    unknownMass,
    dataCompleteness: Math.max(0, Math.min(1, knownMass)),
    missingStatistics,
    maxPlies,
    progress
  };
}


/** Return the largest adjacent declines in the per-ply coverage curve. */
export function findLargestCoverageDrops(progress, limit = 3) {
  const drops = [];
  for (let index = 1; index < (progress ?? []).length; index += 1) {
    const previous = progress[index - 1];
    const current = progress[index];
    if (!Number.isFinite(previous?.coverage) || !Number.isFinite(current?.coverage)) continue;
    const drop = previous.coverage - current.coverage;
    if (drop <= 0) continue;
    drops.push({
      fromPly: previous.ply,
      toPly: current.ply,
      coverageBefore: previous.coverage,
      coverageAfter: current.coverage,
      drop
    });
  }
  return drops.sort((a, b) => b.drop - a.drop || a.fromPly - b.fromPly).slice(0, Math.max(0, limit));
}
