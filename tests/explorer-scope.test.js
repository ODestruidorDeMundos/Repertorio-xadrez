import { describe, expect, it } from 'vitest';
import { selectExplorerPositions, aggregateExplorerPositions } from '../src/explorer-scope.js';
import { Chess } from 'chess.js';

describe('collective explorer scope', () => {
  const repertoires = [
    { id: 'w1', color: 'w' }, { id: 'w2', color: 'w' },
    { id: 'b1', color: 'b' }, { id: 'both', color: 'both' },
    { id: 'archived', color: 'w', archived: true }
  ];
  const positions = repertoires.map(item => ({ id: item.id + '-position', repertoireId: item.id }));

  it('includes all and only selected white repertoires', () => {
    expect(selectExplorerPositions(positions, repertoires, 'w', ['w1', 'w2', 'b1', 'both', 'archived']).map(p => p.repertoireId)).toEqual(['w1', 'w2']);
  });
  it('allows selecting a subset of black repertoires', () => {
    expect(selectExplorerPositions(positions, repertoires, 'b', ['b1']).map(p => p.repertoireId)).toEqual(['b1']);
  });
  it('returns no positions when the selection is empty or color is invalid', () => {
    expect(selectExplorerPositions(positions, repertoires, 'w', [])).toEqual([]);
    expect(selectExplorerPositions(positions, repertoires, 'both', ['both'])).toEqual([]);
  });
});

describe('collective explorer aggregation', () => {
  it('merges and deduplicates legacy continuations from every selected repertoire', () => {
    const fen = new Chess().fen();
    const shared = { afterUci: 'e2e4', replyUci: 'e7e5', resultingFen: 'after-e5' };
    const first = { id: 'a', repertoireId: 'w1', fen, continuations: [shared] };
    const second = { id: 'b', repertoireId: 'w2', fen, continuations: [
      shared,
      { afterUci: 'e2e4', replyUci: 'c7c5', resultingFen: 'after-c5' }
    ] };
    const combined = aggregateExplorerPositions([first, second]);
    expect(combined).toHaveLength(1);
    expect(combined[0].continuations).toHaveLength(2);
    expect(combined[0].continuations.map(item => item.replyUci).sort()).toEqual(['c7c5', 'e7e5']);
    expect(first.continuations).toHaveLength(1);
    expect(second.continuations).toHaveLength(2);
  });

  it('combines accepted moves and PGN lines for the same position without changing source cards', () => {
    const fen = new Chess().fen();
    const first = { id: 'a', repertoireId: 'w1', fen, acceptedMoves: [{ uci: 'e2e4', san: 'e4' }], lines: [{ sourceGroupId: 'one', game: 1, path: 'mainline', uci: 'e2e4', replayMoves: [] }] };
    const second = { id: 'b', repertoireId: 'w2', fen, acceptedMoves: [{ uci: 'd2d4', san: 'd4' }], lines: [{ sourceGroupId: 'two', game: 1, path: 'mainline', uci: 'd2d4', replayMoves: [] }] };
    const combined = aggregateExplorerPositions([first, second]);
    expect(combined).toHaveLength(1);
    expect(combined[0].acceptedMoves.map(move => move.uci).sort()).toEqual(['d2d4', 'e2e4']);
    expect(combined[0].lines).toHaveLength(2);
    expect(combined[0].repertoireIds).toEqual(['w1', 'w2']);
    expect(first.acceptedMoves).toHaveLength(1);
    expect(second.acceptedMoves).toHaveLength(1);
  });
});
