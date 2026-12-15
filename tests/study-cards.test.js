import { describe, expect, it } from 'vitest';
import { ensureMoveCards, flattenStudyCards, reviewedMoveCardSnapshot, restoreMoveCardSnapshot, classifyMoveAttempt } from '../src/study-cards.js';

describe('independent study cards for alternative moves', () => {
  it('creates one stable card per accepted move and preserves the legacy schedule on the first', async () => {
    const legacySchedule = { dueAt: new Date('2026-01-03T00:00:00.000Z'), stability: 12 };
    const position = {
      id: 'position-1',
      acceptedMoves: [{ uci: 'g1f3', san: 'Nf3' }, { uci: 'b1c3', san: 'Nc3' }],
      schedule: legacySchedule,
      reps: 4,
      lapses: 1
    };
    const normalized = await ensureMoveCards(position, new Date('2026-01-01T00:00:00.000Z'));
    expect(normalized.moveCards).toHaveLength(2);
    expect(normalized.moveCards[0]).toMatchObject({ uci: 'g1f3', san: 'Nf3', schedule: legacySchedule, reps: 4, lapses: 1 });
    expect(normalized.moveCards[1]).toMatchObject({ uci: 'b1c3', san: 'Nc3', reps: 0, lapses: 0 });
    expect(normalized.moveCards[1].schedule).not.toBe(legacySchedule);
    expect((await ensureMoveCards(normalized)).moveCards).toEqual(normalized.moveCards);
  });

  it('flattens alternatives into separate review cards while retaining the shared position', async () => {
    const position = await ensureMoveCards({
      id: 'position-2',
      fen: 'start',
      acceptedMoves: [{ uci: 'e2e4', san: 'e4' }, { uci: 'd2d4', san: 'd4' }]
    });
    const cards = flattenStudyCards([position]);
    expect(cards).toHaveLength(2);
    expect(cards.map(card => card.moveUci)).toEqual(['e2e4', 'd2d4']);
    expect(cards[0].id).toBe(cards[1].id);
    expect(cards[0].cardId).not.toBe(cards[1].cardId);
  });


  it('distinguishes the expected move from another accepted repertoire move without revealing it', () => {
    const card = {
      moveUci: 'g1f3',
      acceptedMoves: [{ uci: 'g1f3', san: 'Nf3' }, { uci: 'b1c3', san: 'Nc3' }]
    };
    expect(classifyMoveAttempt(card, 'g1f3')).toBe('expected');
    expect(classifyMoveAttempt(card, 'b1c3')).toBe('alternative');
    expect(classifyMoveAttempt(card, 'd2d4')).toBe('outside');
  });

  it('adds a newly imported alternative without changing the existing card schedule', async () => {
    const firstSchedule = { dueAt: new Date('2026-03-01T00:00:00.000Z'), stability: 8 };
    const original = {
      id: 'position-4',
      acceptedMoves: [{ uci: 'g1f3', san: 'Nf3' }],
      moveCards: [{ id: 'position-4::g1f3', uci: 'g1f3', san: 'Nf3', schedule: firstSchedule, reps: 3, lapses: 1 }],
      moveCardsUpdatedAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z'
    };
    const expanded = await ensureMoveCards({
      ...original,
      acceptedMoves: [...original.acceptedMoves, { uci: 'b1c3', san: 'Nc3' }]
    });
    expect(expanded.moveCards[0]).toMatchObject({ schedule: firstSchedule, reps: 3, lapses: 1 });
    expect(expanded.moveCards[1]).toMatchObject({ uci: 'b1c3', reps: 0, lapses: 0 });
  });

  it('updates and restores only the reviewed alternative schedule and counters', async () => {
    const position = await ensureMoveCards({
      id: 'position-3',
      acceptedMoves: [{ uci: 'e2e4', san: 'e4' }, { uci: 'd2d4', san: 'd4' }]
    });
    const beforeOther = position.moveCards[1];
    const reviewedAt = new Date('2026-02-01T00:00:00.000Z');
    const nextSchedule = { dueAt: new Date('2026-02-02T00:00:00.000Z') };
    const reviewed = reviewedMoveCardSnapshot(position, 'd2d4', nextSchedule, 1, reviewedAt);
    expect(reviewed.moveCards[0]).toEqual(position.moveCards[0]);
    expect(reviewed.moveCards[1]).toMatchObject({ schedule: nextSchedule, reps: 1, lapses: 1 });
    const restored = restoreMoveCardSnapshot(reviewed, 'd2d4', beforeOther.schedule, 0, 0, reviewedAt);
    expect(restored.moveCards[0]).toEqual(position.moveCards[0]);
    expect(restored.moveCards[1]).toMatchObject({ schedule: beforeOther.schedule, reps: 0, lapses: 0 });
  });
});
