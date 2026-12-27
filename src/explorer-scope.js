/** Return positions from selected active repertoires of one side only. */
export function selectExplorerPositions(positions = [], repertoires = [], color, selectedIds = []) {
  if (!['w', 'b'].includes(color)) return [];
  const allowed = new Set(repertoires
    .filter(repertoire => !repertoire.archived && repertoire.color === color && selectedIds.includes(repertoire.id))
    .map(repertoire => repertoire.id));
  if (!allowed.size) return [];
  return positions.filter(position => allowed.has(position.repertoireId));
}
