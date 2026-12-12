import { FSRS, Rating, createEmptyCard, generatorParameters } from 'ts-fsrs';

const scheduler = new FSRS(generatorParameters());

export const ReviewRating = Object.freeze({
  AGAIN: Rating.Again,
  HARD: Rating.Hard,
  GOOD: Rating.Good,
  EASY: Rating.Easy
});

export function newScheduleCard(now = new Date()) {
  return createEmptyCard(now);
}

/**
 * Calculates a genuine FSRS review. Persist both the returned card and log
 * so the scheduling state and review history remain auditable.
 */
export function reviewCard(card, rating, now = new Date()) {
  if (!Object.values(ReviewRating).includes(rating)) throw new TypeError('Nota FSRS inválida.');
  const result = scheduler.repeat(card, now);
  const scheduled = result[rating];
  if (!scheduled?.card || !scheduled?.log) throw new Error('O FSRS não retornou um agendamento válido.');
  return { card: scheduled.card, log: scheduled.log, rating, reviewedAt: now.toISOString() };
}

export function isDue(card, now = new Date()) {
  return !card?.due || new Date(card.due).getTime() <= now.getTime();
}

export function dueCount(cards, now = new Date()) {
  return cards.filter(item => isDue(item.schedule, now)).length;
}
