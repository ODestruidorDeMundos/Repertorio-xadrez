import { normalizeFen } from './pgn.js';

function accepted(position) {
  if (Array.isArray(position?.acceptedMoves)) return position.acceptedMoves.filter(move => move?.uci);
  return position?.expectedUci ? [{ uci: position.expectedUci, san: position.expectedSan ?? position.expectedUci }] : [];
}

/**
 * Finds opponent replies that lead to an unregistered position or to a
 * registered position with no prepared move for the player. Read-only.
 */
export function findGameRepertoireGaps(games = [], repertoires = [], positions = [], username = '', { repertoireIds = null } = {}) {
  const selected = Array.isArray(repertoireIds) ? new Set(repertoireIds.map(String)) : null;
  const positionMap = new Map();
  const applicableByColor = new Map();
  for (const color of ['w', 'b']) {
    const applicable = repertoires.filter(rep => !rep.archived
      && (!selected || selected.has(String(rep.id)))
      && (rep.color === color || rep.color === 'both'));
    const ids = new Set(applicable.map(rep => String(rep.id)));
    applicableByColor.set(color, ids);
    const map = new Map();
    for (const position of positions) {
      if (!ids.has(String(position.repertoireId ?? 'legacy-default'))) continue;
      const fen = position.fen ?? position.positionKey;
      if (!fen) continue;
      let key;
      try { key = normalizeFen(fen); } catch { continue; }
      const entry = map.get(key) ?? { moves: new Map(), names: new Set() };
      entry.names.add(applicable.find(rep => String(rep.id) === String(position.repertoireId))?.name ?? 'Repertório');
      for (const move of accepted(position)) entry.moves.set(move.uci, move.san ?? move.uci);
      map.set(key, entry);
    }
    positionMap.set(color, map);
  }

  const knownReplies = new Set();
  for (const position of positions) {
    const repertoireId = String(position.repertoireId ?? 'legacy-default');
    if (![...applicableByColor.values()].some(ids => ids.has(repertoireId))) continue;
    const fen = position.fen ?? position.positionKey;
    if (!fen) continue;
    let key;
    try { key = normalizeFen(fen); } catch { continue; }
    for (const reply of position.continuations ?? []) {
      if (reply.afterUci && reply.replyUci) knownReplies.add([key, reply.afterUci, reply.replyUci].join('|'));
    }
  }

  const groups = new Map();
  for (const game of games) {
    const headers = game.headers ?? {};
    const target = String(username ?? '').trim().toLowerCase();
    const playerColor = String(headers.White ?? '').trim().toLowerCase() === target ? 'w'
      : String(headers.Black ?? '').trim().toLowerCase() === target ? 'b' : null;
    if (!playerColor || !applicableByColor.get(playerColor)?.size) continue;
    const byFen = positionMap.get(playerColor);
    const moves = game.moves ?? [];
    for (let index = 0; index < moves.length - 1; index += 1) {
      const opponentMove = moves[index];
      if (opponentMove.color === playerColor || moves[index + 1]?.color !== playerColor) continue;
      let key;
      try { key = normalizeFen(opponentMove.after); } catch { continue; }
      const card = byFen.get(key);
      const previousMove = moves[index - 1];
      const knownReply = previousMove && (() => {
        try { return knownReplies.has([normalizeFen(previousMove.before), previousMove.uci, opponentMove.uci].join('|')); }
        catch { return false; }
      })();
      const kind = !card ? (knownReply ? 'no-continuation' : 'missing-card')
        : card.moves.size ? null : 'no-continuation';
      if (!kind) continue;
      const groupKey = [kind, key, opponentMove.uci].join('|');
      const item = groups.get(groupKey) ?? {
        kind, fen: opponentMove.after, beforeFen: opponentMove.before,
        uci: opponentMove.uci, san: opponentMove.san, moveNumber: Math.ceil((index + 1) / 2),
        color: opponentMove.color, games: 0, opponents: new Set(), openings: new Set(), line: []
      };
      item.games += 1;
      if (game.opponent) item.opponents.add(game.opponent);
      if (game.opening) item.openings.add(game.opening);
      if (!item.line.length) item.line = moves.slice(0, index + 1).map(move => move.san);
      groups.set(groupKey, item);
    }
  }
  const sort = items => items.map(item => ({
    ...item, opponents: [...item.opponents], openings: [...item.openings]
  })).sort((a, b) => b.games - a.games || a.moveNumber - b.moveNumber || a.san.localeCompare(b.san));
  const all = [...groups.values()];
  return {
    missingCards: sort(all.filter(item => item.kind === 'missing-card')),
    noContinuations: sort(all.filter(item => item.kind === 'no-continuation'))
  };
}
