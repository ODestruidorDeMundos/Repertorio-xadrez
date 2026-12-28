import { describe, expect, it } from 'vitest';
import { parseStockfishInfo } from '../src/stockfish.js';

describe('Stockfish UCI information parser', () => {
  it('reads centipawn evaluations and principal variations', () => {
    expect(parseStockfishInfo('info depth 15 seldepth 21 score cp 34 nodes 100 pv e2e4 e7e5')).toEqual({
      depth: 15, cp: 34, mate: null, pv: ['e2e4', 'e7e5']
    });
  });

  it('reads mate scores', () => {
    expect(parseStockfishInfo('info depth 18 score mate -3 pv e2e4')).toEqual({
      depth: 18, cp: null, mate: -3, pv: ['e2e4']
    });
  });

  it('ignores unrelated UCI output', () => {
    expect(parseStockfishInfo('readyok')).toBeNull();
  });
});
