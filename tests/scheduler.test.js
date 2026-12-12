import { describe, expect, it } from 'vitest';
import { newScheduleCard, reviewCard, ReviewRating, isDue } from '../src/scheduler.js';

describe('FSRS scheduler', () => {
  it('creates a new card and schedules a Good review in the future', () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const result = reviewCard(newScheduleCard(now), ReviewRating.GOOD, now);
    expect(result.card.due).toBeInstanceOf(Date);
    expect(result.card.due.getTime()).toBeGreaterThan(now.getTime());
    expect(result.log).toBeTruthy();
  });
  it('accepts Again as a distinct FSRS rating', () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const result = reviewCard(newScheduleCard(now), ReviewRating.AGAIN, now);
    expect(result.rating).toBe(ReviewRating.AGAIN);
    expect(result.card.reps).toBeGreaterThanOrEqual(0);
  });
  it('detects due cards', () => {
    expect(isDue({ due: new Date('2020-01-01') }, new Date('2026-01-01'))).toBe(true);
  });
});
