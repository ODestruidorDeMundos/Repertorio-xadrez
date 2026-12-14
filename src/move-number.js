/**\n * A transposed FEN can occur at several move numbers; retain every PGN path.\n * Prefer replay history over a stale first-path ply saved on older cards.\n */
export function moveNumbersForCard(card) {
  const numbers = new Set();
  const addContext = (replayMoves, startFen) => {
    if (!Array.isArray(replayMoves) || !startFen) return;
    const parts = String(startFen).trim().split(/\s+/);
    const fullmove = Math.max(1, Number(parts[5]) || 1);
    const startingPly = (fullmove - 1) * 2 + (parts[1] === 'b' ? 2 : 1);
    numbers.add(Math.ceil((startingPly + replayMoves.length) / 2));
  };
  addContext(card?.replayMoves, card?.replayStartFen);
  for (const line of card?.lines ?? []) addContext(line.replayMoves, line.replayStartFen);
  if (!numbers.size) numbers.add(Math.ceil(Number(card?.ply || 1) / 2));
  return [...numbers].sort((a, b) => a - b);
}

export function formatCardMoveNumbers(card) {
  return moveNumbersForCard(card).join(' / ');
}
