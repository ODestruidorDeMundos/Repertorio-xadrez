import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { buildOpponentProfile, parseOpponentPgnGames } from '../src/opponent-scout.js';

function makeGame(username, color, opening, result, date, event = 'Rated Rapid game') {
  const chess = new Chess();
  chess.move('e4');
  chess.move('e5');
  return {
    headers: {
      White: color === 'w' ? username : 'Rival',
      Black: color === 'b' ? username : 'Rival',
      Opening: opening,
      Result: result,
      Date: date,
      Event: event
    },
    moves: chess.history({ verbose: true })
  };
}

describe('opponent scout profile', () => {
  it('separates the scouted player games by color and computes their results', () => {
    const games = [
      makeGame('Target', 'w', 'Siciliana', '1-0', '2026.12.20'),
      makeGame('Target', 'w', 'Siciliana', '0-1', '2026.12.21'),
      makeGame('Target', 'b', 'Francesa', '0-1', '2026.12.22')
    ];
    const profile = buildOpponentProfile(games, 'target');
    expect(profile.totalGames).toBe(3);
    expect(profile.byColor[0].games).toBe(2);
    expect(profile.byColor[0].wins).toBe(1);
    expect(profile.byColor[0].losses).toBe(1);
    expect(profile.byColor[0].openings[0].name).toBe('Siciliana');
    expect(profile.byColor[1].wins).toBe(1);
    expect(profile.bySpeed.find(item => item.speed === 'rapid').games).toBe(3);
  });

  it('reports opening frequency, recency and sample size together', () => {
    const games = [
      makeGame('Target', 'w', 'Siciliana', '1-0', '2026.12.20'),
      makeGame('Target', 'w', 'Francesa', '1/2-1/2', '2026.12.21'),
      makeGame('Target', 'w', 'Siciliana', '*', '2026.12.22')
    ];
    const profile = buildOpponentProfile(games, 'Target');
    const sicilian = profile.byColor[0].openings.find(item => item.name === 'Siciliana');
    expect(sicilian.games).toBe(2);
    expect(sicilian.frequency).toBe(67);
    expect(sicilian.latestDate).toBe('2026-12-22T00:00:00.000Z');
    expect(sicilian.sample.level).toBe('insufficient');
  });

  it('filters time controls without mixing categories', () => {
    const games = [
      makeGame('Target', 'w', 'A', '1-0', '2026.12.20', 'Rated Blitz game'),
      makeGame('Target', 'w', 'B', '0-1', '2026.12.21', 'Rated Classical game')
    ];
    const profile = buildOpponentProfile(games, 'Target', { speeds: ['blitz'] });
    expect(profile.totalGames).toBe(1);
    expect(profile.games[0].speed).toBe('blitz');
  });

  it('ignores games that do not contain the target username', () => {
    const profile = buildOpponentProfile([makeGame('Other', 'w', 'A', '1-0', '2026.12.20')], 'Target');
    expect(profile.totalGames).toBe(0);
    expect(profile.byColor.every(item => item.games === 0)).toBe(true);
  });

  it('requires a username', () => {
    expect(() => buildOpponentProfile([], '')).toThrow('username');
  });
});

describe('opponent PGN parser', () => {
  it('parses multiple standard games and preserves source links and metadata', () => {
    const pgn = [
      '[Event "Rated Rapid game"]',
      '[Site "https://lichess.org/abc123"]',
      '[Date "2026.12.20"]',
      '[White "Target"]',
      '[Black "Rival"]',
      '[Result "1-0"]',
      '[Opening "Sicilian Defense"]',
      '',
      '1. e4 e5 1-0',
      '',
      '[Event "Rated Blitz game"]',
      '[Site "https://www.chess.com/game/live/123456"]',
      '[Date "2026.12.21"]',
      '[White "Rival"]',
      '[Black "Target"]',
      '[Result "0-1"]',
      '[ECO "B20"]',
      '',
      '1. d4 d5 0-1'
    ].join('\n');
    const games = parseOpponentPgnGames(pgn);
    expect(games).toHaveLength(2);
    expect(games[0].id).toBe('abc123');
    expect(games[0].url).toBe('https://lichess.org/abc123');
    expect(games[0].opening).toBe('Sicilian Defense');
    expect(games[1].url).toContain('chess.com');
    expect(games[1].speed).toBe('blitz');
  });

  it('skips non-standard variants and continues after malformed games', () => {
    const pgn = [
      '[Event "Chess960"]',
      '[Variant "Chess960"]',
      '[White "Target"]',
      '[Black "Rival"]',
      '[Result "*"]',
      '',
      '1. e4 e5 *',
      '',
      '[Event "Malformed"]',
      '[White "Target"]',
      '[Black "Rival"]',
      '[Result "*"]',
      '',
      '1. ThisIsNotAMove *',
      '',
      '[Event "Standard"]',
      '[White "Target"]',
      '[Black "Rival"]',
      '[Result "*"]',
      '',
      '1. e4 e5 *'
    ].join('\n');
    expect(parseOpponentPgnGames(pgn)).toHaveLength(1);
  });
});
