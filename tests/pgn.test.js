import { describe, expect, it } from 'vitest';
import { normalizeFen, parsePgnCollection, mergePosition, repertoirePositionKey } from '../src/pgn.js';

describe('PGN import with variations', () => {
  it('validates a legal main line and creates one card per unique position', () => {
    const result = parsePgnCollection('[Event "Test"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *');
    expect(result.errors).toHaveLength(0);
    expect(result.positions).toHaveLength(4);
    expect(result.positions[0].expectedSan).toBe('e4');
    expect(result.positions[2].expectedSan).toBe('Nf3');
  });

  it('imports RAV alternatives from the position before the replaced move', () => {
    const pgn = '[Event "RAV"]\n[Result "*"]\n\n1. e4 (1. d4 d5) e5 2. Nf3 *';
    const result = parsePgnCollection(pgn);
    expect(result.errors).toHaveLength(0);
    const start = result.positions.find(position => position.ply === 1);
    expect(start.acceptedMoves.map(answer => answer.san)).toContain('e4');
    expect(start.acceptedMoves.map(answer => answer.san)).toContain('d4');
    expect(result.positions.some(position => position.expectedSan === 'd5')).toBe(true);
  });

  it('stores the exact move sequence on each PGN line reference', () => {
    const result = parsePgnCollection('[Event "Line metadata"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 *');
    const first = result.positions.find(position => position.expectedSan === 'Nf3');
    expect(first.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ game: 1, path: 'mainline', replayMoves: ['e2e4', 'e7e5'], uci: 'g1f3', san: 'Nf3' })
    ]));
  });

  it('keeps multiple legal answers when separate games transpose to the same position', () => {
    const pgn = [
      '[Event "A"]\n[Result "*"]\n\n1. Nf3 d5 2. g3 Nf6 3. Bg2 *',
      '[Event "B"]\n[Result "*"]\n\n1. g3 Nf6 2. Nf3 d5 3. d4 *'
    ].join('\n\n');
    const result = parsePgnCollection(pgn);
    const transposed = result.positions.find(position => position.acceptedMoves.some(answer => answer.san === 'Bg2' || answer.san === 'd4'));
    expect(transposed.acceptedMoves.map(answer => answer.san)).toEqual(expect.arrayContaining(['Bg2', 'd4']));
    expect(transposed.sourceGames).toHaveLength(2);
  });


  it('records the opponent reply linked to the repertoire move that precedes it', () => {
    const result = parsePgnCollection('[Event "Autoplay"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *');
    expect(result.errors).toHaveLength(0);
    const first = result.positions.find(position => position.expectedSan === 'e4');
    expect(first.continuations).toEqual(expect.arrayContaining([
      expect.objectContaining({ afterUci: 'e2e4', replySan: 'e5', replyUci: 'e7e5' })
    ]));
    expect(first.continuations[0].resultingFen).toContain(' w ');
  });


  it('includes alternative opponent replies from PGN variations', () => {
    const result = parsePgnCollection('[Event "Reply variation"]\n[Result "*"]\n\n1. e4 e5 (1... c5) *');
    expect(result.errors).toHaveLength(0);
    const first = result.positions.find(position => position.expectedSan === 'e4');
    expect(first.continuations.map(item => item.replySan)).toEqual(expect.arrayContaining(['e5', 'c5']));
  });

  it('keeps distinct opponent replies when the same repertoire move appears in multiple games', () => {
    const pgn = [
      '[Event "Reply A"]\n[Result "*"]\n\n1. e4 e5 *',
      '[Event "Reply B"]\n[Result "*"]\n\n1. e4 c5 *'
    ].join('\n\n');
    const result = parsePgnCollection(pgn);
    const first = result.positions.find(position => position.expectedSan === 'e4');
    expect(first.continuations.map(item => item.replySan)).toEqual(expect.arrayContaining(['e5', 'c5']));
  });

  it('rejects illegal moves inside a variation instead of silently skipping them', () => {
    const result = parsePgnCollection('[Event "Bad RAV"]\n\n1. e4 (1. e5) e5 *');
    expect(result.positions).toHaveLength(0);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('retains comments and NAG annotations on imported positions', () => {
    const pgn = `[Event "Notes"]
[Result "*"]

1. e4! {Central control} e5 *`;
    const result = parsePgnCollection(pgn);
    expect(result.errors).toHaveLength(0);
    const first = result.positions.find(position => position.expectedSan === 'e4');
    expect(first).toBeTruthy();
    expect(first.comments).toContain('Central control');
    expect(first.annotations).toContain('!');
  });

  it('imports symbolic move-quality annotations and keeps comments on the matching position', () => {
    const result = parsePgnCollection(`[Event "NAGs"]
[Result "*"]

1. e4!? {Interesting move} e5?? *`);
    expect(result.errors).toHaveLength(0);
    const whiteMove = result.positions.find(position => position.expectedSan === 'e4');
    const blackMove = result.positions.find(position => position.expectedSan === 'e5');
    expect(whiteMove.annotations).toContain('!?');
    expect(whiteMove.comments).toContain('Interesting move');
    expect(blackMove.annotations).toContain('??');
  });

  it('imports positional evaluation symbols from standard PGN NAG codes', () => {
    const result = parsePgnCollection(`[Event "Position evaluations"]
[Result "*"]

1. e4 $14 e5 $15 2. Nf3 $16 Nc6 $17 3. Bb5 $18 a6 $19 *`);
    expect(result.errors).toHaveLength(0);
    const byMove = san => result.positions.find(position => position.expectedSan === san);
    expect(byMove('e4').annotations).toContain('14');
    expect(byMove('e5').annotations).toContain('15');
    expect(byMove('Nf3').annotations).toContain('16');
    expect(byMove('Nc6').annotations).toContain('17');
    expect(byMove('Bb5').annotations).toContain('18');
    expect(byMove('a6').annotations).toContain('19');
  });

  it('normalizes FEN to its four position-defining fields', () => {
    expect(normalizeFen('8/8/8/8/8/8/8/K6k w - - 0 1')).toBe('8/8/8/8/8/8/8/K6k w - -');
  });

  it('advances the sync version when PGN metadata changes without changing FSRS history', () => {
    const oldUpdatedAt = '2026-05-01T10:00:00.000Z';
    const schedule = { stability: 12, due: '2026-06-01T10:00:00.000Z' };
    const existing = {
      id: 'metadata-sync',
      expectedSan: 'e4',
      expectedUci: 'e2e4',
      acceptedMoves: [{ san: 'e4', uci: 'e2e4' }],
      lines: [{ sourceGroupId: 'old', game: 1, path: 'mainline', uci: 'e2e4' }],
      comments: [],
      annotations: [],
      moveCards: [{ id: 'metadata-sync::e2e4', uci: 'e2e4', san: 'e4', schedule, reps: 7, lapses: 1, updatedAt: oldUpdatedAt }],
      updatedAt: oldUpdatedAt,
      moveCardsUpdatedAt: oldUpdatedAt
    };
    const incoming = {
      acceptedMoves: [{ san: 'e4', uci: 'e2e4' }],
      lines: [{ sourceGroupId: 'new-import', game: 1, path: 'mainline', uci: 'e2e4' }],
      comments: ['New PGN note'],
      annotations: []
    };

    const merged = mergePosition(existing, incoming);
    expect(Date.parse(merged.updatedAt)).toBeGreaterThan(Date.parse(oldUpdatedAt));
    expect(merged.moveCardsUpdatedAt).toBe(merged.updatedAt);
    expect(merged.moveCards).toEqual(existing.moveCards);
    expect(merged.moveCards[0].schedule).toEqual(schedule);
    expect(merged.moveCards[0].reps).toBe(7);
    expect(merged.comments).toContain('New PGN note');
  });

  it('restores an explicitly reimported move after a prior deletion', () => {
    const deletedAt = '2026-05-03T10:00:00.000Z';
    const existing = {
      id: 'restore-import',
      acceptedMoves: [{ uci: 'e2e4', san: 'e4' }],
      deletedMoveUcis: ['d2d4'],
      moveTombstones: { 'd2d4': { deletedAt, restoredAt: null } },
      updatedAt: deletedAt
    };
    const incoming = parsePgnCollection('[Event "Restore"]\n[Result "*"]\n\n1. d4 d5 *').positions[0];
    const merged = mergePosition(existing, incoming);

    expect(merged.acceptedMoves.map(move => move.uci)).toContain('d2d4');
    expect(merged.moveTombstones['d2d4'].restoredAt).toBeTruthy();
    expect(Date.parse(merged.moveTombstones['d2d4'].restoredAt)).toBeGreaterThan(Date.parse(deletedAt));
    expect(merged.deletedMoveUcis).not.toContain('d2d4');
    expect(merged.lines.map(line => line.uci)).toContain('d2d4');
  });

  it('does not advance the sync version when a PGN merge adds no content', () => {
    const existing = {
      id: 'unchanged-import',
      expectedSan: 'e4',
      expectedUci: 'e2e4',
      acceptedMoves: [{ san: 'e4', uci: 'e2e4' }],
      lines: [{ sourceGroupId: 'same', game: 1, path: 'mainline', uci: 'e2e4' }],
      comments: ['Existing note'],
      annotations: ['!'],
      updatedAt: '2026-05-01T10:00:00.000Z'
    };
    const incoming = {
      acceptedMoves: [{ san: 'e4', uci: 'e2e4' }],
      lines: [{ sourceGroupId: 'same', game: 1, path: 'mainline', uci: 'e2e4' }],
      comments: ['Existing note'],
      annotations: ['!']
    };

    const merged = mergePosition(existing, incoming);
    expect(merged.updatedAt).toBe(existing.updatedAt);
  });

  it('merges answers without resetting an existing schedule or review count', () => {
    const old = { id: 'old', expectedSan: 'Nf3', expectedUci: 'g1f3', reps: 4, schedule: { stability: 10 } };
    const incoming = { acceptedMoves: [{ san: 'g3', uci: 'g2g3' }] };
    const merged = mergePosition(old, incoming);
    expect(merged.id).toBe('old');
    expect(merged.reps).toBe(4);
    expect(merged.schedule.stability).toBe(10);
    expect(merged.acceptedMoves).toHaveLength(2);
  });
});

