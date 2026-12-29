import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { buildEndgameCard, mirrorEndgameFen } from '../src/endgame-cards.js';

const FEN = '8/8/8/3k4/8/4K3/4P3/8 w - - 0 1';

describe('endgame study cards', () => {
  it('mirrors ranks and colors while changing the side to move', () => {
    const mirrored = mirrorEndgameFen(FEN);
    expect(mirrored).toBe('8/4p3/4k3/8/3K4/8/8/8 b - - 0 1');
    expect(() => new Chess(mirrored)).not.toThrow();
  });

  it('swaps castling rights and mirrors the en-passant rank', () => {
    expect(mirrorEndgameFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq e6 0 1'))
      .toBe('r3k2r/8/8/8/8/8/8/R3K2R b KQkq e3 0 1');
  });

  it('validates a solution from the supplied starting FEN', () => {
    const card = buildEndgameCard({
      title: 'Rei e peão contra rei',
      question: 'Qual é o próximo plano?',
      theme: 'Técnica de finais',
      difficulty: 'beginner',
      fen: FEN,
      solutionPgn: '1. Kf2 Kd4',
      solutionComment: 'Ative o rei.',
      mirrorEnabled: true
    });
    expect(card.contentType).toBe('endgame');
    expect(card.solutionMoves.map(move => move.san)).toEqual(['Kf2', 'Kd4']);
    expect(card.solutionMoves[1].fen).toBeTruthy();
    expect(card.mirrorEnabled).toBe(true);
  });

  it('rejects an illegal solution move', () => {
    expect(() => buildEndgameCard({
      title: 'Teste',
      question: 'Qual lance?',
      fen: FEN,
      solutionPgn: '1. Qh5'
    })).toThrow(/solução contém PGN ou lance ilegal/i);
  });
});
