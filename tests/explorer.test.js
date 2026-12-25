import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { parsePgnCollection, normalizeFen } from '../src/pgn.js';
import { buildExplorerGraph, countUniqueExplorerPositions, findExplorerMoveEdges, formatExplorerMoveLabel } from '../src/explorer.js';

describe('repertoire explorer graph', () => {
  it('builds legal move edges and reaches the exact resulting FEN', () => {
    const parsed = parsePgnCollection('[Event "Explorer"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 *');
    const graph = buildExplorerGraph(parsed.positions);
    const root = graph.roots[0];
    const e4 = root.edges.find(edge => edge.san === 'e4');

    expect(e4).toBeTruthy();
    expect(e4.target.fen).toBe(e4.fen);
    expect(e4.target.position.expectedSan).toBe('e5');
    const expected = new Chess();
    expected.move('e4');
    expect(normalizeFen(e4.fen)).toBe(normalizeFen(expected.fen()));
  });

  it('gives accepted alternative moves a structural branch deletion selector', () => {
    const pgn = ['[Event "Accepted alternative"]', '[Result "*"]', '', '1. e4 c5 *'].join('\n');
    const parsed = parsePgnCollection(pgn);
    const firstGraph = buildExplorerGraph(parsed.positions);
    const e4 = firstGraph.roots[0].edges.find(edge => edge.san === 'e4');
    const afterE4 = parsed.positions.find(position => normalizeFen(position.fen ?? position.positionKey) === normalizeFen(e4.fen));
    afterE4.acceptedMoves = [...(afterE4.acceptedMoves ?? []), { san: 'e6', uci: 'e7e6' }];

    const graph = buildExplorerGraph(parsed.positions);
    const rootE4 = graph.roots[0].edges.find(edge => edge.san === 'e4');
    const e6 = rootE4.target.edges.find(edge => edge.san === 'e6');

    expect(e6.lineSelector.prefixUci).toEqual(['e2e4', 'e7e6']);
    expect(e6.lineSelector.game).toBe(1);
  });

  it('stitches a later PGN start position onto an already built shared path', () => {
    const initial = new Chess();
    const afterE4 = new Chess();
    afterE4.move('e4');
    const afterE4E5 = new Chess();
    afterE4E5.move('e4');
    afterE4E5.move('e5');
    const positions = [
      {
        id: 'after-e4',
        fen: afterE4.fen(),
        lines: [{
          sourceGroupId: 'shared-source',
          game: 1,
          path: 'mainline',
          replayStartFen: initial.fen(),
          replayMoves: [],
          uci: 'e2e4',
          san: 'e4'
        }]
      },
      {
        id: 'after-e5',
        fen: afterE4E5.fen(),
        lines: [{
          sourceGroupId: 'shared-source',
          game: 2,
          path: 'mainline',
          replayStartFen: afterE4.fen(),
          replayMoves: [],
          uci: 'e7e5',
          san: 'e5'
        }]
      }
    ];

    const graph = buildExplorerGraph(positions);
    const e4 = graph.roots[0].edges.find(edge => edge.uci === 'e2e4');

    expect(graph.roots).toHaveLength(1);
    expect(e4).toBeTruthy();
    expect(e4.target.edges.map(edge => edge.uci)).toContain('e7e5');
  });

  it('finds the recorded continuations for a move played on the board', () => {
    const parsed = parsePgnCollection('[Event "Board navigation"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *');
    const graph = buildExplorerGraph(parsed.positions);
    const root = graph.roots[0];

    expect(findExplorerMoveEdges(graph, root.fen, 'e2e4', root.key).map(edge => edge.san)).toEqual(['e4']);
    expect(findExplorerMoveEdges(graph, root.fen, 'd2d4', root.key)).toHaveLength(0);
  });

  it('finds repertoire moves recorded on another path node for the same position', () => {
    const fen = new Chess().fen();
    const target = { key: 'target', fen, edges: [] };
    const exactPath = { key: 'selected-path', fen, edges: [] };
    const otherPath = {
      key: 'other-path',
      fen,
      edges: [{ uci: 'e2e4', san: 'e4', source: null, target: { key: 'after-e4' } }]
    };
    otherPath.edges[0].source = otherPath;
    const graph = {
      nodes: [exactPath, otherPath, target],
      byKey: new Map([[exactPath.key, exactPath], [otherPath.key, otherPath], [target.key, target]])
    };

    expect(findExplorerMoveEdges(graph, fen, 'e2e4', exactPath.key)).toHaveLength(1);
  });

  it('can find a continuation by position when free exploration reaches a transposed node', () => {
    const parsed = parsePgnCollection('[Event "Transposed lookup"]\n[Result "*"]\n\n1. Nf3 Nf6 2. g3 g6 3. Bg2 *');
    const graph = buildExplorerGraph(parsed.positions);
    const afterNf3 = graph.roots[0].edges.find(edge => edge.san === 'Nf3').target;

    expect(findExplorerMoveEdges(graph, afterNf3.fen, 'g8f6').map(edge => edge.san)).toContain('Nf6');
  });

  it('keeps transposed routes separate and links the alternative to the principal line', () => {
    const pgn = [
      '[Event "Route A"]\n[Result "*"]\n\n1. Nf3 Nf6 2. g3 g6 3. Bg2 *',
      '[Event "Route B"]\n[Result "*"]\n\n1. g3 g6 2. Nf3 Nf6 3. d4 *'
    ].join('\n\n');
    const parsed = parsePgnCollection(pgn);
    const graph = buildExplorerGraph(parsed.positions);
    const transpositionEdges = graph.nodes.flatMap(node => node.edges).filter(edge => edge.transposition);

    expect(transpositionEdges).toHaveLength(1);
    expect(transpositionEdges[0].target.primary).toBe(true);
    expect(transpositionEdges[0].target.position.acceptedMoves.map(move => move.san)).toContain('Bg2');
    expect(transpositionEdges[0].target.edges.map(edge => edge.san)).toContain('Bg2');
    expect(transpositionEdges[0].target.edges.map(edge => edge.san)).toContain('d4');
  });

  it('provides structural deletion selectors for legacy PGN lines without import IDs', () => {
    const parsed = parsePgnCollection('[Event "Legacy line"]\n[Result "*"]\n\n1. d4 d5 2. c4 e6 *');
    const graph = buildExplorerGraph(parsed.positions);
    const root = graph.roots[0];
    const firstMove = root.edges.find(edge => edge.uci === 'd2d4');

    expect(firstMove.sourceGroupId).toBeNull();
    expect(firstMove.lineSelector).toMatchObject({
      sourceGroupId: null,
      game: 1,
      path: 'mainline'
    });
    expect(firstMove.lineSelector.replayStartFen).toBeTruthy();
  });

  it('attaches an exact prefix selector to an individual alternative branch', () => {
    const parsed = parsePgnCollection('[Event "Branch deletion"]\n[Result "*"]\n\n1. e4 c5 (1... e6 2. d4 d5) 2. Nf3 *');
    const graph = buildExplorerGraph(parsed.positions);
    const afterE4 = graph.roots[0].edges.find(edge => edge.san === 'e4').target;
    const e6 = afterE4.edges.find(edge => edge.san === 'e6');

    expect(e6.lineSelector.prefixUci).toEqual(['e2e4', 'e7e6']);
    expect(e6.lineSelector.game).toBe(1);
    expect(e6.lineSelector.replayStartFen).toBeTruthy();
  });

  it('keeps separately imported PGN roots identifiable for tree deletion', () => {
    const pgn = '[Event "Imported line"]\n[Result "*"]\n\n1. d4 d5 2. c4 e6 *';
    const first = parsePgnCollection(pgn, { importId: 'import-a' });
    const second = parsePgnCollection(pgn, { importId: 'import-b' });
    const mergedPositions = new Map();
    for (const position of [...first.positions, ...second.positions]) {
      const key = normalizeFen(position.fen);
      const existing = mergedPositions.get(key);
      if (existing) {
        existing.lines.push(...position.lines);
      } else {
        mergedPositions.set(key, { ...position, lines: [...(position.lines ?? [])] });
      }
    }
    const graph = buildExplorerGraph([...mergedPositions.values()]);
    const root = graph.roots[0];
    const d4Edges = root.edges.filter(edge => edge.uci === 'd2d4');

    expect(d4Edges).toHaveLength(1);
    expect(d4Edges[0].target.edges[0].target.edges.map(edge => edge.san)).toContain('c4');
    expect(d4Edges[0].lineSources.map(selector => selector.sourceGroupId).sort()).toEqual(['import-a:1', 'import-b:1']);
  });

  it('adds a structural deletion selector to accepted moves on legacy cards without line metadata', () => {
    const chess = new Chess();
    chess.move('e4');
    const position = {
      id: 'legacy-after-e4',
      fen: chess.fen(),
      positionKey: normalizeFen(chess.fen()),
      replayStartFen: new Chess().fen(),
      replayMoves: ['e2e4'],
      expectedSan: 'e5',
      expectedUci: 'e7e5',
      acceptedMoves: [
        { san: 'e5', uci: 'e7e5' },
        { san: 'e6', uci: 'e7e6' }
      ],
      sourceGames: [1]
    };
    const graph = buildExplorerGraph([position]);
    const afterE4 = graph.nodes.find(node => normalizeFen(node.fen) === normalizeFen(position.fen));
    const e6 = afterE4.edges.find(edge => edge.uci === 'e7e6');

    expect(e6.lineSelector.prefixUci).toEqual(['e2e4', 'e7e6']);
    expect(e6.lineSelector.replayStartFen).toBe(position.replayStartFen);
  });

  it('keeps positions with different castling or en-passant rights separate', () => {
    const one = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const two = 'r3k2r/8/8/8/8/8/8/R3K2R w KQ - 0 1';
    const graph = buildExplorerGraph([
      { id: 'a', fen: one, positionKey: normalizeFen(one), replayStartFen: one, replayMoves: [], ply: 1, color: 'w', acceptedMoves: [] },
      { id: 'b', fen: two, positionKey: normalizeFen(two), replayStartFen: two, replayMoves: [], ply: 1, color: 'w', acceptedMoves: [] }
    ]);
    expect(graph.roots).toHaveLength(2);
    expect(graph.roots[0].key).not.toBe(graph.roots[1].key);
  });
  it('formats move numbers from the actual FEN, not the shared node card', () => {
    const chess = new Chess();
    ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'].forEach(san => chess.move(san));
    expect(formatExplorerMoveLabel(chess.fen(), 'Be2')).toBe('4. Be2');

    chess.move('d3');
    expect(formatExplorerMoveLabel(chess.fen(), 'Be7')).toBe('4... Be7');
  });

  it('shows explicitly accepted alternative moves that were not in the imported PGN tree', () => {
    const parsed = parsePgnCollection('[Event "Expansion"]\n[Result "*"]\n\n1. e4 e6 2. d4 d5 3. e5 *');
    const position = parsed.positions.find(item => item.expectedSan === 'e5');
    position.acceptedMoves.push({ san: 'Nd2', uci: 'b1d2', source: 'lichess-expansion' });
    const graph = buildExplorerGraph(parsed.positions);
    const node = graph.nodes.find(item => normalizeFen(item.fen) === normalizeFen(position.fen));
    expect(node.edges.map(edge => edge.san)).toContain('Nd2');
    expect(findExplorerMoveEdges(graph, position.fen, 'b1d2', node.key)).toHaveLength(1);
  });

  it('counts each stored position once when multiple tree paths reference its card', () => {
    const sharedCard = { id: 'card-1', fen: new Chess().fen() };
    const otherCard = { id: 'card-2', fen: new Chess().fen() };
    const graph = { nodes: [
      { position: sharedCard },
      { position: sharedCard },
      { position: otherCard },
      { position: null }
    ] };
    expect(countUniqueExplorerPositions(graph)).toBe(2);
  });

});
