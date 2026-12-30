import { describe, expect, it } from 'vitest';
import { buildOpponentPreparation } from '../src/opponent-preparation.js';

const fenAfterOpponentMove = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const positions = [{ id: 'p1', repertoireId: 'black-rep', fen: fenAfterOpponentMove, opening: 'Defesa 1.e4', moveCards: [
  { cardId: 'c1', san: '...c5', schedule: { dueAt: '2020-01-01T00:00:00.000Z', lapses: 2, reps: 5 } },
  { cardId: 'c2', san: '...e6', schedule: { dueAt: '2099-01-01T00:00:00.000Z', lapses: 0, reps: 1 } }
] }];

const games = [
  { id: 'g1', url: 'https://lichess.org/g1', date: '2026-12-01', opening: 'Abertura aberta', result: '1-0', headers: { White: 'Target', Black: 'Rival' }, moves: [
    { color: 'w', san: 'e4', uci: 'e2e4', after: fenAfterOpponentMove },
    { color: 'b', san: 'e5', uci: 'e7e5', after: 'next' }
  ] },
  { id: 'g2', url: 'https://lichess.org/g2', date: '2026-12-02', opening: 'Abertura aberta', result: '0-1', headers: { White: 'Target', Black: 'Rival' }, moves: [
    { color: 'w', san: 'e4', uci: 'e2e4', after: fenAfterOpponentMove }
  ] }
];

describe('opponent preparation cross-reference', () => {
  it('matches opponent moves that reach our repertoire positions and summarizes observed replies', () => {
    const result = buildOpponentPreparation(games, [{ id: 'black-rep', name: 'Pretas vs 1.e4', color: 'b' }], positions, 'Target', { now: Date.parse('2026-12-30') });
    expect(result.gamesWithMatches).toBe(2);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].moves[0].san).toBe('e4');
    expect(result.findings[0].moves[0].games).toBe(2);
    expect(result.findings[0].sample.level).toBe('insufficient');
    expect(result.findings[0].dueCards).toBe(1);
    expect(result.findings[0].overdueCards).toBe(1);
    expect(result.findings[0].lapses).toBe(2);
  });

  it('matches the opposite color repertoire, not same-color or archived repertoires', () => {
    const reps = [
      { id: 'black-rep', name: 'Pretas', color: 'b' },
      { id: 'white-rep', name: 'Brancas', color: 'w' },
      { id: 'archived', name: 'Arquivado', color: 'b', archived: true }
    ];
    const result = buildOpponentPreparation(games, reps, positions, 'Target');
    expect(result.findings.map(item => item.repertoireId)).toEqual(['black-rep']);
  });

  it('returns an empty result when no exact repertoire position is reached', () => {
    const result = buildOpponentPreparation([], [{ id: 'black-rep', name: 'Pretas', color: 'b' }], positions, 'Target');
    expect(result.findings).toEqual([]);
    expect(result.gamesWithMatches).toBe(0);
  });

  it('requires a target username', () => {
    expect(() => buildOpponentPreparation([], [], [], '')).toThrow('username');
  });
});
