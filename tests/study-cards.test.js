import { describe, expect, it } from 'vitest';
import { ensureMoveCards, flattenStudyCards, reviewedMoveCardSnapshot, restoreMoveCardSnapshot, classifyMoveAttempt, mergePositionMoveCards } from '../src/study-cards.js';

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


  it('keeps the original timestamp when adding move-card metadata to a legacy position', async () => {
    const legacy = {
      id: 'position-tombstone-safe',
      acceptedMoves: [{ uci: 'e2e4', san: 'e4' }, { uci: 'd2d4', san: 'd4' }],
      schedule: { dueAt: new Date('2026-01-10T00:00:00.000Z') },
      createdAt: '2025-12-01T00:00:00.000Z',
      updatedAt: '2025-12-02T00:00:00.000Z'
    };
    const normalized = await ensureMoveCards(legacy, new Date('2026-12-15T00:00:00.000Z'));
    expect(normalized.updatedAt).toBe(legacy.updatedAt);
    expect(normalized.moveCardsUpdatedAt).toBe(legacy.updatedAt);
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


  it('merges offline reviews of different alternatives without overwriting either schedule', async () => {
    const local = {
      id: 'position-sync',
      acceptedMoves: [{ uci: 'g1f3', san: 'Nf3' }, { uci: 'b1c3', san: 'Nc3' }],
      updatedAt: '2026-04-01T10:00:00.000Z',
      moveCardsUpdatedAt: '2026-04-01T10:00:00.000Z',
      moveCards: [
        { id: 'position-sync::g1f3', uci: 'g1f3', san: 'Nf3', schedule: { dueAt: new Date('2026-04-10T00:00:00.000Z') }, reps: 1, lapses: 0, updatedAt: '2026-04-01T10:00:00.000Z' },
        { id: 'position-sync::b1c3', uci: 'b1c3', san: 'Nc3', schedule: { dueAt: new Date('2026-04-05T00:00:00.000Z') }, reps: 0, lapses: 0, updatedAt: '2026-03-30T10:00:00.000Z' }
      ]
    };
    const remote = {
      ...local,
      updatedAt: '2026-04-01T10:05:00.000Z',
      moveCardsUpdatedAt: '2026-04-01T10:05:00.000Z',
      moveCards: [
        { ...local.moveCards[0], schedule: { dueAt: new Date('2026-04-02T00:00:00.000Z') }, reps: 0, updatedAt: '2026-03-30T10:00:00.000Z' },
        { ...local.moveCards[1], schedule: { dueAt: new Date('2026-04-20T00:00:00.000Z') }, reps: 1, updatedAt: '2026-04-01T10:05:00.000Z' }
      ]
    };
    const merged = await mergePositionMoveCards(local, remote, new Date('2026-04-01T10:06:00.000Z'));
    expect(merged.moveCards.find(card => card.uci === 'g1f3').schedule.dueAt).toEqual(local.moveCards[0].schedule.dueAt);
    expect(merged.moveCards.find(card => card.uci === 'b1c3').schedule.dueAt).toEqual(remote.moveCards[1].schedule.dueAt);
    expect(merged.moveCards.find(card => card.uci === 'g1f3').reps).toBe(1);
    expect(merged.moveCards.find(card => card.uci === 'b1c3').reps).toBe(1);
  });

  it('reconciles a newer legacy V3 position-level review into the primary move only', async () => {
    const local = {
      id: 'position-legacy-sync',
      acceptedMoves: [{ uci: 'g1f3', san: 'Nf3' }, { uci: 'b1c3', san: 'Nc3' }],
      schedule: { dueAt: new Date('2026-04-02T00:00:00.000Z') },
      reps: 6,
      lapses: 3,
      updatedAt: '2026-04-01T10:00:00.000Z',
      moveCardsUpdatedAt: '2026-04-01T10:00:00.000Z',
      moveCards: [
        { id: 'position-legacy-sync::g1f3', uci: 'g1f3', san: 'Nf3', schedule: { dueAt: new Date('2026-04-02T00:00:00.000Z') }, reps: 2, lapses: 1, updatedAt: '2026-04-01T10:00:00.000Z' },
        { id: 'position-legacy-sync::b1c3', uci: 'b1c3', san: 'Nc3', schedule: { dueAt: new Date('2026-04-08T00:00:00.000Z') }, reps: 4, lapses: 2, updatedAt: '2026-04-01T10:00:00.000Z' }
      ]
    };
    const remote = {
      id: local.id,
      acceptedMoves: local.acceptedMoves,
      schedule: { dueAt: new Date('2026-04-15T00:00:00.000Z') },
      reps: 7,
      lapses: 4,
      updatedAt: '2026-04-01T10:10:00.000Z'
    };
    const merged = await mergePositionMoveCards(local, remote, new Date('2026-04-01T10:11:00.000Z'));
    expect(merged.moveCards.find(card => card.uci === 'g1f3').schedule.dueAt).toEqual(remote.schedule.dueAt);
    expect(merged.moveCards.find(card => card.uci === 'g1f3').reps).toBe(3);
    expect(merged.moveCards.find(card => card.uci === 'g1f3').lapses).toBe(2);
    expect(merged.moveCards.find(card => card.uci === 'b1c3').reps).toBe(4);
    expect(merged.moveCards.find(card => card.uci === 'b1c3').lapses).toBe(2);
    expect(merged.moveCards.find(card => card.uci === 'b1c3').schedule.dueAt).toEqual(local.moveCards[1].schedule.dueAt);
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

  it('keeps a deleted alternative removed when merging with a stale offline copy', async () => {
    const shared = {
      id: 'position-deleted-move-sync',
      updatedAt: '2026-05-02T10:00:00.000Z',
      moveCardsUpdatedAt: '2026-05-02T10:00:00.000Z',
      replayStartFen: 'start',
      acceptedMoves: [
        { uci: 'e2e4', san: 'e4' },
        { uci: 'd2d4', san: 'd4' }
      ],
      lines: [
        { sourceGroupId: 'game-a', game: 1, path: 'mainline', uci: 'e2e4' },
        { sourceGroupId: 'game-b', game: 1, path: 'mainline', uci: 'd2d4' }
      ],
      continuations: [
        { afterUci: 'e2e4', replyUci: 'e7e5' },
        { afterUci: 'd2d4', replyUci: 'd7d5' }
      ],
      moveCards: [
        { id: 'position-deleted-move-sync::e2e4', uci: 'e2e4', san: 'e4', reps: 2, lapses: 0, updatedAt: '2026-05-02T10:00:00.000Z' },
        { id: 'position-deleted-move-sync::d2d4', uci: 'd2d4', san: 'd4', reps: 1, lapses: 0, updatedAt: '2026-05-02T10:00:00.000Z' }
      ]
    };
    const localAfterDeletion = {
      ...shared,
      updatedAt: '2026-05-03T10:00:00.000Z',
      moveCardsUpdatedAt: '2026-05-03T10:00:00.000Z',
      acceptedMoves: [{ uci: 'e2e4', san: 'e4' }],
      deletedMoveUcis: ['d2d4'],
      lines: [shared.lines[0]],
      continuations: [shared.continuations[0]],
      moveCards: [shared.moveCards[0]]
    };

    const merged = await mergePositionMoveCards(
      localAfterDeletion,
      shared,
      new Date('2026-05-04T10:00:00.000Z')
    );

    expect(merged.deletedMoveUcis).toContain('d2d4');
    expect(merged.acceptedMoves.map(move => move.uci)).toEqual(['e2e4']);
    expect(merged.moveCards.map(card => card.uci)).toEqual(['e2e4']);
    expect(merged.lines.map(line => line.uci)).toEqual(['e2e4']);
    expect(merged.continuations.map(item => item.afterUci)).toEqual(['e2e4']);
  });

  it('keeps an explicit PGN restoration against a stale offline deletion', async () => {
    const deletedAt = '2026-05-03T10:00:00.000Z';
    const restoredAt = '2026-05-04T10:00:00.000Z';
    const restored = {
      id: 'position-restored-move',
      updatedAt: restoredAt,
      moveCardsUpdatedAt: restoredAt,
      acceptedMoves: [{ uci: 'e2e4', san: 'e4' }, { uci: 'd2d4', san: 'd4' }],
      deletedMoveUcis: [],
      moveTombstones: { 'd2d4': { deletedAt, restoredAt } },
      lines: [{ sourceGroupId: 'new-import', game: 1, path: 'mainline', uci: 'd2d4' }],
      moveCards: [
        { id: 'position-restored-move::e2e4', uci: 'e2e4', san: 'e4', reps: 2, lapses: 0, updatedAt: restoredAt },
        { id: 'position-restored-move::d2d4', uci: 'd2d4', san: 'd4', reps: 0, lapses: 0, updatedAt: restoredAt }
      ]
    };
    const staleOffline = {
      ...restored,
      updatedAt: deletedAt,
      moveCardsUpdatedAt: deletedAt,
      acceptedMoves: [{ uci: 'e2e4', san: 'e4' }],
      deletedMoveUcis: ['d2d4'],
      moveTombstones: { 'd2d4': { deletedAt, restoredAt: null } },
      lines: [],
      moveCards: [restored.moveCards[0]]
    };

    const merged = await mergePositionMoveCards(restored, staleOffline, new Date('2026-05-05T10:00:00.000Z'));
    expect(merged.acceptedMoves.map(move => move.uci)).toContain('d2d4');
    expect(merged.moveCards.map(card => card.uci)).toContain('d2d4');
    expect(merged.lines.map(line => line.uci)).toContain('d2d4');
    expect(merged.deletedMoveUcis).not.toContain('d2d4');
    expect(merged.moveTombstones['d2d4'].restoredAt).toBe(restoredAt);
  });

  it('honors a new deletion that happens after a PGN restoration', async () => {
    const restoredAt = '2026-05-04T10:00:00.000Z';
    const deletedAgainAt = '2026-05-06T10:00:00.000Z';
    const restored = {
      id: 'position-redeleted-move',
      updatedAt: restoredAt,
      acceptedMoves: [{ uci: 'e2e4', san: 'e4' }, { uci: 'd2d4', san: 'd4' }],
      moveTombstones: { 'd2d4': { deletedAt: '2026-05-03T10:00:00.000Z', restoredAt } },
      moveCards: [
        { id: 'position-redeleted-move::e2e4', uci: 'e2e4', san: 'e4', reps: 1, lapses: 0, updatedAt: restoredAt },
        { id: 'position-redeleted-move::d2d4', uci: 'd2d4', san: 'd4', reps: 0, lapses: 0, updatedAt: restoredAt }
      ]
    };
    const deletedAgain = {
      ...restored,
      updatedAt: deletedAgainAt,
      deletedMoveUcis: ['d2d4'],
      moveTombstones: { 'd2d4': { deletedAt: deletedAgainAt, restoredAt } },
      acceptedMoves: [{ uci: 'e2e4', san: 'e4' }],
      moveCards: [restored.moveCards[0]]
    };

    const merged = await mergePositionMoveCards(restored, deletedAgain, new Date('2026-05-07T10:00:00.000Z'));
    expect(merged.acceptedMoves.map(move => move.uci)).toEqual(['e2e4']);
    expect(merged.moveCards.map(card => card.uci)).toEqual(['e2e4']);
    expect(merged.deletedMoveUcis).toContain('d2d4');
  });

});
