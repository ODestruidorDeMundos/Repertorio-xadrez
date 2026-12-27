import { describe, expect, it } from 'vitest';
import { selectExplorerPositions } from '../src/explorer-scope.js';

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
