import { describe, expect, it } from 'vitest';
import { buildPerformanceStats } from '../src/performance.js';

const now = new Date('2026-12-13T12:00:00.000Z');

describe('performance dashboard statistics', () => {
  it('summarizes reviews only for positions in the selected repertoire', () => {
    const positions = [
      { id: 'a', opening: 'Siciliana', reps: 3, lapses: 1, schedule: { dueAt: '2026-12-15T12:00:00.000Z' } },
      { id: 'b', opening: 'Siciliana', reps: 0, lapses: 0, schedule: { dueAt: '2026-12-12T12:00:00.000Z' } }
    ];
    const reviews = [
      { positionId: 'a', rating: 1, reviewedAt: '2026-12-12T10:00:00.000Z' },
      { positionId: 'a', rating: 3, reviewedAt: '2026-12-13T10:00:00.000Z' },
      { positionId: 'outside', rating: 4, reviewedAt: '2026-12-13T10:00:00.000Z' }
    ];
    const stats = buildPerformanceStats(positions, reviews, { now, days: 7 });
    expect(stats.totalPositions).toBe(2);
    expect(stats.reviewedPositions).toBe(1);
    expect(stats.newPositions).toBe(1);
    expect(stats.totalReviews).toBe(2);
    expect(stats.recallRate).toBe(0.5);
    expect(stats.upcoming.overdue).toBe(1);
    expect(stats.upcoming.next7Days).toBe(1);
    expect(stats.hardestPositions[0].id).toBe('a');
  });

  it('builds a complete daily series and counts rating distribution', () => {
    const reviews = [1, 2, 3, 4].map((rating, index) => ({
      positionId: 'a', rating,
      reviewedAt: `2026-12-${String(10 + index).padStart(2, '0')}T09:00:00.000Z`
    }));
    const stats = buildPerformanceStats([{ id: 'a', reps: 4, lapses: 1 }], reviews, { now, days: 7 });
    expect(stats.daily).toHaveLength(7);
    expect(stats.daily.reduce((sum, item) => sum + item.count, 0)).toBe(4);
    expect(stats.ratings).toEqual({ again: 1, hard: 1, good: 1, easy: 1 });
    expect(stats.recallRate).toBe(0.75);
  });

  it('handles an empty repertoire without dividing by zero', () => {
    const stats = buildPerformanceStats([], [], { now, days: 30 });
    expect(stats.recallRate).toBeNull();
    expect(stats.totalReviews).toBe(0);
    expect(stats.daily).toHaveLength(30);
    expect(stats.upcoming.unscheduled).toBe(0);
  });
});
