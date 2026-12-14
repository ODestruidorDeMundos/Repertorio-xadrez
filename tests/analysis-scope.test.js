import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { scopeExplorerGraph } from '../src/analysis-scope.js';

function node(key, fen, edges = []) { return { key, fen, edges }; }

describe('blind spot analysis scope', () => {
  it('keeps only the selected line and its descendants', () => {
    const chess = new Chess();
    chess.move('e4'); chess.move('e5'); chess.move('f4');
    const target = node('after-f4', chess.fen());
    const afterC5 = new Chess(chess.fen()); afterC5.move('c5');
    const continuation = node('after-c5', afterC5.fen());
    target.edges.push({ uci: 'c7c5', san: 'c5', target: continuation });
    const unrelated = node('sicilian-root', new Chess().fen(), []);
    const graph = { roots: [unrelated], nodes: [unrelated, target, continuation] };

    const scoped = scopeExplorerGraph(graph, '1. e4 e5 2. f4');
    expect(scoped.fen).toBe(chess.fen());
    expect(scoped.graph.roots).toEqual([target]);
    expect(scoped.graph.nodes.map(item => item.key)).toEqual(expect.arrayContaining(['after-f4', 'after-c5']));
    expect(scoped.graph.nodes).toHaveLength(2);
  });

  it('keeps the entire graph when no sequence is supplied', () => {
    const root = node('root', new Chess().fen());
    const graph = { roots: [root], nodes: [root] };
    expect(scopeExplorerGraph(graph).graph).toBe(graph);
  });

  it('rejects illegal SAN sequences and positions outside the repertoire', () => {
    const root = node('root', new Chess().fen());
    const graph = { roots: [root], nodes: [root] };
    expect(() => scopeExplorerGraph(graph, '1. e4 e5 2. f4')).toThrow(/não foi encontrada/);
    expect(() => scopeExplorerGraph(graph, '1. e4 e5 2. f5')).toThrow(/interpretar/);
  });
});
