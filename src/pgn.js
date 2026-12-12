import { Chess } from 'chess.js';

function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `pos-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Imports one PGN game at a time and validates its main line with chess.js.
 * Chess.js is the legality authority: invalid SAN never becomes a study card.
 * Variant-tree preservation is intentionally a separate parser milestone.
 */
export function parsePgnCollection(source) {
  if (typeof source !== 'string' || !source.trim()) throw new Error('O arquivo PGN está vazio.');
  const chunks = source.trim().split(/(?=\s*\[Event\s)/).map(part => part.trim()).filter(Boolean);
  const games = [];
  const errors = [];

  chunks.forEach((pgn, gameIndex) => {
    try {
      const chess = new Chess();
      chess.loadPgn(pgn, { strict: true });
      const headers = chess.getHeaders();
      const history = chess.history({ verbose: true });
      if (!history.length) throw new Error('Nenhum lance válido foi encontrado.');
      const replay = new Chess();
      const positions = [];
      history.forEach((move, ply) => {
        const before = replay.fen();
        const played = replay.move({ from: move.from, to: move.to, promotion: move.promotion });
        if (!played) throw new Error(`Lance ilegal no ply ${ply + 1}.`);
        positions.push({
          id: makeId(), fen: before, expectedSan: played.san,
          expectedUci: played.from + played.to + (played.promotion ?? ''),
          ply: ply + 1, color: played.color, opening: headers.Opening ?? headers.ECO ?? 'Sem classificação',
          variation: 'mainline', sourceGame: gameIndex + 1,
          schedule: null, lapses: 0, reps: 0, createdAt: new Date().toISOString()
        });
      });
      games.push({ headers, positions, result: headers.Result ?? '*', moveCount: history.length });
    } catch (error) {
      errors.push({ game: gameIndex + 1, message: error.message });
    }
  });
  return { games, errors, positions: games.flatMap(game => game.positions) };
}

export function normalizeFen(fen) {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) throw new Error('FEN incompleta.');
  // Keep side-to-move, castling rights and en-passant: all affect legal moves.
  return parts.slice(0, 4).join(' ');
}
