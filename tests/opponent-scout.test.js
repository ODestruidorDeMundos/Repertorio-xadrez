import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { buildOpponentProfile, parseOpponentPgnGames } from '../src/opponent-scout.js';

function makeGame(username, color, opening, result, date, event = 'Rated Rapid game') {
  const chess = new Chess();
  chess.move('e4');
  chess.move(opening === 'Siciliana' ? 'c5' : opening === 'Francesa' ? 'e6' : 'e5');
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
    expect(profile.byColor[0].openings[0].name).toBe('Defesa Siciliana');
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
    const sicilian = profile.byColor[0].openings.find(item => item.name === 'Defesa Siciliana');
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
  it('resolves B31 to a readable Sicilian Rossolimo variation from the move sequence', () => {
    const pgn = [
      '[Event "Rated Blitz game"]',
      '[White "Target"]',
      '[Black "Rival"]',
      '[ECO "B31"]',
      '[Result "1-0"]',
      '',
      '1. e4 c5 2. Nf3 Nc6 3. Bb5 g6 1-0'
    ].join('\n');
    const [game] = parseOpponentPgnGames(pgn);
    expect(game.opening).toContain('Defesa Siciliana');
    expect(game.opening).toContain('Rossolimo');
    expect(game.opening).not.toBe('Abertura B31');
  });

  it('resolves E49 to a readable Nimzo-Indian variation', () => {
    const pgn = [
      '[Event "Rated Rapid game"]',
      '[White "Target"]',
      '[Black "Rival"]',
      '[ECO "E49"]',
      '[Result "1-0"]',
      '',
      '1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. e3 O-O 5. Bd3 d5 6. a3 Bxc3+ 7. bxc3 1-0'
    ].join('\n');
    const [game] = parseOpponentPgnGames(pgn);
    expect(game.opening).toContain('Defesa Nimzo-Índia');
    expect(game.opening).toContain('Botvinnik');
  });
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
      '1. e4 c5 1-0',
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
    expect(games[0].opening).toBe('Defesa Siciliana');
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
