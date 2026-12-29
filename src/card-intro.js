import { Chess } from 'chess.js';

const INITIAL_FEN = new Chess().fen();

function normalizePath(moves) {
  return Array.isArray(moves)
    ? moves.filter(move => typeof move === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(move))
    : [];
}

/**
 * Plans the shortest legal replay from the previously shown card to the next.
 * Paths are PGN UCI sequences from replayStartFen to the card's position.
 */
export function planCardIntro(previous, next) {
  const nextMoves = normalizePath(next?.replayMoves);
  const nextStartFen = next?.replayStartFen || INITIAL_FEN;
  if (!nextMoves.length) return { startFen: nextStartFen, moves: [], sharedPly: 0 };

  const previousMoves = normalizePath(previous?.replayMoves);
  const previousAnswer = typeof previous?.moveUci === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(previous.moveUci)
    ? previous.moveUci.toLowerCase()
    : null;
  if (previousAnswer) previousMoves.push(previousAnswer);
  const sameRoot = Boolean(previous && (previous.replayStartFen || INITIAL_FEN) === nextStartFen);
  let sharedPly = 0;
  if (sameRoot) {
    while (sharedPly < previousMoves.length && sharedPly < nextMoves.length &&
      previousMoves[sharedPly] === nextMoves[sharedPly]) sharedPly++;
  }

  const game = new Chess(nextStartFen);
  try {
    for (let index = 0; index < sharedPly; index++) {
      const uci = nextMoves[index];
      const move = game.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci.length > 4 ? { promotion: uci[4].toLowerCase() } : {})
      });
      if (!move) throw new Error('Invalid shared replay path');
    }
  } catch {
    return { startFen: nextStartFen, moves: nextMoves, sharedPly: 0 };
  }

  return { startFen: game.fen(), moves: nextMoves.slice(sharedPly), sharedPly };
}
