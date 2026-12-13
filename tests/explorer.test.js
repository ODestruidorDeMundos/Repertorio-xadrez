import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { parsePgnCollection, normalizeFen } from '../src/pgn.js';
import { buildExplorerGraph } from '../src/explorer.js';

describe('repertoire explorer graph', () => {
  it('builds legal move edges and reaches the exact resulting FEN', () => {
    const parsed = parsePgnCollection('[Event "Explorer"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 *');
    const graph = buildExplorerGraph(parsed.positions);
    const root = graph.roots[0];
    const e4 = root.edges.find(edge => edge.san === 'e4');

    expect(e4).toBeTruthy();
    expect(e4.target.fen).toBe(e4.fen);
    expect(e4.target.position.expectedSan).toBe('e5');
    expect(normalizeFen(e4.fen)).toBe(normalizeFen(new Chess().move('e4') && new Chess('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1').fen()));
  });

  it('unifies transposed positions reached through different move orders', () => {
    const pgn = [
      '[Event "Route A"]\n[Result "*"]\n\n1. Nf3 d5 2. g3 Nf6 3. Bg2 *',
      '[Event "Route B"]\n[Result "*"]\n\n1. g3 Nf6 2. Nf3 d5 3. d4 *'
    ].join('\n\n');
    const parsed = parsePgnCollection(pgn);
    const graph = buildExplorerGraph(parsed.positions);
    const shared = graph.nodes.find(node =>
      node.position?.acceptedMoves?.some(move => move.san === 'Bg2') &&
      node.position?.acceptedMoves?.some(move => move.san === 'd4')
    );
    const incoming = graph.nodes.flatMap(node => node.edges).filter(edge => edge.target === shared);

    expect(shared).toBeTruthy();
    expect(incoming.length).toBeGreaterThan(1);
    expect(shared.position.sourceGames).toEqual([1, 2]);
  });

  it('keeps positions with different castling or en-passant rights separate', () => {
    const one = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const two = 'r3k2r/8/8/8/8/8/8/R3K2R w KQ - 0 1';
    const graph = buildExplorerGraph([
      { id: 'a', fen: one, positionKey: normalizeFen(one), replayStartFen: one, replayMoves: [], ply: 1, color: 'w', expectedUci: 'e1e2', acceptedMoves: [] },
      { id: 'b', fen: two, positionKey: normalizeFen(two), replayStartFen: two, replayMoves: [], ply: 1, color: 'w', expectedUci: 'e1e2', acceptedMoves: [] }
    ]);
    expect(graph.roots).toHaveLength(2);
    expect(graph.roots[0].key).not.toBe(graph.roots[1].key);
  });
});
