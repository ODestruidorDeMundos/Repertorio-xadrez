import { newScheduleCard, hydrateSchedule, ReviewRating } from './scheduler.js';

function acceptedMovesFor(position) {
  const moves = position?.acceptedMoves?.length
    ? position.acceptedMoves
    : position?.expectedUci
      ? [{ uci: position.expectedUci, san: position.expectedSan }]
      : [];
  return moves.filter(move => move?.uci).map(move => ({ uci: String(move.uci), san: String(move.san ?? move.uci) }));
}

/**
 * Ensure every repertoire answer has its own stable FSRS card.
 * The first answer inherits the legacy position schedule/history exactly once.
 */
export async function ensureMoveCards(position, now = new Date()) {
  if (!position?.id) throw new TypeError('Posição sem identificador.');
  const accepted = acceptedMovesFor(position);
  const previous = Array.isArray(position.moveCards) ? position.moveCards : [];
  const byUci = new Map(previous.map(card => [String(card.uci), card]));
  const moveCards = [];

  for (let index = 0; index < accepted.length; index += 1) {
    const answer = accepted[index];
    const existing = byUci.get(answer.uci);
    if (existing) {
      moveCards.push({ ...existing, uci: answer.uci, san: answer.san });
      continue;
    }
    const inheritsLegacy = previous.length === 0 && index === 0;
    moveCards.push({
      id: String(position.id) + '::' + answer.uci,
      uci: answer.uci,
      san: answer.san,
      schedule: inheritsLegacy && position.schedule ? position.schedule : await newScheduleCard(now),
      reps: inheritsLegacy ? Number(position.reps) || 0 : 0,
      lapses: inheritsLegacy ? Number(position.lapses) || 0 : 0
    });
  }

  const first = moveCards[0];
  return {
    ...position,
    acceptedMoves: accepted,
    moveCards,
    schedule: first?.schedule ?? position.schedule ?? null,
    reps: moveCards.reduce((sum, card) => sum + (Number(card.reps) || 0), 0),
    lapses: moveCards.reduce((sum, card) => sum + (Number(card.lapses) || 0), 0)
  };
}

export function flattenStudyCards(positions = []) {
  return positions.flatMap(position => {
    const cards = position.moveCards?.length
      ? position.moveCards
      : acceptedMovesFor(position).map((answer, index) => ({
          id: String(position.id) + '::' + answer.uci,
          ...answer,
          schedule: index === 0 ? position.schedule : null,
          reps: index === 0 ? position.reps : 0,
          lapses: index === 0 ? position.lapses : 0
        }));
    return cards.map((card, index) => ({
      ...position,
      cardId: String(card.id ?? (String(position.id) + '::' + card.uci)),
      moveUci: String(card.uci),
      moveSan: String(card.san ?? card.uci),
      moveCardIndex: index,
      schedule: hydrateSchedule(card.schedule),
      reps: Number(card.reps) || 0,
      lapses: Number(card.lapses) || 0
    }));
  });
}

export function reviewedMoveCardSnapshot(position, moveUci, schedule, rating, reviewedAt = new Date()) {
  const cards = (position.moveCards ?? []).map(card => card.uci === moveUci
    ? {
        ...card,
        schedule,
        reps: (Number(card.reps) || 0) + 1,
        lapses: (Number(card.lapses) || 0) + (rating === ReviewRating.AGAIN ? 1 : 0),
        updatedAt: reviewedAt.toISOString()
      }
    : card);
  if (!cards.some(card => card.uci === moveUci)) throw new Error('Alternativa de lance não encontrada neste card.');
  return {
    ...position,
    moveCards: cards,
    schedule: cards[0]?.schedule ?? position.schedule ?? null,
    reps: cards.reduce((sum, card) => sum + (Number(card.reps) || 0), 0),
    lapses: cards.reduce((sum, card) => sum + (Number(card.lapses) || 0), 0),
    updatedAt: reviewedAt.toISOString()
  };
}

export function restoreMoveCardSnapshot(position, moveUci, schedule, reps, lapses, restoredAt = new Date()) {
  const cards = (position.moveCards ?? []).map(card => card.uci === moveUci
    ? { ...card, schedule, reps: Number(reps) || 0, lapses: Number(lapses) || 0, updatedAt: restoredAt.toISOString() }
    : card);
  if (!cards.some(card => card.uci === moveUci)) throw new Error('Alternativa de lance não encontrada neste card.');
  return {
    ...position,
    moveCards: cards,
    schedule: cards[0]?.schedule ?? position.schedule ?? null,
    reps: cards.reduce((sum, card) => sum + (Number(card.reps) || 0), 0),
    lapses: cards.reduce((sum, card) => sum + (Number(card.lapses) || 0), 0),
    updatedAt: restoredAt.toISOString()
  };
}
