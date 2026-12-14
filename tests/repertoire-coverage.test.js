import { describe, expect, it } from 'vitest';
import { calculateRepertoireCoverage } from '../src/repertoire-coverage.js';

function node(key, fen, edges = []) {
  const result = { key, fen, edges: [] };
  result.edges = edges.map(([uci, target]) => ({ uci, target }));
  return result;
}
const whiteRootFen = '8/8/8/8/8/8/4k3/4K3 w - - 0 1';
const blackFen = '8/8/8/8/8/8/4k3/4K3 b - - 0 1';
const nextWhiteFen = '8/8/8/8/8/8/4k3/4K3 w - - 1 2';

describe('calculateRepertoireCoverage', () => {
  it('counts only opponent moves and treats missing opponent moves as uncovered', () => {
    const finish = node('finish', nextWhiteFen);
    const covered = node('covered', blackFen, [['e2e3', finish]]);
    const root = node('root', whiteRootFen, [['e1e2', covered]]);
    const graph = { roots: [root], nodes: [root, covered, finish] };
    const stats = new Map([
      [whiteRootFen.split(' ').slice(0, 4).join(' '), { moves: [{ uci: 'e1e2', games: 100 }] }],
      [blackFen.split(' ').slice(0, 4).join(' '), { moves: [{ uci: 'e2e3', games: 80 }, { uci: 'e2d3', games: 20 }] }]
    ]);
    const result = calculateRepertoireCoverage(graph, stats, { repertoireColor: 'white', maxPlies: 2 });
    expect(result.coverage).toBeCloseTo(0.8);
    expect(result.uncoveredMass).toBeCloseTo(0.2);
  });

  it('weights only saved own alternatives by their Lichess frequency', () => {
    const rareBlackFen = '8/8/8/8/8/8/3k4/4K3 b - - 0 1';
    const finish = node('finish', nextWhiteFen);
    const afterPopular = node('popular', blackFen, [['e2e3', finish]]);
    const afterRare = node('rare', rareBlackFen);
    const root = node('root', whiteRootFen, [['e1e2', afterPopular], ['e1d2', afterRare]]);
    const graph = { roots: [root], nodes: [root, afterPopular, afterRare, finish] };
    const stats = new Map([
      [whiteRootFen.split(' ').slice(0, 4).join(' '), { moves: [{ uci: 'e1e2', games: 90 }, { uci: 'e1d2', games: 10 }, { uci: 'e1f2', games: 900 }] }],
      [blackFen.split(' ').slice(0, 4).join(' '), { moves: [{ uci: 'e2e3', games: 100 }] }],
      [rareBlackFen.split(' ').slice(0, 4).join(' '), { moves: [{ uci: 'd2d3', games: 100 }] }]
    ]);
    const result = calculateRepertoireCoverage(graph, stats, { repertoireColor: 'white', maxPlies: 2 });
    expect(result.coveredMass).toBeCloseTo(0.9);
    expect(result.uncoveredMass).toBeCloseTo(0.1);
    expect(result.coverage).toBeCloseTo(0.9);
  });

  it('reports missing statistics as unknown instead of uncovered', () => {
    const root = node('root', whiteRootFen, []);
    const result = calculateRepertoireCoverage({ roots: [root], nodes: [root] }, new Map(), { repertoireColor: 'white' });
    expect(result.coverage).toBeNull();
    expect(result.unknownMass).toBe(1);
    expect(result.dataCompleteness).toBe(0);
  });

  it('merges transpositions by normalized FEN instead of counting them twice', () => {
    const finish = node('finish', nextWhiteFen);
    const sharedA = node('shared-a', blackFen, [['e2e3', finish]]);
    const sharedB = node('shared-b', blackFen, [['e2e3', finish]]);
    const root = node('root', whiteRootFen, [['e1e2', sharedA], ['e1d2', sharedB]]);
    const stats = new Map([
      [whiteRootFen.split(' ').slice(0, 4).join(' '), { moves: [{ uci: 'e1e2', games: 50 }, { uci: 'e1d2', games: 50 }] }],
      [blackFen.split(' ').slice(0, 4).join(' '), { moves: [{ uci: 'e2e3', games: 100 }] }]
    ]);
    const result = calculateRepertoireCoverage({ roots: [root], nodes: [root, sharedA, sharedB, finish] }, stats, { repertoireColor: 'white', maxPlies: 2 });
    expect(result.coveredMass).toBeCloseTo(1);
    expect(result.coverage).toBeCloseTo(1);
  });
});
