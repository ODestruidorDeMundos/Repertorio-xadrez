import { describe, expect, it } from 'vitest';
import { formatCardMoveNumbers, moveNumbersForCard } from '../src/move-number.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('move number labels', () => {
  it('derives the actual move number from replay history when ply is stale', () => {
    const card = { ply: 1, replayStartFen: START, replayMoves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6'] };
    expect(formatCardMoveNumbers(card)).toBe('4');
  });

  it('shows every move number when a transposed position occurs on multiple paths', () => {
    const card = {
      ply: 1,
      replayStartFen: START,
      replayMoves: [],
      lines: [
        { replayStartFen: START, replayMoves: [] },
        { replayStartFen: START, replayMoves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6'] }
      ]
    };
    expect(moveNumbersForCard(card)).toEqual([1, 4]);
    expect(formatCardMoveNumbers(card)).toBe('1 / 4');
  });

  it('respects custom FEN fullmove number and side to move', () => {
    const fen = '8/8/8/8/8/8/8/K6k b - - 0 10';
    expect(moveNumbersForCard({ replayStartFen: fen, replayMoves: ['h1h2', 'a1a2'] })).toEqual([11]);
  });

  it('falls back to the stored ply for legacy cards without replay metadata', () => {
    expect(formatCardMoveNumbers({ ply: 8 })).toBe('4');
  });
});
