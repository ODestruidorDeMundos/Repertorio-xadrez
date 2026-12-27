import { Chess } from 'chess.js';
import { normalizeFen } from './pgn.js';

function readStats(statsByFen, fen) {
  const key = normalizeFen(fen);
  if (statsByFen instanceof Map) return statsByFen.get(key) ?? statsByFen.get(fen) ?? null;
  return statsByFen?.[key] ?? statsByFen?.[fen] ?? null;
}

function moveCount(move) {
  if (Number.isFinite(move?.games)) return Math.max(0, move.games);
  return Math.max(0, Number(move?.white ?? 0) + Number(move?.draws ?? 0) + Number(move?.black ?? 0));
}

function getMoveStats(snapshot) {
  if (!snapshot) return null;
  const moves = Array.isArray(snapshot) ? snapshot : snapshot.moves;
  if (!Array.isArray(moves) || !moves.length) return null;
  const normalized = moves.map(move => ({ ...move, uci: String(move.uci ?? ''), games: moveCount(move) }))
    .filter(move => move.uci && move.games > 0);
  const reportedTotal = Number(snapshot.total) || (Number(snapshot.white) + Number(snapshot.draws) + Number(snapshot.black));
  const total = reportedTotal > 0 ? reportedTotal : normalized.reduce((sum, move) => sum + move.games, 0);
  if (!total) return null;
  return normalized.map(move => ({ ...move, frequency: move.games / total }));
}

/**
 * Finds popular opponent moves missing from the repertoire tree.
 * Probabilities are conditional on the supplied opening-statistics snapshots;
 * own-side choices are not assigned an invented probability.
 */