describe('repertoire position identity', () => {
  it('shares transpositions inside one repertoire but isolates separate repertoires', () => {
    const fen = '8/8/8/8/8/8/8/K6k w - - 0 1';
    expect(repertoirePositionKey('sicilian', fen)).toBe(repertoirePositionKey('sicilian', '8/8/8/8/8/8/8/K6k w - - 17 42'));
    expect(repertoirePositionKey('sicilian', fen)).not.toBe(repertoirePositionKey('french', fen));
  });
  it('requires a repertoire identity', () => {
    expect(() => repertoirePositionKey('', '8/8/8/8/8/8/8/K6k w - - 0 1')).toThrow();
  });
  it('tags every mainline and variation with a deletable import group', () => {
    const result = parsePgnCollection('[Event "Group"]\n[Result "*"]\n\n1. e4 (1. d4 d5) e5 2. Nf3 *', { importId: 'batch-a' });
    expect(result.errors).toHaveLength(0);
    const groups = new Set(result.positions.flatMap(position => position.lines.map(line => line.sourceGroupId)));
    expect(groups).toEqual(new Set(['batch-a:1']));
    const roots = result.positions.flatMap(position => position.lines).filter(line => line.sourceGroupId === 'batch-a:1');
    expect(roots.every(line => line.rootUci === 'e2e4' && line.rootSan === 'e4')).toBe(true);
  });

  it('keeps separate import groups when the same PGN line is imported twice', () => {
    const source = '[Event "Repeated"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 *';
    const first = parsePgnCollection(source, { importId: 'batch-a' });
    const second = parsePgnCollection(source, { importId: 'batch-b' });
    const merged = first.positions.map(position => {
      const incoming = second.positions.find(item => item.positionKey === position.positionKey);
      return mergePosition(position, incoming);
    });
    const groups = new Set(merged.flatMap(position => position.lines.map(line => line.sourceGroupId)));
    expect(groups).toEqual(new Set(['batch-a:1', 'batch-b:1']));
  });

});
