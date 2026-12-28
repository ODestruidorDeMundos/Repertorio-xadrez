import { normalizeFen } from './pgn.js';

/** Return positions from selected active repertoires of one side only. */
export function selectExplorerPositions(positions = [], repertoires = [], color, selectedIds = []) {
  if (!['w', 'b'].includes(color)) return [];
  const allowed = new Set(repertoires
    .filter(repertoire => !repertoire.archived && repertoire.color === color && selectedIds.includes(repertoire.id))
    .map(repertoire => repertoire.id));
  if (!allowed.size) return [];
  return positions.filter(position => allowed.has(position.repertoireId));
}

/** Merge same-FEN cards for a read-only combined explorer graph. */
export function aggregateExplorerPositions(positions = []) {
  const grouped = new Map();
  for (const position of positions) {
    const fen = position.fen ?? position.positionKey;
    if (!fen) continue;
    const key = normalizeFen(fen);
    const current = grouped.get(key);
    if (!current) {
      grouped.set(key, {
        ...position,
        lines: [...(position.lines ?? [])],
        acceptedMoves: [...(position.acceptedMoves ?? [])],
        sourceGames: [...(position.sourceGames ?? [])],
        continuations: [...(position.continuations ?? [])],
        repertoireIds: [position.repertoireId]
      });
      continue;
    }
    const moves = new Map([...(current.acceptedMoves ?? []), ...(position.acceptedMoves ?? [])]
      .filter(move => move?.uci).map(move => [move.uci, move]));
    const lines = new Map([...(current.lines ?? []), ...(position.lines ?? [])]
      .map(line => [JSON.stringify([line.sourceGroupId, line.game, line.path, line.uci, line.replayMoves]), line]));
    current.acceptedMoves = [...moves.values()];
    current.lines = [...lines.values()];
    current.sourceGames = [...new Set([...(current.sourceGames ?? []), ...(position.sourceGames ?? [])])];
    const continuations = new Map([...(current.continuations ?? []), ...(position.continuations ?? [])]
      .filter(item => item?.afterUci && item?.replyUci)
      .map(item => [JSON.stringify([item.afterUci, item.replyUci, item.resultingFen ?? null]), item]));
    current.continuations = [...continuations.values()];
    current.repertoireIds = [...new Set([...(current.repertoireIds ?? []), position.repertoireId])];
  }
  return [...grouped.values()];
}