export function scanBlindSpots(graph, {
  statsByFen = new Map(),
  repertoirePositions = [],
  repertoireColor = 'white',
  minMoveFrequency = 0.10,
  minReachProbability = 0.02,
  maxResults = 100
} = {}) {
  const roots = graph?.roots ?? [];
  if (!roots.length) return { blindSpots: [], scannedPositions: 0, missingStatistics: 0 };

  const opponentColors = repertoireColor === 'white' ? new Set(['b'])
    : repertoireColor === 'black' ? new Set(['w']) : new Set(['w', 'b']);
  // The explorer graph is path-oriented: one FEN can have several node objects
  // (different PGN routes/transpositions). Coverage must be checked across all
  // those representations, otherwise a known move can be mislabeled.
  const repertoireMovesByFen = new Map();
  const allNodes = new Map();
  const pendingNodes = [...(graph?.nodes ?? []), ...roots];
  while (pendingNodes.length) {
    const candidate = pendingNodes.pop();
    if (!candidate?.key || allNodes.has(candidate.key)) continue;
    allNodes.set(candidate.key, candidate);
    for (const edge of candidate.edges ?? []) if (edge?.target) pendingNodes.push(edge.target);
  }
  for (const candidate of allNodes.values()) {
    if (!candidate?.fen) continue;
    const key = normalizeFen(candidate.fen);
    if (!repertoireMovesByFen.has(key)) repertoireMovesByFen.set(key, new Set());
    const covered = repertoireMovesByFen.get(key);
    // Cards preserve every accepted answer even when the path-oriented
    // explorer cannot represent every answer as an outgoing tree edge.
    const acceptedMoves = candidate.position?.acceptedMoves ?? [];
    for (const answer of acceptedMoves) {
      if (answer?.uci) covered.add(String(answer.uci).trim().toLowerCase());
    }
    if (candidate.position?.expectedUci) {
      covered.add(String(candidate.position.expectedUci).trim().toLowerCase());
    }
    for (const edge of candidate.edges ?? []) {
      if (edge?.uci) covered.add(String(edge.uci).trim().toLowerCase());
    }
  }
  // Older/imported repertoire records can retain opponent replies in
  // continuations even when their corresponding path edge or acceptedMoves
  // entry is absent. Reconstruct the position after afterUci and register
  // replyUci there, so an already-known reply is not reported as a blind spot.
  for (const position of repertoirePositions ?? []) {
    const fen = position?.fen ?? position?.positionKey;
    if (!fen || !Array.isArray(position.continuations)) continue;
    for (const continuation of position.continuations) {
      if (!continuation?.afterUci || !continuation?.replyUci) continue;
      try {
        const chess = new Chess(fen);
        const afterUci = String(continuation.afterUci).trim().toLowerCase();
        const first = chess.move({
          from: afterUci.slice(0, 2),
          to: afterUci.slice(2, 4),
          ...(afterUci.length > 4 ? { promotion: afterUci[4] } : {})
        });
        if (!first) continue;
        const key = normalizeFen(chess.fen());
        if (!repertoireMovesByFen.has(key)) repertoireMovesByFen.set(key, new Set());
        repertoireMovesByFen.get(key).add(String(continuation.replyUci).trim().toLowerCase());
      } catch {
        // Ignore malformed legacy continuation metadata; no stored data changes.
      }
    }
  }
  // The path-oriented explorer graph may contain only one node for a
  // transposed FEN, while IndexedDB can contain several independent cards
  // (one per accepted move) for that same position. Include every stored
  // position in the active repertoire when determining move coverage.
  for (const position of repertoirePositions ?? []) {
    const fen = position?.fen ?? position?.positionKey;
    if (!fen) continue;
    const key = normalizeFen(fen);
    if (!repertoireMovesByFen.has(key)) repertoireMovesByFen.set(key, new Set());
    const covered = repertoireMovesByFen.get(key);
    const acceptedMoves = position.acceptedMoves?.length
      ? position.acceptedMoves
      : position.expectedUci ? [{ uci: position.expectedUci }] : [];
    for (const answer of acceptedMoves) {
      if (answer?.uci) covered.add(String(answer.uci).trim().toLowerCase());
    }
  }
  const queue = roots.map(node => ({ node, probability: 1, path: [] }));
  const bestProbability = new Map();
  const blindSpots = [];
  let scannedPositions = 0;
  let missingStatistics = 0;

  while (queue.length) {
    const current = queue.shift();
    const node = current.node;
    if (!node?.fen) continue;
    const previous = bestProbability.get(node.key) ?? -1;
    if (current.probability <= previous + 1e-9) continue;
    bestProbability.set(node.key, current.probability);

    const sideToMove = String(node.fen).trim().split(/\s+/)[1];
    const edges = node.edges ?? [];
    if (opponentColors.has(sideToMove)) {
      const moves = getMoveStats(readStats(statsByFen, node.fen));
      const coveredMoves = repertoireMovesByFen.get(normalizeFen(node.fen)) ?? new Set();
      if (!moves) {
        missingStatistics++;
        for (const edge of edges) queue.push({ node: edge.target, probability: current.probability, path: [...current.path, edge.san] });
        continue;
      }
      scannedPositions++;
      for (const move of moves) {
        const occurrenceProbability = current.probability * move.frequency;
        const coveredEdges = edges.filter(edge => String(edge.uci ?? '').trim().toLowerCase() === move.uci.trim().toLowerCase());
        if (!coveredMoves.has(move.uci.trim().toLowerCase()) && (move.frequency >= minMoveFrequency || occurrenceProbability >= minReachProbability)) {
          blindSpots.push({
            fen: node.fen,
            nodeKey: node.key,
            san: move.san ?? move.uci,
            uci: move.uci,
            games: move.games,
            frequency: move.frequency,
            reachProbability: current.probability,
            occurrenceProbability,
            whiteWins: Number(move.white ?? 0),
            draws: Number(move.draws ?? 0),
            blackWins: Number(move.black ?? 0),
            path: current.path
          });
        }
        for (const edge of coveredEdges) {
          queue.push({ node: edge.target, probability: occurrenceProbability, path: [...current.path, edge.san] });
        }
      }
      // Do not invent a probability for a move absent from the statistics.
      for (const edge of edges) {
        if (!moves.some(move => move.uci === edge.uci)) {
          queue.push({ node: edge.target, probability: current.probability, path: [...current.path, edge.san] });
        }
      }
    } else {
      // The learner chooses among their repertoire moves; each branch remains
      // a possible route, without pretending those choices are equally likely.
      for (const edge of edges) {
        queue.push({ node: edge.target, probability: current.probability, path: [...current.path, edge.san] });
      }
    }
  }

  blindSpots.sort((a, b) => b.occurrenceProbability - a.occurrenceProbability || b.frequency - a.frequency || b.games - a.games);
  return {
    blindSpots: blindSpots.slice(0, Math.max(1, maxResults)),
    scannedPositions,
    missingStatistics
  };
}

export function formatProbability(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 }).format(value ?? 0);
}
