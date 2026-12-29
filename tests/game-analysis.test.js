import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { analyzeLichessGames, parseLichessPgnGames } from '../src/game-analysis.js';

function makeGame(username, sanMoves, playerColor = 'w') {
  const chess = new Chess();
  const moves = [];
  for (const san of sanMoves) {
    const before = chess.fen();
    const played = chess.move(san);
    moves.push({
      san: played.san,
      uci: played.from + played.to + (played.promotion ?? ''),
      color: played.color,
      before,
      after: chess.fen()
    });
  }
  return {
    headers: {
      White: playerColor === 'w' ? username : 'Opponent',
      Black: playerColor === 'b' ? username : 'Opponent',
      Result: '*',
      UTCDate: '2026.12.28'
    },
    moves
  };
}

function position(repertoireId, fen, uci, san = uci) {
  return { id: repertoireId + '-' + uci, repertoireId, fen, acceptedMoves: [{ uci, san }] };
}

describe('Lichess game repertoire analysis', () => {
  it('recognizes an opponent deviation when the resulting position has no player card', () => {
    const game = makeGame('player', ['e4', 'e5', 'Nf3', 'd6', 'Bc4']);
    const positions = [
      position('white', game.moves[0].before, game.moves[0].uci, 'e4'),
      position('white', game.moves[2].before, game.moves[2].uci, 'Nf3')
    ];
    const [result] = analyzeLichessGames([game], [{ id: 'white', name: 'Brancas', color: 'w' }], positions, 'player');
    expect(result.status).toBe('deviation');
    expect(result.deviation.actor).toBe('opponent');
    expect(result.deviation.san).toBe('d6');
  });

  it('recognizes a deviation by the player when their move is not accepted', () => {
    const game = makeGame('player', ['d4', 'd5']);
    const positions = [position('white', game.moves[0].before, 'e2e4', 'e4')];
    const [result] = analyzeLichessGames([game], [{ id: 'white', name: 'Brancas', color: 'w' }], positions, 'player');
    expect(result.status).toBe('deviation');
    expect(result.deviation.actor).toBe('player');
    expect(result.deviation.san).toBe('d4');
    expect(result.deviation.expectedMoves[0].san).toBe('e4');
  });

  it('marks a game as covered when every player move is in the repertoire', () => {
    const game = makeGame('player', ['e4', 'e5', 'Nf3', 'Nc6']);
    const positions = [
      position('white', game.moves[0].before, game.moves[0].uci, 'e4'),
      position('white', game.moves[2].before, game.moves[2].uci, 'Nf3')
    ];
    const [result] = analyzeLichessGames([game], [{ id: 'white', name: 'Brancas', color: 'w' }], positions, 'player');
    expect(result.status).toBe('covered');
  });

  it('combines applicable repertoires but ignores archived and opposite-color repertoires', () => {
    const game = makeGame('player', ['d4', 'd5'], 'b');
    const positions = [
      position('black', game.moves[1].before, game.moves[1].uci, 'd5'),
      position('white', game.moves[0].before, 'e2e4', 'e4')
    ];
    const repertoires = [
      { id: 'black', name: 'Negras', color: 'b' },
      { id: 'archived', name: 'Antigo', color: 'b', archived: true },
      { id: 'white', name: 'Brancas', color: 'w' }
    ];
    const [result] = analyzeLichessGames([game], repertoires, positions, 'player');
    expect(result.status).toBe('covered');
  });

  it('reports when no repertoire matches the player color', () => {
    const game = makeGame('player', ['e4'], 'b');
    const [result] = analyzeLichessGames([game], [{ id: 'white', name: 'Brancas', color: 'w' }], [], 'player');
    expect(result.status).toBe('no-repertoire');
  });
  it('parses multiple Lichess PGN games and preserves move positions', () => {
    const pgn = [
      '[Event "Rated Rapid game"]',
      '[Site "https://lichess.org/abc123"]',
      '[Date "2026.12.28"]',
      '[White "player"]',
      '[Black "opponent"]',
      '[Result "*"]',
      '',
      '1. e4 e5 2. Nf3 *',
      '',
      '[Event "Rated Blitz game"]',
      '[Site "https://lichess.org/def456"]',
      '[Date "2026.12.27"]',
      '[White "opponent"]',
      '[Black "player"]',
      '[Result "*"]',
      '',
      '1. d4 d5 *'
    ].join('\n');
    const games = parseLichessPgnGames(pgn);
    expect(games).toHaveLength(2);
    expect(games[0].id).toBe('abc123');
    expect(games[0].url).toBe('https://lichess.org/abc123');
    expect(games[0].moves[0].uci).toBe('e2e4');
    expect(games[0].moves[0].before).toContain(' w ');
    expect(games[1].headers.Black).toBe('player');
    expect(games[1].moves[1].after).toContain(' w ');
  });

  it('skips non-standard variant games in PGN exports', () => {
    const pgn = [
      '[Event "Rated Chess960 game"]',
      '[Site "https://lichess.org/variant1"]',
      '[Variant "Chess960"]',
      '[White "player"]',
      '[Black "opponent"]',
      '[Result "*"]',
      '',
      '1. e4 e5 *',
      '',
      '[Event "Rated Rapid game"]',
      '[Site "https://lichess.org/standard1"]',
      '[Variant "Standard"]',
      '[White "player"]',
      '[Black "opponent"]',
      '[Result "*"]',
      '',
      '1. e4 e5 *'
    ].join('\n');
    const games = parseLichessPgnGames(pgn);
    expect(games).toHaveLength(1);
    expect(games[0].id).toBe('standard1');
  });

  it('can scope the comparison to a user-selected subset of repertoires', () => {
    const game = makeGame('player', ['e4', 'e5', 'Nf3']);
    const positions = [
      position('white-main', game.moves[0].before, game.moves[0].uci, 'e4'),
      position('white-main', game.moves[2].before, game.moves[2].uci, 'Nf3'),
      position('white-alt', game.moves[0].before, 'd2d4', 'd4')
    ];
    const repertoires = [
      { id: 'white-main', name: 'Principal', color: 'w' },
      { id: 'white-alt', name: 'Alternativo', color: 'w' }
    ];
    const [all] = analyzeLichessGames([game], repertoires, positions, 'player');
    const [selected] = analyzeLichessGames([game], repertoires, positions, 'player', { repertoireIds: ['white-alt'] });
    expect(all.status).toBe('covered');
    expect(selected.status).toBe('deviation');
    expect(selected.deviation.actor).toBe('player');
  });

});
