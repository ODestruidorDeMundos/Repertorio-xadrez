import { describe, expect, it } from 'vitest';
import { parseStockfishInfo, describeStockfishEvaluation } from '../src/stockfish.js';

describe('Stockfish UCI information parser', () => {
  it('reads centipawn evaluations and principal variations', () => {
    expect(parseStockfishInfo('info depth 15 seldepth 21 score cp 34 nodes 100 pv e2e4 e7e5')).toEqual({
      depth: 15, multipv: 1, cp: 34, mate: null, nodes: 100, timeMs: 0, nps: 0, pv: ['e2e4', 'e7e5']
    });
  });

  it('reads mate scores', () => {
    expect(parseStockfishInfo('info depth 18 score mate -3 pv e2e4')).toEqual({
      depth: 18, multipv: 1, cp: null, mate: -3, nodes: 0, timeMs: 0, nps: 0, pv: ['e2e4']
    });
  });

  it('reads MultiPV index and engine telemetry', () => {
    expect(parseStockfishInfo('info depth 20 multipv 2 score cp -18 nodes 250000 time 4200 nps 59523 pv d2d4 d7d5')).toEqual({
      depth: 20, multipv: 2, cp: -18, mate: null, nodes: 250000, timeMs: 4200, nps: 59523, pv: ['d2d4', 'd7d5']
    });
  });

  it('ignores unrelated UCI output', () => {
    expect(parseStockfishInfo('readyok')).toBeNull();
  });
});

describe('Stockfish human evaluation', () => {
  it('labels small centipawn differences as balanced', () => {
    expect(describeStockfishEvaluation(24, null)).toEqual({ key: 'equal', label: 'Posição equilibrada' });
    expect(describeStockfishEvaluation(-24, null).key).toBe('equal');
  });
  it('identifies white or black advantage outside the balance threshold', () => {
    expect(describeStockfishEvaluation(25, null).label).toBe('Vantagem das Brancas');
    expect(describeStockfishEvaluation(-25, null).label).toBe('Vantagem das Negras');
  });
  it('identifies forced mate from the white perspective', () => {
    expect(describeStockfishEvaluation(null, 3).label).toBe('Mate forçado para as Brancas');
    expect(describeStockfishEvaluation(null, -2).label).toBe('Mate forçado para as Negras');
  });
  it('handles unavailable evaluation', () => {
    expect(describeStockfishEvaluation(null, null).key).toBe('unknown');
  });
});
