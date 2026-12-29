import { describe, expect, it } from 'vitest';
import { classifyTrainingMove, selectTrainingPositions, trainingUci } from '../v6-prototype/training.js';

describe('V6.2 — treino 3D', () => {
  const positions = [
    { id: 1, repertoireId: 'openings-w', color: 'w', fen: 'start-w', acceptedMoves: [{ uci: 'e2e4' }] },
    { id: 2, repertoireId: 'openings-w', color: 'b', fen: 'start-b', acceptedMoves: [{ uci: 'e7e5' }] },
    { id: 3, repertoireId: 'openings-w', color: 'w', fen: 'no-answer', acceptedMoves: [] },
    { id: 4, repertoireId: 'legacy-default', color: 'w', fen: 'legacy', acceptedMoves: [{ uci: 'd2d4' }] },
    { id: 5, repertoireId: 'openings-w', color: 'w', acceptedMoves: [{ uci: 'c2c4' }] }
  ];

  it('seleciona somente posições do repertório e da cor escolhidos, com lance cadastrado e FEN', () => {
    expect(selectTrainingPositions(positions, 'openings-w', 'w').map(item => item.id)).toEqual([1]);
    expect(selectTrainingPositions(positions, 'openings-w', 'b').map(item => item.id)).toEqual([2]);
    expect(selectTrainingPositions(positions, 'legacy-default', 'w').map(item => item.id)).toEqual([4]);
  });

  it('reconhece qualquer lance aceito sem diferenciar maiúsculas', () => {
    const position = positions[0];
    expect(classifyTrainingMove(position, 'e2e4')).toBe('accepted');
    expect(classifyTrainingMove(position, 'E2E4')).toBe('accepted');
    expect(classifyTrainingMove(position, 'd2d4')).toBe('outside');
    expect(classifyTrainingMove(null, 'e2e4')).toBe('outside');
  });

  it('converte um lance legal em UCI, incluindo promoção', () => {
    expect(trainingUci({ from: 'e7', to: 'e8', promotion: 'q' })).toBe('e7e8q');
    expect(trainingUci({ from: 'e2', to: 'e4' })).toBe('e2e4');
    expect(trainingUci(null)).toBe('');
  });
});
