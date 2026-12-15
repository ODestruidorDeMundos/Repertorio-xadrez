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
  const positionUpdatedAt = Date.parse(position.updatedAt) || 0;
  const cardsUpdatedAt = Date.parse(position.moveCardsUpdatedAt) || 0;
  // V3 may still review the legacy position-level card. If it changed after
  // V4 created moveCards, reconcile that legacy schedule into the primary move.
  const legacyWasUpdated = previous.length > 0 && cardsUpdatedAt > 0 && positionUpdatedAt > cardsUpdatedAt;
  let changed = !previous.length || !position.moveCardsUpdatedAt || legacyWasUpdated
    || previous.length !== accepted.length
    || accepted.some((answer, index) => previous[index]?.uci !== answer.uci);
  const moveCards = [];

  for (let index = 0; index < accepted.length; index += 1) {
    const answer = accepted[index];
    const existing = byUci.get(answer.uci);
    if (existing) {
      const reconciled = legacyWasUpdated && index === 0
        ? {
            ...existing,
            schedule: position.schedule ?? existing.schedule,
            reps: Number(position.reps) || 0,
            lapses: Number(position.lapses) || 0
          }
        : existing;
      moveCards.push({ ...reconciled, uci: answer.uci, san: answer.san });
      continue;
    }
    changed = true;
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
  const stamp = changed ? now.toISOString() : (position.moveCardsUpdatedAt || position.updatedAt || now.toISOString());
  return {
    ...position,
    acceptedMoves: accepted,
    moveCards,
    moveCardsUpdatedAt: stamp,
    updatedAt: changed ? stamp : (position.updatedAt || stamp),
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
    return cards.map((card, index) => {
      const line = (position.lines ?? []).find(item => item.uci === card.uci);
      return {
        ...position,
        cardId: String(card.id ?? (String(position.id) + '::' + card.uci)),
        moveUci: String(card.uci),
        moveSan: String(card.san ?? card.uci),
        moveCardIndex: index,
        replayStartFen: line?.replayStartFen ?? position.replayStartFen,
        replayMoves: line?.replayMoves ?? position.replayMoves,
        schedule: hydrateSchedule(card.schedule),
        reps: Number(card.reps) || 0,
        lapses: Number(card.lapses) || 0
      };
    });
  });
}


export function classifyMoveAttempt(card, uci) {
  if (!card || !uci) return 'outside';
  if (String(uci) === String(card.moveUci)) return 'expected';
  const accepted = card.acceptedMoves ?? [];
  return accepted.some(answer => String(answer.uci) === String(uci)) ? 'alternative' : 'outside';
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
