import { describe, expect, it } from 'vitest';
import { lichessCacheKey, ratingsForMinimum } from '../src/lichess-cache.js';

describe('Lichess statistics cache keys', () => {
  it('normalizes FEN clocks so equivalent positions share a cache entry', () => {
    const first = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const second = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 12 8';
    expect(lichessCacheKey(first)).toBe(lichessCacheKey(second));
  });

  it('includes source and filters so different datasets never collide', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(lichessCacheKey(fen)).not.toBe(lichessCacheKey(fen, { source: 'masters' }));
    expect(lichessCacheKey(fen)).not.toBe(lichessCacheKey(fen, { ratings: [2500], speeds: ['classical'] }));
  });

  it('sorts filter values to keep equivalent queries under the same key', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(lichessCacheKey(fen, { ratings: [2500, 2000], speeds: ['classical', 'rapid'] }))
      .toBe(lichessCacheKey(fen, { ratings: [2000, 2500], speeds: ['rapid', 'classical'] }));
  });
});

describe('Lichess rating groups', () => {
  it.each([
    [1600, [1600, 1800, 2000, 2200, 2500]],
    [1800, [1800, 2000, 2200, 2500]],
    [2000, [2000, 2200, 2500]],
    [2200, [2200, 2500]],
    [2500, [2500]]
  ])('maps %i+ to all Lichess rating groups from that threshold', (minimum, expected) => {
    expect(ratingsForMinimum(minimum)).toEqual(expected);
  });

  it('rejects unsupported rating thresholds', () => {
    expect(() => ratingsForMinimum(1900)).toThrow(RangeError);
  });
});
