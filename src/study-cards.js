import { newScheduleCard, hydrateSchedule, ReviewRating } from './scheduler.js';
import { activeDeletedMoveUcis, isMoveDeleted, mergeMoveTombstones } from './move-tombstones.js';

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
  const moveTombstones = mergeMoveTombstones(position);
  const accepted = acceptedMovesFor(position).filter(move => !isMoveDeleted(moveTombstones, move.uci));
  const previous = Array.isArray(position.moveCards) ? position.moveCards : [];
  const byUci = new Map(previous.map(card => [String(card.uci), card]));
  const positionUpdatedAt = Date.parse(position.updatedAt) || 0;
  const cardsUpdatedAt = Date.parse(position.moveCardsUpdatedAt) || 0;
  const previousRepsTotal = previous.reduce((sum, card) => sum + (Number(card.reps) || 0), 0);
  const previousLapsesTotal = previous.reduce((sum, card) => sum + (Number(card.lapses) || 0), 0);
  // V3 may still review the legacy position-level card. If it changed after
  // V4 created moveCards, apply only the legacy counter delta to the primary move.
  const legacyWasUpdated = previous.length > 0 && cardsUpdatedAt > 0 && positionUpdatedAt > cardsUpdatedAt;
  const addedAlternative = previous.length > 0 && accepted.some(answer => !byUci.has(answer.uci));
  const moveCards = [];

  for (let index = 0; index < accepted.length; index += 1) {
    const answer = accepted[index];
    const existing = byUci.get(answer.uci);
    if (existing) {
      const reconciled = legacyWasUpdated && index === 0
        ? {
            ...existing,
            schedule: position.schedule ?? existing.schedule,
            reps: Math.max(0, (Number(existing.reps) || 0) + (Number(position.reps) || 0) - previousRepsTotal),
            lapses: Math.max(0, (Number(existing.lapses) || 0) + (Number(position.lapses) || 0) - previousLapsesTotal),
            updatedAt: position.updatedAt || now.toISOString()
          }
        : {
            ...existing,
            updatedAt: existing.updatedAt || position.updatedAt || position.createdAt || now.toISOString()
          };
      moveCards.push({ ...reconciled, uci: answer.uci, san: answer.san });
      continue;
    }
    const inheritsLegacy = previous.length === 0 && index === 0;
    moveCards.push({
      id: String(position.id) + '::' + answer.uci,
      uci: answer.uci,
      san: answer.san,
      schedule: inheritsLegacy && position.schedule ? position.schedule : await newScheduleCard(now),
      reps: inheritsLegacy ? Number(position.reps) || 0 : 0,
      lapses: inheritsLegacy ? Number(position.lapses) || 0 : 0,
      updatedAt: inheritsLegacy ? (position.updatedAt || position.createdAt || now.toISOString()) : now.toISOString()
    });
  }

  const first = moveCards[0];
  // Initializing cards is a data-shape migration, not a user edit: retain the
  // legacy timestamp so a newer cloud tombstone cannot be accidentally revived.
  const stamp = addedAlternative
    ? now.toISOString()
    : legacyWasUpdated
      ? (position.updatedAt || now.toISOString())
      : (position.moveCardsUpdatedAt || position.updatedAt || position.createdAt || now.toISOString());
  return {
    ...position,
    acceptedMoves: accepted,
    lines: (position.lines ?? []).filter(line => !isMoveDeleted(moveTombstones, line.uci)),
    continuations: (position.continuations ?? []).filter(item => !isMoveDeleted(moveTombstones, item.afterUci)),
    moveCards,
    moveCardsUpdatedAt: stamp,
    updatedAt: addedAlternative ? stamp : (position.updatedAt || position.createdAt || stamp),
    schedule: first?.schedule ?? position.schedule ?? null,
    reps: moveCards.reduce((sum, card) => sum + (Number(card.reps) || 0), 0),
    lapses: moveCards.reduce((sum, card) => sum + (Number(card.lapses) || 0), 0)
  };
}


