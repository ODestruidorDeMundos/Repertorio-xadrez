import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { findSharedTranspositions, mergeSharedMove, classifySharedBlindSpots } from '../src/shared-transpositions.js';

describe('shared repertoire transpositions', () => {
  it('finds the same legal position across other non-archived repertoires', () => {
    const chess = new Chess();
    chess.move('Nf3'); chess.move('Nf6'); chess.move('g3'); chess.move('g6');
    const fen = chess.fen();
    const repertoires = [
      { id: 'reti', name: 'Réti', archived: false },
      { id: 'queen', name: 'Peão-Dama', opening: 'Peão-Dama', archived: false },
      { id: 'old', name: 'Antigo', archived: true }
    ];
    const positions = [
      { id: 'active', repertoireId: 'reti', fen, expectedSan: 'Bg2', expectedUci: 'f1g2' },
      { id: 'queen-card', repertoireId: 'queen', fen, acceptedMoves: [{ san: 'Bg2', uci: 'f1g2' }, { san: 'd4', uci: 'd2d4' }] },
      { id: 'archived-card', repertoireId: 'old', fen, expectedSan: 'c4', expectedUci: 'c2c4' }
    ];
    const result = findSharedTranspositions(fen, 'reti', positions, repertoires);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('Peão-Dama');
    expect(result[0].moves.map(move => move.uci)).toEqual(['f1g2', 'd2d4']);
  });

  it('keeps positions with different side, castling or en-passant rights separate', () => {
    const one = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const two = 'r3k2r/8/8/8/8/8/8/R3K2R w KQ - 0 1';
    const positions = [{ id: 'other', repertoireId: 'other', fen: two, expectedSan: 'Ra2', expectedUci: 'a1a2' }];
    expect(findSharedTranspositions(one, 'active', positions, [{ id: 'other', name: 'Outro' }])).toEqual([]);
  });

  it('adds a selected move while preserving the card schedule and original expected answer', () => {
    const position = {
      id: 'active-card', expectedSan: 'Bg2', expectedUci: 'f1g2',
      acceptedMoves: [{ san: 'Bg2', uci: 'f1g2' }],
      schedule: { dueAt: '2030-01-01T00:00:00.000Z' }, reps: 7, lapses: 2
    };
    const merged = mergeSharedMove(position, {
      san: 'd4', uci: 'd2d4', sourceRepertoireId: 'queen',
      sourceRepertoireName: 'Peão-Dama', sourcePositionId: 'queen-card'
    });
    expect(merged.acceptedMoves.map(move => move.uci)).toEqual(['f1g2', 'd2d4']);
    expect(merged.acceptedMoves[1].sharedFrom.repertoireId).toBe('queen');
    expect(merged.expectedUci).toBe('f1g2');
    expect(merged.schedule).toEqual(position.schedule);
    expect(merged.reps).toBe(7);
    expect(mergeSharedMove(merged, { uci: 'd2d4', san: 'd4' })).toBe(merged);
  });
  it('classifies a missing response as shared knowledge when another repertoire covers it', () => {
    const chess = new Chess(); chess.move('e4');
    const fen = chess.fen();
    const result = classifySharedBlindSpots(
      [{ fen, uci: 'c7c5', san: 'c5', occurrenceProbability: 0.2 }],
      'reti',
      [{ id: 'queen-card', repertoireId: 'queen', fen, acceptedMoves: [{ san: 'c5', uci: 'c7c5' }] }],
      [{ id: 'queen', name: 'Peão-Dama', opening: 'Peão-Dama', archived: false }]
    );
    expect(result.blindSpots).toEqual([]);
    expect(result.sharedKnowledge[0].sharedSources[0].repertoireName).toBe('Peão-Dama');
  });

});
