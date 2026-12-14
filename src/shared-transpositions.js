import { normalizeFen } from './pgn.js';
import { LEGACY_REPERTOIRE_ID } from './storage.js';

/**
 * Finds matching positions in other active repertoires.
 * FEN identity intentionally keeps side-to-move, castling and en-passant rights.
 */
export function findSharedTranspositions(fen, activeRepertoireId, positions = [], repertoires = []) {
  if (!fen || !activeRepertoireId) return [];
  const target = normalizeFen(fen);
  const visibleRepertoires = new Map(repertoires
    .filter(item => !item.archived && item.id !== activeRepertoireId)
    .map(item => [item.id, item]));
  const groups = new Map();

  for (const position of positions) {
    const repertoireId = position.repertoireId ?? LEGACY_REPERTOIRE_ID;
    const repertoire = visibleRepertoires.get(repertoireId);
    const positionFen = position.fen ?? position.positionKey;
    if (!repertoire || !positionFen || normalizeFen(positionFen) !== target) continue;
    if (!groups.has(repertoireId)) {
      groups.set(repertoireId, {
        repertoireId,
        name: repertoire.name,
        opening: repertoire.opening ?? '',
        moves: [],
        positionIds: []
      });
    }
    const group = groups.get(repertoireId);
    if (position.id) group.positionIds.push(position.id);
    const answers = position.acceptedMoves?.length
      ? position.acceptedMoves
      : position.expectedUci ? [{ san: position.expectedSan, uci: position.expectedUci }] : [];
    for (const answer of answers) {
      const uci = String(answer.uci ?? '').trim().toLowerCase();
      if (!uci || group.moves.some(move => move.uci === uci)) continue;
      group.moves.push({
        san: answer.san ?? answer.expectedSan ?? uci,
        uci,
        sourcePositionId: position.id ?? null,
        sourceRepertoireId: repertoireId,
        sourceRepertoireName: repertoire.name
      });
    }
  }
  return [...groups.values()].filter(group => group.moves.length);
}

/** Add one explicitly selected answer without touching scheduling or review history. */
export function mergeSharedMove(position, move) {
  if (!position?.id || !move?.uci) throw new Error('Posição ou lance compartilhado inválido.');
  const current = position.acceptedMoves?.length
    ? position.acceptedMoves
    : position.expectedUci ? [{ san: position.expectedSan, uci: position.expectedUci }] : [];
  const uci = String(move.uci).trim().toLowerCase();
  if (current.some(answer => String(answer.uci ?? '').trim().toLowerCase() === uci)) return position;
  return {
    ...position,
    acceptedMoves: [...current, {
      san: move.san,
      uci,
      sharedFrom: {
        repertoireId: move.sourceRepertoireId,
        repertoireName: move.sourceRepertoireName,
        positionId: move.sourcePositionId ?? null
      }
    }]
  };
}

/** Move detector findings already covered elsewhere into a separate, actionable group. */
export function classifySharedBlindSpots(blindSpots = [], activeRepertoireId, positions = [], repertoires = []) {
  const missing = [];
  const sharedKnowledge = [];
  for (const item of blindSpots) {
    const matches = findSharedTranspositions(item.fen, activeRepertoireId, positions, repertoires)
      .flatMap(group => group.moves
        .filter(move => move.uci === String(item.uci ?? '').toLowerCase())
        .map(move => ({
          repertoireId: group.repertoireId,
          repertoireName: group.name,
          opening: group.opening,
          positionId: move.sourcePositionId
        })));
    if (matches.length) sharedKnowledge.push({ ...item, sharedSources: matches });
    else missing.push(item);
  }
  return { blindSpots: missing, sharedKnowledge };
}
