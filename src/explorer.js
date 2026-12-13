import { Chess } from 'chess.js';
import { normalizeFen } from './pgn.js';

const START_FEN = new Chess().fen();

/**
 * Formats a move using the actual position's FEN, not the representative
 * card stored on a shared node. This keeps move numbers correct after
 * transpositions reached through different move orders.
 */
export function formatExplorerMoveLabel(fen, san) {
  const fields = String(fen ?? '').trim().split(/\\s+/);
  const sideToMove = fields[1];
  const moveNumber = Number(fields[5]);
  if (!Number.isInteger(moveNumber) || moveNumber < 1 || !['w', 'b'].includes(sideToMove)) return san;
  return sideToMove === 'b' ? moveNumber + '... ' + san : moveNumber + '. ' + san;
}

function moveFromUci(chess, uci) {
  if (!uci || uci.length < 4) return null;
  try {
    return chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci.length > 4 ? { promotion: uci[4] } : {})
    });
  } catch {
    return null;
  }
}

/**
 * Builds a repertoire graph from the already imported position cards.
 * Nodes are keyed by the first four FEN fields, so transpositions share
 * one node while every distinct move remains an incoming/outgoing edge.
 * This is a read-only projection: it never changes IndexedDB cards or FSRS.
 */
export function buildExplorerGraph(positions = []) {
  const byKey = new Map();

  const ensureNode = fen => {
    const key = normalizeFen(fen);
    if (!byKey.has(key)) {
      byKey.set(key, { key, fen, position: null, edges: [] });
    }
    return byKey.get(key);
  };

  for (const position of positions) {
    const fen = position.fen ?? position.positionKey;
    if (!fen) continue;
    const node = ensureNode(fen);
    node.position = node.position ?? position;
    node.fen = position.fen ?? node.fen;
  }

  const rootFens = new Map();
  for (const position of positions) {
    if (position.replayStartFen) {
      const key = normalizeFen(position.replayStartFen);
      if (!rootFens.has(key)) rootFens.set(key, position.replayStartFen);
    } else if (Number(position.ply) === 1 && position.fen) {
      const key = normalizeFen(position.fen);
      if (!rootFens.has(key)) rootFens.set(key, position.fen);
    }
  }
  if (!rootFens.size && positions.length) rootFens.set(normalizeFen(START_FEN), START_FEN);

  for (const fen of rootFens.values()) ensureNode(fen);

  // Create edges only after all imported position nodes exist, so a move can
  // point to the same shared node regardless of which PGN line reached it.
  for (const node of [...byKey.values()]) {
    if (!node.position) continue;
    const position = node.position;
    const answers = position.acceptedMoves?.length
      ? position.acceptedMoves
      : (position.expectedUci ? [{ uci: position.expectedUci, san: position.expectedSan }] : []);
    for (const answer of answers) {
      const chess = new Chess(position.fen);
      const move = moveFromUci(chess, answer.uci);
      if (!move) continue;
      const destinationFen = chess.fen();
      const target = ensureNode(destinationFen);
      const edge = {
        uci: answer.uci,
        san: move.san || answer.san || answer.uci,
        from: move.from,
        to: move.to,
        fen: destinationFen,
        target,
        source: node,
        annotations: [...(position.annotations ?? [])],
        comments: [...(position.comments ?? [])],
        sourceGames: [...(position.sourceGames ?? [])]
      };
      if (!node.edges.some(existing => existing.uci === edge.uci && existing.target.key === target.key)) {
        node.edges.push(edge);
      }
    }
  }

  const roots = [...rootFens.values()].map(fen => ensureNode(fen));
  return { roots, nodes: [...byKey.values()], byKey };
}
