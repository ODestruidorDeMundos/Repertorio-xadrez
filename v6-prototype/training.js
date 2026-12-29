export function selectTrainingPositions(positions, repertoireId, color) {
  return (positions ?? []).filter(position =>
    (position.repertoireId ?? 'legacy-default') === repertoireId &&
    position.color === color &&
    Array.isArray(position.acceptedMoves) &&
    position.acceptedMoves.length > 0 &&
    typeof position.fen === 'string' &&
    position.fen.trim().length > 0
  );
}

export function trainingUci(move) {
  if (!move?.from || !move?.to) return '';
  return String(move.from) + String(move.to) + (move.promotion ?? '');
}

export function classifyTrainingMove(position, uci) {
  if (!position || !uci) return 'outside';
  const candidate = String(uci).toLowerCase();
  return (position.acceptedMoves ?? []).some(move =>
    String(move.uci ?? '').toLowerCase() === candidate
  ) ? 'accepted' : 'outside';
}
