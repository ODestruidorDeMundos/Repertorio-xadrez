import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchChessComGames } from '../src/chesscom.js';
import { parseOpponentPgnGames } from '../src/opponent-scout.js';

afterEach(() => vi.unstubAllGlobals());

function pgn(username = 'Target', opponent = 'Rival') {
  return [
    '[Event "Live Chess"]',
    '[White "' + username + '"]',
    '[Black "' + opponent + '"]',
    '[Result "1-0"]',
    '',
    '1. e4 e5 1-0'
  ].join('\n');
}

describe('Chess.com public games', () => {
  it('downloads recent monthly archives sequentially and preserves source URLs', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ archives: ['https://api.chess.com/pub/player/Target/games/2026/10', 'https://api.chess.com/pub/player/Target/games/2026/11'] }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ games: [{ rules: 'chess', pgn: pgn(), url: 'https://www.chess.com/game/live/111', time_class: 'blitz', time_control: '180+2', end_time: 1794000000 }] }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ games: [{ rules: 'chess', pgn: pgn('Target', 'Rival2'), url: 'https://www.chess.com/game/live/110', time_class: 'rapid', time_control: '600+5', end_time: 1793000000 }] }) });
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchChessComGames('Target', { max: 20 });
    const games = parseOpponentPgnGames(result);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(games).toHaveLength(2);
    expect(games[0].url).toBe('https://www.chess.com/game/live/111');
    expect(games[0].speed).toBe('blitz');
    expect(games[0].headers.White).toBe('Target');
  });

  it('skips non-standard games and identifies Daily separately', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ archives: ['https://api.chess.com/pub/player/Target/games/2026/11'] }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ games: [
        { rules: 'chess', pgn: pgn(), url: 'https://www.chess.com/game/daily/222', time_class: 'daily', time_control: '1/86400', end_time: 1794000000 },
        { rules: 'chess960', pgn: pgn(), url: 'https://www.chess.com/game/live/333', time_class: 'blitz' }
      ] }) });
    vi.stubGlobal('fetch', fetchMock);
    const games = parseOpponentPgnGames(await fetchChessComGames('Target'));
    expect(games).toHaveLength(1);
    expect(games[0].speed).toBe('daily');
    expect(games[0].url).toContain('/daily/');
  });

  it('stops after reaching the requested game count', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ archives: ['https://api.chess.com/pub/player/Target/games/2026/10'] }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ games: Array.from({ length: 30 }, (_, i) => ({ rules: 'chess', pgn: pgn('Target', 'Rival' + i), url: 'https://www.chess.com/game/live/' + i, time_class: 'rapid', end_time: 1794000000 + i })) }) });
    vi.stubGlobal('fetch', fetchMock);
    const games = parseOpponentPgnGames(await fetchChessComGames('Target', { max: 20 }));
    expect(games).toHaveLength(20);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects invalid usernames and handles rate limiting', async () => {
    await expect(fetchChessComGames('../bad')).rejects.toThrow('Username');
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 429 });
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchChessComGames('Target')).rejects.toThrow('limitou');
  });
});
