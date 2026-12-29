import { describe, expect, it } from 'vitest';
import { buildLichessPerformanceStats } from '../src/lichess-performance.js';

describe('Lichess performance statistics', () => {
  it('summarizes score, repertoire coverage and deviation timing', () => {
    const stats = buildLichessPerformanceStats([
      { status: 'covered', result: 'Vitória', playerColor: 'w', opening: 'Abertura A' },
      { status: 'deviation', result: 'Empate', playerColor: 'w', opening: 'Abertura A', deviation: { actor: 'player', moveNumber: 12 } },
      { status: 'deviation', result: 'Derrota', playerColor: 'b', opening: 'Abertura B', deviation: { actor: 'opponent', moveNumber: 8 } }
    ]);
    expect(stats.totalGames).toBe(3);
    expect(stats.applicableGames).toBe(3);
    expect(stats.scorePercent).toBe(50);
    expect(stats.coveragePercent).toBe(33);
    expect(stats.averageMovesToFirstDeviation).toBe(10);
    expect(stats.averageMovesToPlayerDeviation).toBe(12);
    expect(stats.playerDeviations).toBe(1);
  });

  it('groups openings and excludes unfinished or uncomparable games', () => {
    const stats = buildLichessPerformanceStats([
      { status: 'covered', result: 'Vitória', playerColor: 'w', headers: { Opening: 'Italiana' } },
      { status: 'deviation', result: 'Derrota', playerColor: 'w', headers: { Opening: 'Italiana' }, deviation: { moveNumber: 9, actor: 'player' } },
      { status: 'no-repertoire', result: 'Vitória', playerColor: 'b', opening: 'Siciliana' },
      { status: 'covered', result: 'Em andamento', playerColor: 'w', opening: 'Francesa' }
    ]);
    expect(stats.totalGames).toBe(4);
    expect(stats.applicableGames).toBe(2);
    expect(stats.excludedGames).toBe(2);
    expect(stats.byOpening[0].name).toBe('Italiana');
    expect(stats.byOpening[0].scorePercent).toBe(50);
    expect(stats.bestOpenings).toHaveLength(1);
    expect(stats.worstOpenings).toHaveLength(1);
  });

  it('separates results by color and avoids a false percentage for empty samples', () => {
    const empty = buildLichessPerformanceStats([]);
    expect(empty.scorePercent).toBeNull();
    expect(empty.coveragePercent).toBeNull();
    const stats = buildLichessPerformanceStats([
      { status: 'covered', result: 'Vitória', playerColor: 'w', opening: 'A' },
      { status: 'covered', result: 'Derrota', playerColor: 'b', opening: 'B' }
    ]);
    expect(stats.byColor.find(item => item.color === 'w').scorePercent).toBe(100);
    expect(stats.byColor.find(item => item.color === 'b').scorePercent).toBe(0);
  });
});