/** Merge per-move schedules so offline reviews of different alternatives cannot overwrite each other. */
export async function mergePositionMoveCards(local, remote, now = new Date()) {
  if (!local || !remote || String(local.id) !== String(remote.id)) {
    throw new TypeError('As posições precisam ter o mesmo identificador.');
  }
  const timestamp = record => Date.parse(record?.updatedAt) || Date.parse(record?.createdAt) || 0;
  const localPrepared = Array.isArray(local.moveCards)
    ? await ensureMoveCards(local, new Date(timestamp(local) || now.getTime()))
    : local;
  const remotePrepared = Array.isArray(remote.moveCards)
    ? await ensureMoveCards(remote, new Date(timestamp(remote) || now.getTime()))
    : remote;
  // Merge versioned delete/restore events. A later explicit PGN reimport
  // restores a move, while an even later deletion wins over that restoration.
  const moveTombstones = mergeMoveTombstones(localPrepared, remotePrepared);
  const deletedMoveUcis = activeDeletedMoveUcis(moveTombstones);
  const deletedMoves = new Set(deletedMoveUcis);
  const answers = [];
  for (const answer of [
    ...(localPrepared.acceptedMoves ?? (localPrepared.expectedUci ? [{ uci: localPrepared.expectedUci, san: localPrepared.expectedSan }] : [])),
    ...(remotePrepared.acceptedMoves ?? (remotePrepared.expectedUci ? [{ uci: remotePrepared.expectedUci, san: remotePrepared.expectedSan }] : []))
  ]) {
    if (answer?.uci && !deletedMoves.has(String(answer.uci)) && !answers.some(item => item.uci === answer.uci)) {
      answers.push({ uci: String(answer.uci), san: String(answer.san ?? answer.uci) });
    }
  }
  const localCards = new Map((localPrepared.moveCards ?? []).map(card => [String(card.uci), card]));
  const remoteCards = new Map((remotePrepared.moveCards ?? []).map(card => [String(card.uci), card]));
  const moveCards = answers.flatMap(answer => {
    const left = localCards.get(answer.uci);
    const right = remoteCards.get(answer.uci);
    if (!left && !right) return [];
    if (!left) return [{ ...right, san: answer.san }];
    if (!right) return [{ ...left, san: answer.san }];
    const leftVersion = Date.parse(left.updatedAt) || timestamp(localPrepared);
    const rightVersion = Date.parse(right.updatedAt) || timestamp(remotePrepared);
    return [{ ...(rightVersion > leftVersion ? right : left), san: answer.san }];
  });
  const base = timestamp(localPrepared) >= timestamp(remotePrepared) ? localPrepared : remotePrepared;
  const mergeUnique = (a = [], b = [], keyOf = value => value) => {
    const values = new Map();
    for (const item of [...a, ...b]) values.set(keyOf(item), item);
    return [...values.values()];
  };
  const merged = {
    ...base,
    acceptedMoves: answers,
    expectedSan: answers[0]?.san ?? base.expectedSan,
    expectedUci: answers[0]?.uci ?? base.expectedUci,
    moveCards,
    moveTombstones,
    deletedMoveUcis,
    sourceGames: mergeUnique(localPrepared.sourceGames, remotePrepared.sourceGames),
    lines: mergeUnique(localPrepared.lines, remotePrepared.lines, item => [item.sourceGroupId ?? '', item.game, item.path, item.uci].join('|'))
      .filter(line => !deletedMoves.has(String(line.uci))),
    continuations: mergeUnique(localPrepared.continuations, remotePrepared.continuations, item => [item.sourceGroupId ?? '', item.afterUci, item.replyUci, item.resultingFen].join('|'))
      .filter(item => !deletedMoves.has(String(item.afterUci))),
    comments: mergeUnique(localPrepared.comments, remotePrepared.comments),
    annotations: mergeUnique(localPrepared.annotations, remotePrepared.annotations),
    updatedAt: new Date(Math.max(timestamp(localPrepared), timestamp(remotePrepared)) || now.getTime()).toISOString(),
    moveCardsUpdatedAt: new Date(Math.max(
      Date.parse(localPrepared.moveCardsUpdatedAt) || 0,
      Date.parse(remotePrepared.moveCardsUpdatedAt) || 0
    ) || now.getTime()).toISOString()
  };
  return ensureMoveCards(merged, now);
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
