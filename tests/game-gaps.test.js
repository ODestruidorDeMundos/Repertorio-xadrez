import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { findGameRepertoireGaps } from '../src/game-gaps.js';

function game(sans, playerColor = 'w') {
  const chess = new Chess();
  const moves = sans.map(san => {
    const before = chess.fen();
    const played = chess.move(san);
    return { san: played.san, uci: played.from + played.to, color: played.color, before, after: chess.fen() };
  });
  return { headers: { White: playerColor === 'w' ? 'me' : 'rival', Black: playerColor === 'b' ? 'me' : 'rival' }, opponent: 'rival', opening: 'Teste', moves };
}
function card(id, fen, answers) {
  return { id, repertoireId: 'rep', fen, acceptedMoves: answers };
}

describe('game repertoire gaps', () => {
  it('groups repeated opponent moves that lead to positions without a card', () => {
    const games = [game(['e4', 'e5', 'Nf3']), game(['e4', 'e5', 'Bc4'])];
    const positions = [card('start', games[0].moves[0].before, [{ uci: 'e2e4', san: 'e4' }])];
    const gaps = findGameRepertoireGaps(games, [{ id: 'rep', color: 'w' }], positions, 'me');
    expect(gaps.missingCards).toHaveLength(1);
    expect(gaps.missingCards[0].san).toBe('e5');
    expect(gaps.missingCards[0].games).toBe(2);
  });

  it('distinguishes a registered position with no prepared continuation', () => {
    const played = game(['e4', 'e5', 'Nf3']);
    const afterReply = played.moves[1].after;
    const gaps = findGameRepertoireGaps([played], [{ id: 'rep', color: 'w' }], [
      card('start', played.moves[0].before, [{ uci: 'e2e4', san: 'e4' }]),
      card('empty', afterReply, [])
    ], 'me');
    expect(gaps.missingCards).toHaveLength(0);
    expect(gaps.noContinuations).toHaveLength(1);
    expect(gaps.noContinuations[0].san).toBe('e5');
  });

  it('recognizes an opponent reply already recorded as a continuation but lacking the next player card', () => {
    const played = game(['e4', 'e5', 'Nf3']);
    const positions = [{
      ...card('start', played.moves[0].before, [{ uci: 'e2e4', san: 'e4' }]),
      continuations: [{ afterUci: 'e2e4', replyUci: 'e7e5', replySan: 'e5' }]
    }];
    const gaps = findGameRepertoireGaps([played], [{ id: 'rep', color: 'w' }], positions, 'me');
    expect(gaps.missingCards).toHaveLength(0);
    expect(gaps.noContinuations).toHaveLength(1);
    expect(gaps.noContinuations[0].san).toBe('e5');
  });

  it('ignores games without matching player color or selected repertoire', () => {
    const played = game(['e4', 'e5', 'Nf3']);
    expect(findGameRepertoireGaps([played], [{ id: 'other', color: 'b' }], [], 'me').missingCards).toHaveLength(0);
    expect(findGameRepertoireGaps([played], [{ id: 'rep', color: 'w' }], [], 'someone-else').missingCards).toHaveLength(0);
  });
});
