import { describe, expect, it } from 'vitest';
import { calculateRepertoireCoverage } from '../src/repertoire-coverage.js';

function node(key, fen, edges = [], position = null) {
  return {
    key,
    fen,
    position,
    edges: edges.map(([uci, target]) => ({ uci, target }))
  };
}

const whiteRootFen = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
const blackAfterE2 = '4k3/8/8/8/8/8/4K3/8 b - - 1 1';
const blackAfterD2 = '4k3/8/8/8/8/8/3K4/8 b - - 1 1';
const afterBlackE7 = '8/4k3/8/8/8/8/4K3/8 w - - 2 2';

const key = fen => fen.split(' ').slice(0, 4).join(' ');

describe('calculateRepertoireCoverage', () => {
  it('counts opponent moves by their complete Lichess probability distribution', () => {
    const finish = node('finish', afterBlackE7);
    const afterOwnMove = node('after-own', blackAfterE2, [['e8e7', finish]]);
    const root = node('root', whiteRootFen, [['e1e2', afterOwnMove]]);
    const graph = { roots: [root], nodes: [root, afterOwnMove, finish] };
    const stats = new Map([
      [key(whiteRootFen), { moves: [{ uci: 'e1e2', games: 100 }] }],
      [key(blackAfterE2), { total: 100, moves: [{ uci: 'e8e7', games: 80 }, { uci: 'e8d8', games: 20 }] }]
    ]);

    const result = calculateRepertoireCoverage(graph, stats, { repertoireColor: 'white', maxPlies: 2 });
    expect(result.coverage).toBeCloseTo(0.8);
    expect(result.coveredMass).toBeCloseTo(0.8);
    expect(result.uncoveredMass).toBeCloseTo(0.2);
  });

  it('recognizes every acceptedMoves answer even when the explorer has no edge for it', () => {
    const finish = node('finish', afterBlackE7);
    const afterPopular = node('popular', blackAfterE2, [['e8e7', finish]]);
    const afterRare = node('rare', blackAfterD2);
    const root = node('root', whiteRootFen, [], {
      expectedUci: 'e1e2',
      acceptedMoves: [{ uci: 'e1e2' }, { uci: 'e1d2' }]
    });
    const graph = { roots: [root], nodes: [root, afterPopular, afterRare, finish] };
    const stats = new Map([
      [key(whiteRootFen), { moves: [
        { uci: 'e1e2', games: 90 },
        { uci: 'e1d2', games: 10 },
        { uci: 'e1f2', games: 900 }
      ] }],
      [key(blackAfterE2), { moves: [{ uci: 'e8e7', games: 100 }] }],
      [key(blackAfterD2), { moves: [{ uci: 'e8d8', games: 100 }] }]
    ]);

    const result = calculateRepertoireCoverage(graph, stats, { repertoireColor: 'white', maxPlies: 2 });
    expect(result.coveredMass).toBeCloseTo(0.9);
    expect(result.uncoveredMass).toBeCloseTo(0.1);
    expect(result.coverage).toBeCloseTo(0.9);
  });

  it('uses expectedUci as a saved answer when acceptedMoves is absent', () => {
    const afterOwnMove = node('after-own', blackAfterE2);
    const root = node('root', whiteRootFen, [], { expectedUci: 'e1e2' });
    const graph = { roots: [root], nodes: [root, afterOwnMove] };
    const stats = new Map([
      [key(whiteRootFen), { moves: [{ uci: 'e1e2', games: 100 }] }],
      [key(blackAfterE2), { moves: [{ uci: 'e8e7', games: 100 }] }]
    ]);

    const result = calculateRepertoireCoverage(graph, stats, { repertoireColor: 'white', maxPlies: 1 });
    expect(result.coveredMass).toBeCloseTo(1);
    expect(result.coverage).toBeCloseTo(1);
  });

  it('counts probability omitted from the move list as uncovered, not as covered', () => {
    const finish = node('finish', afterBlackE7);
    const afterOwnMove = node('after-own', blackAfterE2, [['e8e7', finish]]);
    const root = node('root', whiteRootFen, [['e1e2', afterOwnMove]]);
    const stats = new Map([
      [key(whiteRootFen), { moves: [{ uci: 'e1e2', games: 100 }] }],
      [key(blackAfterE2), { total: 100, moves: [{ uci: 'e8e7', games: 70 }, { uci: 'e8d8', games: 20 }] }]
    ]);

    const result = calculateRepertoireCoverage({ roots: [root], nodes: [root, afterOwnMove, finish] }, stats, {
      repertoireColor: 'white',
      maxPlies: 2
    });
    expect(result.coveredMass).toBeCloseTo(0.7);
    expect(result.uncoveredMass).toBeCloseTo(0.3);
    expect(result.coverage).toBeCloseTo(0.7);
  });

  it('reports missing statistics as unknown instead of uncovered', () => {
    const root = node('root', whiteRootFen);
    const result = calculateRepertoireCoverage({ roots: [root], nodes: [root] }, new Map(), {
      repertoireColor: 'white',
      maxPlies: 1
    });
    expect(result.coverage).toBeNull();
    expect(result.unknownMass).toBe(1);
    expect(result.dataCompleteness).toBe(0);
  });

  it('merges transposed roots with the same normalized FEN instead of counting twice', () => {
    const rootA = node('root-a', whiteRootFen);
    const rootB = node('root-b', '4k3/8/8/8/8/8/8/4K3 w - - 12 30');
    const afterOwnMoveA = node('after-a', blackAfterE2, [['e8e7', node('finish-a', afterBlackE7)]]);
    const afterOwnMoveB = node('after-b', '4k3/8/8/8/8/8/4K3/8 b - - 12 30', [['e8e7', node('finish-b', '8/4k3/8/8/8/8/4K3/8 w - - 13 31')]]);
    rootA.edges.push({ uci: 'e1e2', target: afterOwnMoveA });
    rootB.edges.push({ uci: 'e1e2', target: afterOwnMoveB });
    const graph = { roots: [rootA, rootB], nodes: [rootA, rootB, afterOwnMoveA, afterOwnMoveB] };
    const stats = new Map([
      [key(whiteRootFen), { moves: [{ uci: 'e1e2', games: 100 }] }],
      [key(blackAfterE2), { moves: [{ uci: 'e8e7', games: 100 }] }]
    ]);

    const result = calculateRepertoireCoverage(graph, stats, { repertoireColor: 'white', maxPlies: 2 });
    expect(result.coveredMass).toBeCloseTo(1);
    expect(result.coverage).toBeCloseTo(1);
  });

  it('reports coverage and evaluable probability after every half-move', () => {
    const finish = node('finish', afterBlackE7);
    const afterOwnMove = node('after-own', blackAfterE2, [['e8e7', finish]]);
    const root = node('root', whiteRootFen, [['e1e2', afterOwnMove]]);
    const stats = new Map([
      [key(whiteRootFen), { moves: [{ uci: 'e1e2', games: 100 }] }],
      [key(blackAfterE2), { total: 100, moves: [{ uci: 'e8e7', games: 80 }, { uci: 'e8d8', games: 20 }] }]
    ]);

    const result = calculateRepertoireCoverage({ roots: [root], nodes: [root, afterOwnMove, finish] }, stats, {
      repertoireColor: 'white',
      maxPlies: 2
    });

    expect(result.progress).toHaveLength(2);
    expect(result.progress[0].ply).toBe(1);
    expect(result.progress[0].coverage).toBeCloseTo(1);
    expect(result.progress[1].ply).toBe(2);
    expect(result.progress[1].coverage).toBeCloseTo(0.8);
    expect(result.progress[1].dataCompleteness).toBeCloseTo(1);
  });

});


