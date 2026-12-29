import { Chess } from 'chess.js';
import { normalizeFen } from './pgn.js';

function acceptedMoves(position) {
  if (Array.isArray(position?.acceptedMoves) && position.acceptedMoves.length) {
    return position.acceptedMoves.filter(move => move?.uci);
  }
  return position?.expectedUci ? [{ uci: position.expectedUci, san: position.expectedSan ?? position.expectedUci }] : [];
}

function playerColorForGame(headers, username) {
  const target = String(username ?? '').trim().toLowerCase();
  if (!target) return null;
  if (String(headers?.White ?? '').trim().toLowerCase() === target) return 'w';
  if (String(headers?.Black ?? '').trim().toLowerCase() === target) return 'b';
  return null;
}

function gameIdentity(game, playerColor) {
  const headers = game.headers ?? {};
  const opponent = playerColor === 'w' ? headers.Black : headers.White;
  const result = String(headers.Result ?? '*');
  const playerResult = !playerColor ? '—' : result === '1-0' ? (playerColor === 'w' ? 'Vitória' : 'Derrota')
    : result === '0-1' ? (playerColor === 'b' ? 'Vitória' : 'Derrota')
      : result === '1/2-1/2' ? 'Empate' : 'Em andamento';
  const site = String(headers.Site ?? '').trim();
  let siteUrl = null;
  let siteId = null;
  try {
    const parsed = new URL(site);
    if (['lichess.org', 'www.lichess.org'].includes(parsed.hostname.toLowerCase())) {
      siteUrl = parsed.toString();
      const segments = parsed.pathname.split('/').filter(Boolean);
      siteId = segments[0] === 'game' && segments[1] === 'export'
        ? segments[2] ?? null
        : segments[0] ?? null;
    }
  } catch { /* Ignore malformed or non-Lichess Site tags. */ }
  const id = game.id ?? siteId ?? site.match(/lichess\.org\/([A-Za-z0-9]+)/i)?.[1] ?? null;
  return {
    id,
    url: siteUrl ?? (id ? 'https://lichess.org/' + encodeURIComponent(id) : null),
    date: headers.UTCDate ?? headers.Date ?? '',
    event: headers.Event ?? 'Partida Lichess',
    opponent: opponent || 'Adversário desconhecido',
    result: playerResult,
    opening: headers.Opening ?? (headers.ECO ? 'Abertura ' + headers.ECO : 'Sem classificação'),
    headers,
    playerColor,
    moves: game.moves ?? []
  };
}

export function parseLichessPgnGames(source) {
  const text = String(source ?? '').trim();
  if (!text) return [];
  const chunks = text.split(/(?=^\[Event\s)/m).map(chunk => chunk.trim()).filter(Boolean);
  const games = [];
  for (const chunk of chunks) {
    const variant = chunk.match(/^\[Variant\s+"([^"]+)"\]/mi)?.[1]?.toLowerCase();
    if (variant && variant !== 'standard') continue;
    const chess = new Chess();
    const standardPgn = chunk.replace(/^\[Variant\s+"Standard"\]\s*$/gmi, '');
    chess.loadPgn(standardPgn);
    const headers = chess.getHeaders();
    const moves = chess.history({ verbose: true }).map(move => ({
      san: move.san,
      uci: move.from + move.to + (move.promotion ?? ''),
      color: move.color,
      before: move.before,
      after: move.after
    }));
    if (moves.length) {
      const identity = gameIdentity({ headers }, 'w');
      games.push({ ...identity, headers, moves });
    }
  }
  return games;
}

/**
 * Compare the first deviation in each game against every active repertoire
 * applicable to the player's color. The analysis is read-only.
 */
export function analyzeLichessGames(games, repertoires, positions, username, { repertoireIds = null } = {}) {
  const selectedIds = Array.isArray(repertoireIds) ? new Set(repertoireIds.map(String)) : null;
  return (games ?? []).map(game => {
    const headers = game.headers ?? {};
    const playerColor = playerColorForGame(headers, username);
    const identity = gameIdentity(game, playerColor);
    if (!playerColor) return { ...identity, status: 'unknown-player' };

    const applicable = (repertoires ?? []).filter(repertoire =>
      !repertoire.archived && (!selectedIds || selectedIds.has(String(repertoire.id))) && (repertoire.color === playerColor || repertoire.color === 'both')
    );
    if (!applicable.length) return { ...identity, status: 'no-repertoire' };

    const repertoireIds = new Set(applicable.map(item => String(item.id)));
    const byFen = new Map();
    for (const position of positions ?? []) {
      const repertoireId = String(position.repertoireId ?? 'legacy-default');
      if (!repertoireIds.has(repertoireId)) continue;
      const fen = position.fen ?? position.positionKey;
      if (!fen) continue;
      let key;
      try { key = normalizeFen(fen); } catch { continue; }
      const entry = byFen.get(key) ?? { moves: new Map(), repertoireNames: new Set() };
      entry.repertoireNames.add(applicable.find(item => String(item.id) === repertoireId)?.name ?? 'Repertório');
      for (const move of acceptedMoves(position)) {
        if (!entry.moves.has(move.uci)) entry.moves.set(move.uci, move.san ?? move.uci);
      }
      byFen.set(key, entry);
    }

    const moveList = game.moves ?? [];
    for (let index = 0; index < moveList.length; index += 1) {
      const move = moveList[index];
      const beforeFen = move.before;
      const afterFen = move.after;
      if (!beforeFen || !afterFen) continue;
      let beforeKey, afterKey;
      try {
        beforeKey = normalizeFen(beforeFen);
        afterKey = normalizeFen(afterFen);
      } catch { continue; }

      if (move.color === playerColor) {
        const position = byFen.get(beforeKey);
        const expected = position ? [...position.moves.entries()].map(([uci, san]) => ({ uci, san })) : [];
        if (!position || !position.moves.has(move.uci)) {
          return {
            ...identity,
            status: 'deviation',
            deviation: {
              actor: 'player',
              ply: index + 1,
              moveNumber: Math.ceil((index + 1) / 2),
              color: move.color,
              san: move.san,
              uci: move.uci,
              fen: beforeFen,
              resultingFen: afterFen,
              expectedMoves: expected,
              repertoireNames: position ? [...position.repertoireNames] : []
            },
            lineBefore: moveList.slice(0, index).map(item => item.san)
          };
        }
      } else if (index + 1 < moveList.length && moveList[index + 1].color === playerColor) {
        const nextPosition = byFen.get(afterKey);
        if (!nextPosition || !nextPosition.moves.size) {
          return {
            ...identity,
            status: 'deviation',
            deviation: {
              actor: 'opponent',
              ply: index + 1,
              moveNumber: Math.ceil((index + 1) / 2),
              color: move.color,
              san: move.san,
              uci: move.uci,
              fen: beforeFen,
              resultingFen: afterFen,
              expectedMoves: [],
              repertoireNames: []
            },
            lineBefore: moveList.slice(0, index).map(item => item.san)
          };
        }
      }
    }
    return { ...identity, status: 'covered' };
  });
}
