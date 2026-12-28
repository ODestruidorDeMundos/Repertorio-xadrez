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

/**
 * Lichess may encode castling UCI as king-to-rook (e1h1/e1a1),
 * while repertoire cards and chess.js use king-to-destination (e1g1/e1c1).
 * Resolve UCI against legal moves in this exact position so both forms
 * compare as the same move without rewriting stored repertoire data.
 */
function canonicalMoveUci(fen, uci) {
  const value = String(uci ?? '').trim().toLowerCase();
  if (!fen || value.length < 4) return value;
  try {
    const chess = new Chess(fen);
    const legalMoves = chess.moves({ verbose: true });
    for (const move of legalMoves) {
      const standard = move.from + move.to + (move.promotion ?? '');
      if (value === standard) return standard;
      if (move.flags.includes('k') || move.flags.includes('q')) {
        const rank = move.color === 'w' ? '1' : '8';
        const rookSquare = move.flags.includes('k') ? 'h' + rank : 'a' + rank;
        if (value === move.from + rookSquare) return standard;
      }
    }
  } catch {
    // Keep unknown/malformed UCI values comparable as supplied.
  }
  return value;
}

function getMoveStats(snapshot) {
  if (!snapshot) return null;
  const moves = Array.isArray(snapshot) ? snapshot : snapshot.moves;
  if (!Array.isArray(moves) || !moves.length) return null;
  const normalized = moves.map(move => ({ ...move, uci: String(move.uci ?? ''), games: moveCount(move) }))
    .filter(move => move.uci && move.games > 0);
  const reportedTotal = Number(snapshot.total) || (Number(snapshot.white) + Number(snapshot.draws) + Number(snapshot.black));
  const listedTotal = normalized.reduce((sum, move) => sum + move.games, 0);
  // The API's position total can be smaller than the sum of listed moves in
  // partial/inconsistent snapshots. Use the larger denominator so displayed
  // frequencies and propagated probability mass never exceed 100%.
  const total = reportedTotal > 0 ? Math.max(reportedTotal, listedTotal) : listedTotal;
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
      if (answer?.uci) covered.add(canonicalMoveUci(candidate.fen, answer.uci));
    }
    if (candidate.position?.expectedUci) {
      covered.add(canonicalMoveUci(candidate.fen, candidate.position.expectedUci));
    }
    for (const edge of candidate.edges ?? []) {
      if (edge?.uci) covered.add(canonicalMoveUci(candidate.fen, edge.uci));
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
        repertoireMovesByFen.get(key).add(canonicalMoveUci(chess.fen(), continuation.replyUci));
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
      if (answer?.uci) covered.add(canonicalMoveUci(fen, answer.uci));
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

    const sideToMove = String(node.fen).trim().split(/\\s+/)[1];
    const edges = node.edges ?? [];
    const moves = getMoveStats(readStats(statsByFen, node.fen));
    if (!moves) {
      // Without a snapshot we cannot estimate the opponent's distribution or
      // the learner's relative choice among saved alternatives. Stop here:
      // following arbitrary PGN edges would manufacture unsupported paths.
      missingStatistics++;
      continue;
    }
    scannedPositions++;
    const moveByUci = new Map(moves.map(move => [
      canonicalMoveUci(node.fen, move.uci), move
    ]));

    if (opponentColors.has(sideToMove)) {
      const coveredMoves = repertoireMovesByFen.get(normalizeFen(node.fen)) ?? new Set();
      for (const move of moves) {
        const occurrenceProbability = current.probability * move.frequency;
        const normalizedMoveUci = canonicalMoveUci(node.fen, move.uci);
        const coveredEdges = edges.filter(edge =>
          canonicalMoveUci(node.fen, edge.uci) === normalizedMoveUci
        );
        if (!coveredMoves.has(normalizedMoveUci) &&
            (move.frequency >= minMoveFrequency || occurrenceProbability >= minReachProbability)) {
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
        // Only continue through a move that is both in the saved repertoire
        // and present in this exact Lichess/Masters snapshot. A missing move
        // is a blind-spot leaf, never a gateway to an invented continuation.
        for (const edge of coveredEdges) {
          queue.push({
            node: edge.target,
            probability: occurrenceProbability,
            path: [...current.path, edge.san]
          });
        }
      }
    } else {
      // On the learner's turn, distribute probability only among saved
      // repertoire edges represented in this snapshot. Normalize their
      // frequencies within the saved choices, as the coverage estimator does.
      const savedEdges = edges.map(edge => ({
        edge,
        uci: canonicalMoveUci(node.fen, edge.uci),
        move: moveByUci.get(canonicalMoveUci(node.fen, edge.uci))
      })).filter(item => item.move && repertoireMovesByFen
        .get(normalizeFen(node.fen))?.has(item.uci));
      const savedTotal = savedEdges.reduce((sum, item) => sum + item.move.games, 0);
      if (!savedTotal) continue;
      for (const item of savedEdges) {
        queue.push({
          node: item.edge.target,
          probability: current.probability * item.move.games / savedTotal,
          path: [...current.path, item.edge.san]
        });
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
