import { describe, expect, it } from 'vitest';
import { newScheduleCard, reviewCard, ReviewRating, isDue } from '../src/scheduler.js';

describe('FSRS-7 scheduler', () => {
  it('creates a new card and schedules a Good review in the future', async () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const result = await reviewCard(await newScheduleCard(now), ReviewRating.GOOD, now);
    expect(result.card.dueAt).toBeInstanceOf(Date);
    expect(result.card.dueAt.getTime()).toBeGreaterThan(now.getTime());
    expect(result.log).toBeTruthy();
  });
  it('accepts Again as a distinct FSRS rating', async () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const result = await reviewCard(await newScheduleCard(now), ReviewRating.AGAIN, now);
    expect(result.rating).toBe(ReviewRating.AGAIN);
    expect(result.card).toBeTruthy();
  });
  it('detects due cards using the current dueAt field', () => {
    expect(isDue({ dueAt: new Date('2020-01-01') }, new Date('2026-01-01'))).toBe(true);
  });
});
