import { describe, expect, it } from 'vitest';
import { findExpansionSuggestions, mergeExpansionSuggestion } from '../src/expansion-suggestions.js';

const FEN_WHITE = 'rnbqkbnr/ppp2ppp/4p3/3p4/3P4/8/PPP2PPP/RNBQKBNR w KQkq - 0 3';
const FEN_BLACK = 'rnbqkbnr/ppp2ppp/4p3/3p4/3P4/8/PPP2PPP/RNBQKBNR b KQkq - 0 3';

function node(key, fen, position, edges = []) { return { key, fen, position, edges }; }

describe('expansion suggestions', () => {
  it('suggests popular missing moves only for the repertoire owner turn', () => {
    const position = { id: 'p1', acceptedMoves: [{ san: 'e5', uci: 'e7e5' }] };
    const root = node('n1', FEN_WHITE, position);
    const stats = new Map([[FEN_WHITE, { total: 1000, moves: [
      { san: 'e5', uci: 'e7e5', white: 600, draws: 100, black: 100 },
      { san: 'Nd2', uci: 'b1d2', white: 100, draws: 50, black: 50 }
    ] }]]);
    const result = findExpansionSuggestions({ roots: [root], nodes: [root] }, stats, { repertoireColor: 'white', minGames: 10 });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ san: 'Nd2', positionId: 'p1', frequency: 0.2 });
  });

  it('does not suggest unrelated first moves from the standard initial position', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const root = node('start', start, { id: 'start-card', acceptedMoves: [{ san: 'e4', uci: 'e2e4' }] });
    const stats = new Map([[start, { total: 100, moves: [{ san: 'd4', uci: 'd2d4', white: 40, draws: 10, black: 10 }] }]]);
    expect(findExpansionSuggestions({ roots: [root], nodes: [root] }, stats, { repertoireColor: 'white', minGames: 1 })).toEqual([]);
  });

  it('does not suggest moves for the opponent side in a white repertoire', () => {
    const root = node('n1', FEN_BLACK, { id: 'p2', acceptedMoves: [] });
    const stats = new Map([[FEN_BLACK, { total: 100, moves: [{ san: 'Nf6', uci: 'g8f6', white: 20, draws: 10, black: 10 }] }]]);
    expect(findExpansionSuggestions({ roots: [root], nodes: [root] }, stats, { repertoireColor: 'white', minGames: 1 })).toEqual([]);
  });

  it('does not suggest a move accepted by another stored card with the same FEN', () => {
    const graphPosition = { id: 'graph-card', acceptedMoves: [] };
    const root = node('same-fen', FEN_WHITE, graphPosition);
    const stats = new Map([[FEN_WHITE, { total: 100, moves: [
      { san: 'O-O', uci: 'e1g1', white: 50, draws: 0, black: 0 },
      { san: 'Nd2', uci: 'b1d2', white: 20, draws: 0, black: 0 }
    ] }]]);
    const repertoirePositions = [
      { id: 'separate-card', fen: FEN_WHITE, acceptedMoves: [{ san: 'O-O', uci: 'e1g1' }] }
    ];
    const result = findExpansionSuggestions(
      { roots: [root], nodes: [root] }, stats,
      { repertoireColor: 'white', minGames: 1, repertoirePositions }
    );
    expect(result.map(item => item.uci)).toEqual(['b1d2']);
  });

  it('merges a selected move without changing the FSRS schedule or counters', () => {
    const position = { id: 'p3', expectedSan: 'e5', expectedUci: 'e7e5', acceptedMoves: [{ san: 'e5', uci: 'e7e5' }], schedule: { dueAt: '2030-01-01' }, reps: 7, lapses: 2 };
    const merged = mergeExpansionSuggestion(position, { san: 'Nd2', uci: 'b1d2' });
    expect(merged.acceptedMoves.map(move => move.uci)).toEqual(['e7e5', 'b1d2']);
    expect(merged.schedule).toEqual(position.schedule);
    expect(merged.reps).toBe(7);
    expect(merged.lapses).toBe(2);
    expect(merged.expectedUci).toBe('e7e5');
  });

  it('does not duplicate a move already covered by another transposition path', () => {
    const first = node('a', FEN_WHITE, { id: 'p1', acceptedMoves: [{ san: 'Nd2', uci: 'b1d2' }] });
    const second = node('b', FEN_WHITE, { id: 'p2', acceptedMoves: [] });
    const stats = new Map([[FEN_WHITE, { total: 100, moves: [{ san: 'Nd2', uci: 'b1d2', white: 50, draws: 0, black: 0 }] }]]);
    expect(findExpansionSuggestions({ roots: [first, second], nodes: [first, second] }, stats, { repertoireColor: 'white', minGames: 1 })).toEqual([]);
  });
});
