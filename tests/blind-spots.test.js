import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { scanBlindSpots, formatProbability } from '../src/blind-spots.js';

function node(key, fen, edges = []) { return { key, fen, edges }; }
function edge(uci, san, target) { return { uci, san, target }; }

describe('blind spot detector', () => {
  it('finds a popular opponent response missing from the repertoire', () => {
    const root = node('root', new Chess().fen());
    const afterE4 = new Chess(); afterE4.move('e4');
    const afterE4Node = node('after-e4', afterE4.fen());
    root.edges.push(edge('e2e4', 'e4', afterE4Node));
    const afterE5 = new Chess(afterE4.fen()); afterE5.move('e5');
    const afterE5Node = node('after-e5', afterE5.fen());
    afterE4Node.edges.push(edge('e7e5', 'e5', afterE5Node));

    const stats = new Map([
      [root.fen.split(' ').slice(0, 4).join(' '), { total: 100, moves: [{ uci: 'e2e4', san: 'e4', games: 100 }] }],
      [afterE4Node.fen.split(' ').slice(0, 4).join(' '), { total: 100, moves: [
        { uci: 'e7e5', san: 'e5', white: 45, draws: 5, black: 0 },
        { uci: 'c7c5', san: 'c5', white: 20, draws: 10, black: 10 }
      ] }]
    ]);
    const result = scanBlindSpots({ roots: [root] }, { statsByFen: stats, repertoireColor: 'white' });
    expect(result.blindSpots).toHaveLength(1);
    expect(result.blindSpots[0]).toMatchObject({ san: 'c5', frequency: 0.4, occurrenceProbability: 0.4 });
  });

  it('multiplies opponent frequencies along the route', () => {
    const start = new Chess(); start.move('e4');
    const afterE4 = node('after-e4', start.fen());
    const afterE5 = new Chess(start.fen()); afterE5.move('e5');
    const afterE5Node = node('after-e5', afterE5.fen());
    const afterNf3 = new Chess(afterE5.fen()); afterNf3.move('Nf3');
    const afterNf3Node = node('after-Nf3', afterNf3.fen());
    afterE4.edges.push(edge('e7e5', 'e5', afterE5Node));
    afterE5Node.edges.push(edge('g1f3', 'Nf3', afterNf3Node));

    const stats = new Map([
      [afterE4.fen.split(' ').slice(0, 4).join(' '), { total: 100, moves: [{ uci: 'e7e5', san: 'e5', games: 50 }] }],
      [afterE5.fen().split(' ').slice(0, 4).join(' '), { total: 100, moves: [{ uci: 'g1f3', san: 'Nf3', games: 100 }] }],
      [afterNf3.fen().split(' ').slice(0, 4).join(' '), { total: 100, moves: [{ uci: 'c7c5', san: 'c5', games: 30 }, { uci: 'd7d6', san: 'd6', games: 70 }] }]
    ]);
    const result = scanBlindSpots({ roots: [afterE4] }, { statsByFen: stats, repertoireColor: 'white' });
    expect(result.blindSpots.find(item => item.san === 'c5')?.occurrenceProbability).toBeCloseTo(0.15);
  });

  it('does not flag covered moves and tolerates missing statistics', () => {
    const chess = new Chess(); chess.move('e4');
    const position = node('after-e4', chess.fen(), []);
    const result = scanBlindSpots({ roots: [position] }, { statsByFen: new Map(), repertoireColor: 'white' });
    expect(result.blindSpots).toEqual([]);
    expect(result.missingStatistics).toBe(1);
  });

  it('does not flag a move covered by another path node with the same FEN', () => {
    const chess = new Chess(); chess.move('e4');
    const positionFen = chess.fen();
    const pathA = node('path-a', positionFen, []);
    const pathB = node('path-b', positionFen, [edge('c7c5', 'c5', node('after-c5', positionFen))]);
    const graph = { roots: [pathA], nodes: [pathA, pathB] };
    const stats = new Map([[
      positionFen.split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [{ uci: 'c7c5', san: 'c5', games: 40 }] }
    ]]);
    const result = scanBlindSpots(graph, { statsByFen: stats, repertoireColor: 'white' });
    expect(result.blindSpots).toEqual([]);
  });

  it('does not flag a move stored in acceptedMoves when the path tree has no edge for it', () => {
    const chess = new Chess(); chess.move('e4');
    const positionFen = chess.fen();
    const card = {
      acceptedMoves: [{ san: 'c5', uci: 'c7c5' }, { san: 'e5', uci: 'e7e5' }],
      expectedUci: 'c7c5'
    };
    const pathNode = node('after-e4', positionFen, []);
    pathNode.position = card;
    const stats = new Map([[
      positionFen.split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [{ uci: 'c7c5', san: 'c5', games: 40 }, { uci: 'd7d5', san: 'd5', games: 30 }] }
    ]]);
    const result = scanBlindSpots({ roots: [pathNode], nodes: [pathNode] }, { statsByFen: stats, repertoireColor: 'white' });
    expect(result.blindSpots.map(item => item.uci)).toEqual(['d7d5']);
  });

  it('recognizes opponent replies preserved only in legacy continuations', () => {
    const afterE4 = new Chess();
    afterE4.move('e4');
    const afterE4Fen = afterE4.fen();
    const afterE5 = new Chess(afterE4Fen);
    afterE5.move('e5');
    const afterE5Fen = afterE5.fen();

    const root = node('after-e4', afterE4Fen, []);
    const repertoirePositions = [{
      id: 'legacy-root',
      fen: new Chess().fen(),
      continuations: [{
        afterUci: 'e2e4',
        replyUci: 'e7e5',
        resultingFen: afterE5Fen
      }]
    }, {
      id: 'expected-response',
      fen: afterE5Fen,
      acceptedMoves: [{ san: 'Nf3', uci: 'g1f3' }]
    }];
    const stats = new Map([[
      afterE4Fen.split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [
        { uci: 'e7e5', san: 'e5', games: 60 },
        { uci: 'c7c5', san: 'c5', games: 40 }
      ] }
    ]]);

    const result = scanBlindSpots(
      { roots: [root], nodes: [root] },
      { statsByFen: stats, repertoirePositions, repertoireColor: 'white' }
    );
    expect(result.blindSpots.map(item => item.uci)).toEqual(['c7c5']);
  });

  it('combines accepted moves from multiple stored cards sharing the same FEN', () => {
    const chess = new Chess(); chess.move('e4');
    const positionFen = chess.fen();
    const graphNode = node('after-e4', positionFen, []);
    const repertoirePositions = [
      { id: 'card-c5', fen: positionFen, acceptedMoves: [{ san: 'c5', uci: 'c7c5' }] },
      { id: 'card-e5', fen: positionFen, acceptedMoves: [{ san: 'e5', uci: 'e7e5' }] }
    ];
    const stats = new Map([[
      positionFen.split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [
        { uci: 'c7c5', san: 'c5', games: 40 },
        { uci: 'e7e5', san: 'e5', games: 35 },
        { uci: 'd7d5', san: 'd5', games: 25 }
      ] }
    ]]);
    const result = scanBlindSpots(
      { roots: [graphNode], nodes: [graphNode] },
      { statsByFen: stats, repertoirePositions, repertoireColor: 'white' }
    );
    expect(result.blindSpots.map(item => item.uci)).toEqual(['d7d5']);
  });

  it('does not flag moves covered across selected collective repertoires after aggregation', async () => {
    const { aggregateExplorerPositions } = await import('../src/explorer-scope.js');
    const chess = new Chess(); chess.move('e4');
    const positionFen = chess.fen();
    const repertoirePositions = aggregateExplorerPositions([
      { id: 'white-a', repertoireId: 'w1', fen: positionFen, acceptedMoves: [{ san: 'c5', uci: 'c7c5' }] },
      { id: 'white-b', repertoireId: 'w2', fen: positionFen, acceptedMoves: [{ san: 'e5', uci: 'e7e5' }] }
    ]);
    const pathNode = node('after-e4', positionFen, []);
    const stats = new Map([[
      positionFen.split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [
        { uci: 'c7c5', san: 'c5', games: 40 },
        { uci: 'e7e5', san: 'e5', games: 35 },
        { uci: 'd7d5', san: 'd5', games: 25 }
      ] }
    ]]);
    const result = scanBlindSpots(
      { roots: [pathNode], nodes: [pathNode] },
      { statsByFen: stats, repertoirePositions, repertoireColor: 'white' }
    );
    expect(result.blindSpots.map(item => item.uci)).toEqual(['d7d5']);
  });

  it('recognizes kingside and queenside castling when Lichess UCI targets the rook', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1';
    const root = node('black-to-move', fen, []);
    const position = {
      fen,
      acceptedMoves: [
        { san: 'O-O', uci: 'e8g8' },
        { san: 'O-O-O', uci: 'e8c8' }
      ]
    };
    root.position = position;
    const stats = new Map([[
      fen.split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [
        { uci: 'e8h8', san: 'O-O', games: 55 },
        { uci: 'e8a8', san: 'O-O-O', games: 35 },
        { uci: 'e7e6', san: 'e6', games: 10 }
      ] }
    ]]);

    const result = scanBlindSpots(
      { roots: [root], nodes: [root] },
      { statsByFen: stats, repertoirePositions: [position], repertoireColor: 'white' }
    );
    expect(result.blindSpots.map(item => item.uci)).toEqual(['e7e6']);
  });

  it('recognizes white kingside and queenside castling when Lichess UCI targets the rook', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const root = node('white-to-move', fen, []);
    const position = {
      fen,
      acceptedMoves: [
        { san: 'O-O', uci: 'e1g1' },
        { san: 'O-O-O', uci: 'e1c1' }
      ]
    };
    root.position = position;
    const stats = new Map([[
      fen.split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [
        { uci: 'e1h1', san: 'O-O', games: 55 },
        { uci: 'e1a1', san: 'O-O-O', games: 35 },
        { uci: 'e2e3', san: 'e3', games: 10 }
      ] }
    ]]);

    const result = scanBlindSpots(
      { roots: [root], nodes: [root] },
      { statsByFen: stats, repertoirePositions: [position], repertoireColor: 'black' }
    );
    expect(result.blindSpots.map(item => item.uci)).toEqual(['e2e3']);
  });

  it('does not follow saved-looking continuations when the position has no statistics', () => {
    const start = new Chess();
    start.move('e4');
    const afterE4 = node('after-e4', start.fen());
    const afterE5 = new Chess(start.fen()); afterE5.move('e5');
    const afterE5Node = node('after-e5', afterE5.fen());
    const afterNf3 = new Chess(afterE5.fen()); afterNf3.move('Nf3');
    const afterNf3Node = node('after-Nf3', afterNf3.fen());
    afterE4.edges.push(edge('e7e5', 'e5', afterE5Node));
    afterE5Node.edges.push(edge('g1f3', 'Nf3', afterNf3Node));
    const stats = new Map([[
      afterE4.fen.split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [{ uci: 'e7e5', san: 'e5', games: 100 }] }
    ]]);

    const result = scanBlindSpots(
      { roots: [afterE4], nodes: [afterE4, afterE5Node, afterNf3Node] },
      { statsByFen: stats, repertoireColor: 'white' }
    );
    expect(result.scannedPositions).toBe(1);
    expect(result.missingStatistics).toBe(1);
    expect(result.blindSpots).toEqual([]);
  });

  it('does not enter a Lichess-only continuation when an earlier opponent position has no snapshot', () => {
    // Reproduces the reported pattern: after 2...h6 3.d4, a later
    // ...exd4 result must not be scanned if the preceding opponent node
    // (where ...h6 would have been considered) has no Lichess statistics.
    const afterNf3 = new Chess();
    afterNf3.move('e4'); afterNf3.move('e5'); afterNf3.move('Nf3');
    const root = node('after-2-Nf3', afterNf3.fen());
    const afterH6 = new Chess(afterNf3.fen()); afterH6.move('h6');
    const afterH6Node = node('after-h6', afterH6.fen());
    const afterD4 = new Chess(afterH6.fen()); afterD4.move('d4');
    const afterD4Node = node('after-d4', afterD4.fen());
    root.edges.push(edge('h7h6', 'h6', afterH6Node));
    afterH6Node.edges.push(edge('d2d4', 'd4', afterD4Node));

    const stats = new Map([[
      afterD4.fen().split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [{ uci: 'e5d4', san: 'exd4', games: 65 }] }
    ]]);
    const result = scanBlindSpots(
      { roots: [root], nodes: [root, afterH6Node, afterD4Node] },
      { statsByFen: stats, repertoireColor: 'white' }
    );
    expect(result.blindSpots).toEqual([]);
    expect(result.missingStatistics).toBe(1);
  });

  it('normalizes probability across the learner\'s saved alternatives', () => {
    const rootChess = new Chess();
    rootChess.move('e4');
    const root = node('white-to-move', rootChess.fen());
    const afterE5 = new Chess(rootChess.fen()); afterE5.move('e5');
    const afterC5 = new Chess(rootChess.fen()); afterC5.move('c5');
    const afterE5Node = node('after-e5', afterE5.fen());
    const afterC5Node = node('after-c5', afterC5.fen());
    root.edges.push(edge('g1f3', 'Nf3', afterE5Node), edge('f1c4', 'Bc4', afterC5Node));
    root.position = { acceptedMoves: [{ uci: 'g1f3' }, { uci: 'f1c4' }] };
    const stats = new Map([[
      root.fen.split(' ').slice(0, 4).join(' '),
      { total: 100, moves: [
        { uci: 'g1f3', san: 'Nf3', games: 80 },
        { uci: 'f1c4', san: 'Bc4', games: 20 }
      ] }
    ]]);
    const result = scanBlindSpots(
      { roots: [root], nodes: [root, afterE5Node, afterC5Node] },
      { statsByFen: stats, repertoireColor: 'white' }
    );
    expect(result.missingStatistics).toBe(2);
    expect(result.scannedPositions).toBe(1);
  });

  it('does not let inconsistent totals inflate move frequencies above one', () => {
    const chess = new Chess(); chess.move('e4');
    const root = node('after-e4', chess.fen());
    const stats = new Map([[
      root.fen.split(' ').slice(0, 4).join(' '),
      { total: 50, moves: [{ uci: 'e7e5', san: 'e5', games: 80 }, { uci: 'c7c5', san: 'c5', games: 40 }] }
    ]]);
    const result = scanBlindSpots(
      { roots: [root], nodes: [root] },
      { statsByFen: stats, repertoireColor: 'white', minMoveFrequency: 0, minReachProbability: 0 }
    );
    expect(result.blindSpots.reduce((sum, item) => sum + item.frequency, 0)).toBeCloseTo(1);
  });

  it('formats probabilities for Portuguese UI', () => {
    expect(formatProbability(0.125)).toContain('12,5');
  });
});
