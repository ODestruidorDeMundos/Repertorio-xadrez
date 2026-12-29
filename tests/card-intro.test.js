import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { planCardIntro } from '../src/card-intro.js';

const root = new Chess().fen();
const firstPath = ['e2e4', 'e7e5', 'f2f4', 'e5f4'];
const firstCard = { replayStartFen: root, replayMoves: firstPath, moveUci: 'g1f3' };

describe('reprodução incremental da preparação', () => {
  it('reproduz a linha inteira no primeiro card', () => {
    const plan = planCardIntro(null, firstCard);
    expect(plan.moves).toEqual(firstPath);
    expect(plan.sharedPly).toBe(0);
    expect(plan.startFen).toBe(root);
  });

  it('reproduz somente os lances novos no card seguinte', () => {
    const next = { replayStartFen: root, replayMoves: [...firstPath, 'g1f3', 'g7g5'] };
    const plan = planCardIntro(firstCard, next);
    expect(plan.moves).toEqual(['g7g5']);
    expect(plan.sharedPly).toBe(5);
    const expected = new Chess();
    for (const uci of [...firstPath, 'g1f3']) expected.move({ from: uci.slice(0,2), to: uci.slice(2,4) });
    expect(plan.startFen).toBe(expected.fen());
  });

  it('reaproveita somente o ancestral comum ao trocar de variante', () => {
    const branch = { replayStartFen: root, replayMoves: [...firstPath.slice(0, 3), 'd7d6'] };
    const plan = planCardIntro(firstCard, branch);
    expect(plan.sharedPly).toBe(3);
    expect(plan.moves).toEqual(['d7d6']);
  });

  it('reproduz a linha inteira quando a posição inicial é diferente', () => {
    const customRoot = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const next = { replayStartFen: customRoot, replayMoves: firstPath };
    const plan = planCardIntro(firstCard, next);
    expect(plan.sharedPly).toBe(0);
    expect(plan.moves).toEqual(firstPath);
  });

  it('não tenta reproduzir dados de caminho inválidos', () => {
    const plan = planCardIntro(null, { replayStartFen: root, replayMoves: ['invalid'] });
    expect(plan.moves).toEqual([]);
  });
});