describe('findLargestCoverageDrops', () => {
  it('returns the largest adjacent declines in descending order', async () => {
    const { findLargestCoverageDrops } = await import('../src/repertoire-coverage.js');
    const result = findLargestCoverageDrops([
      { ply: 1, coverage: 0.95 },
      { ply: 2, coverage: 0.75 },
      { ply: 3, coverage: 0.21 },
      { ply: 4, coverage: 0.18 },
      { ply: 5, coverage: 0.055 },
      { ply: 6, coverage: 0.011 }
    ], 3);
    expect(result.map(item => [item.fromPly, item.toPly])).toEqual([[2, 3], [1, 2], [4, 5]]);
    expect(result[0].drop).toBeCloseTo(0.54);
    expect(result[1].drop).toBeCloseTo(0.2);
    expect(result[2].drop).toBeCloseTo(0.125);
  });

  it('ignores missing values and non-declining transitions', async () => {
    const { findLargestCoverageDrops } = await import('../src/repertoire-coverage.js');
    const drops = findLargestCoverageDrops([
      { ply: 1, coverage: null },
      { ply: 2, coverage: 0.5 },
      { ply: 3, coverage: 0.6 },
      { ply: 4, coverage: 0.4 }
    ]);
    expect(drops).toHaveLength(1);
    expect(drops[0]).toMatchObject({ fromPly: 3, toPly: 4, coverageBefore: 0.6, coverageAfter: 0.4 });
    expect(drops[0].drop).toBeCloseTo(0.2);
  });
});
