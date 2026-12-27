import { DefaultScheduler, Rating } from 'ts-fsrs';

// ts-fsrs v6 exposes an asynchronous scheduler factory and the current FSRS-7
// model. Keep one scheduler instance for the lifetime of this app session.
const schedulerPromise = DefaultScheduler({ version: 'FSRS-7', desiredRetention: 0.9 });

export const ReviewRating = Object.freeze({
  AGAIN: Rating.Again,
  HARD: Rating.Hard,
  GOOD: Rating.Good,
  EASY: Rating.Easy
});

export async function newScheduleCard(now = new Date()) {
  const scheduler = await schedulerPromise;
  return scheduler.newCard({ now });
}

/** Apply an FSRS review without mutating the stored card. Persist card + revlog. */
export async function reviewCard(card, rating, now = new Date()) {
  if (!Object.values(ReviewRating).includes(rating)) throw new TypeError('Nota FSRS inválida.');
  const scheduler = await schedulerPromise;
  const result = scheduler.review({ card: hydrateSchedule(card), grade: rating, now });
  if (!result?.card || !result?.revlog) throw new Error('O FSRS não retornou um agendamento válido.');
  return { card: result.card, log: result.revlog, rating, reviewedAt: now.toISOString() };
}

export function hydrateSchedule(card) {
  if (!card) return card;
  return {
    ...card,
    dueAt: card.dueAt ? new Date(card.dueAt) : new Date(),
    lastReviewAt: card.lastReviewAt ? new Date(card.lastReviewAt) : null
  };
}

export function isDue(card, now = new Date()) {
  const dueAt = card?.dueAt ? new Date(card.dueAt) : null;
  return !dueAt || dueAt.getTime() <= now.getTime();
}

export function dueCount(cards, now = new Date()) {
  return cards.filter(item => isDue(item.schedule, now)).length;
}

/** Build the next in-memory card snapshot without mutating the persisted/current card. */
export function reviewedPositionSnapshot(position, schedule, rating, reviewedAt = new Date()) {
  const reps = Number(position?.reps) || 0;
  const lapses = Number(position?.lapses) || 0;
  return {
    ...position,
    schedule,
    reps: reps + 1,
    lapses: lapses + (rating === ReviewRating.AGAIN ? 1 : 0),
    updatedAt: reviewedAt.toISOString()
  };
}
