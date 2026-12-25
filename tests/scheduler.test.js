import { describe, expect, it } from 'vitest';
import { newScheduleCard, reviewCard, reviewedPositionSnapshot, ReviewRating, isDue } from '../src/scheduler.js';

describe('FSRS-7 scheduler', () => {
  it('creates a new card and schedules a Good review in the future', async () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const result = await reviewCard(await newScheduleCard(now), ReviewRating.GOOD, now);
    expect(result.card.dueAt).toBeInstanceOf(Date);
    expect(result.card.dueAt.getTime()).toBeGreaterThan(now.getTime());
    expect(result.log).toBeTruthy();
  });
  it('keeps the first-review intervals ordered by rating and verifies the long Easy interval', async () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const ratings = [ReviewRating.AGAIN, ReviewRating.HARD, ReviewRating.GOOD, ReviewRating.EASY];
    const results = await Promise.all(ratings.map(async rating =>
      reviewCard(await newScheduleCard(now), rating, now)
    ));
    const intervalsInDays = results.map(result =>
      (result.card.dueAt.getTime() - now.getTime()) / 86_400_000
    );

    expect(intervalsInDays[0]).toBeGreaterThan(0);
    expect(intervalsInDays[1]).toBeGreaterThan(intervalsInDays[0]);
    expect(intervalsInDays[2]).toBeGreaterThan(intervalsInDays[1]);
    expect(intervalsInDays[2]).toBeGreaterThan(4);
    expect(intervalsInDays[2]).toBeLessThan(6);
    // With FSRS-7 defaults and 90% desired retention, a first-time Easy
    // legitimately graduates to an interval of about 53.9 days.
    expect(intervalsInDays[3]).toBeGreaterThan(53);
    expect(intervalsInDays[3]).toBeLessThan(55);
    expect(results.every(result => result.log)).toBe(true);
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

describe('review state transitions', () => {
  it('creates a new reviewed snapshot without mutating the original card', () => {
    const original = {
      id: 'card-1',
      reps: 3,
      lapses: 1,
      schedule: { dueAt: new Date('2026-01-01T00:00:00.000Z') }
    };
    const nextSchedule = { dueAt: new Date('2026-01-02T00:00:00.000Z') };
    const reviewedAt = new Date('2026-01-01T12:00:00.000Z');
    const updated = reviewedPositionSnapshot(original, nextSchedule, ReviewRating.AGAIN, reviewedAt);

    expect(updated).toMatchObject({ id: 'card-1', reps: 4, lapses: 2, schedule: nextSchedule });
    expect(updated.updatedAt).toBe(reviewedAt.toISOString());
    expect(original.reps).toBe(3);
    expect(original.lapses).toBe(1);
    expect(original.schedule).not.toBe(nextSchedule);
  });

  it('does not count Hard, Good, or Easy as lapses', () => {
    const original = { reps: 0, lapses: 2 };
    for (const rating of [ReviewRating.HARD, ReviewRating.GOOD, ReviewRating.EASY]) {
      expect(reviewedPositionSnapshot(original, {}, rating).lapses).toBe(2);
    }
  });
});
