import { Chess } from 'chess.js';
import { identifyOpening, translateOpeningName } from './opening-names.js';

function normalizedName(value) {
  return String(value ?? '').trim().toLocaleLowerCase();
}

function parseDate(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === '????.??.??') return null;
  const normalized = /^\d{4}\.\d{2}\.\d{2}$/.test(raw) ? raw.replaceAll('.', '-') : raw;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function gameUrl(site) {
  try {
    const url = new URL(String(site ?? '').trim());
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

function classifySpeed(headers) {
  const event = String(headers?.Event ?? '').toLowerCase();
  if (/ultra.?bullet/.test(event)) return 'ultrabullet';
  if (/bullet/.test(event)) return 'bullet';
  if (/blitz/.test(event)) return 'blitz';
  if (/rapid/.test(event)) return 'rapid';
  if (/daily|correspondence/.test(event)) return 'daily';
  if (/classical/.test(event)) return 'classical';
  if (/^1\//.test(String(headers?.TimeControl ?? '').trim())) return 'daily';

  const control = String(headers?.TimeControl ?? '').trim();
  const match = control.match(/^(\d+)(?:\+(\d+))?$/);
  if (!match) return 'unknown';
  const base = Number(match[1]);
  const increment = Number(match[2] ?? 0);
  const estimated = base + increment * 40;
  if (estimated <= 120) return 'bullet';
  if (estimated <= 480) return 'blitz';
  if (estimated <= 1500) return 'rapid';
  return 'classical';
}

function targetOutcome(result, color) {
  if (result === '1/2-1/2') return 'draw';
  if (result === '1-0') return color === 'w' ? 'win' : 'loss';
  if (result === '0-1') return color === 'b' ? 'win' : 'loss';
  return 'unknown';
}

function openingLabel(headers, moves = []) {
  const eco = String(headers?.ECO ?? '').trim();
  const identified = identifyOpening(moves, eco);
  if (identified?.name) return identified.name;
  const opening = translateOpeningName(headers?.Opening);
  if (opening) return opening;
  return eco ? 'Abertura ' + eco : 'Abertura não identificada';
}

function summarize(games) {
  const decisive = games.filter(game => game.outcome !== 'unknown');
  const wins = decisive.filter(game => game.outcome === 'win').length;
  const draws = decisive.filter(game => game.outcome === 'draw').length;
  const losses = decisive.filter(game => game.outcome === 'loss').length;
  return {
    games: games.length,
    decisiveGames: decisive.length,
    wins,
    draws,
    losses,
    scorePercent: decisive.length ? Math.round((wins + draws * 0.5) / decisive.length * 100) : null
  };
}

function sampleAssessment(count) {
  if (count < 10) return { level: 'insufficient', label: 'Amostra muito pequena', note: 'Não permite inferir uma tendência confiável.' };
  if (count < 20) return { level: 'low', label: 'Amostra pequena', note: 'Trate os percentuais com bastante cautela.' };
  if (count < 50) return { level: 'limited', label: 'Evidência limitada', note: 'A tendência ainda pode refletir variação da amostra.' };
  return { level: 'descriptive', label: 'Amostra descritiva', note: 'Mais partidas ajudam, mas não garantem poder preditivo.' };
}

/**
 * Parse a multi-game PGN export into read-only game records.
 * Standard chess only; malformed and non-standard games are skipped.
 */
export function parseOpponentPgnGames(source) {
  const text = String(source ?? '').replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const chunks = text.split(/(?=^\[Event\s)/m).map(chunk => chunk.trim()).filter(Boolean);
  const games = [];

  for (const chunk of chunks) {
    try {
      const variant = chunk.match(/^\[Variant\s+"([^"]+)"\]/mi)?.[1]?.toLowerCase();
      if (variant && variant !== 'standard') continue;
      const chess = new Chess();
      chess.loadPgn(chunk);
      const headers = chess.getHeaders();
      const moves = chess.history({ verbose: true }).map(move => ({
        san: move.san,
        uci: move.from + move.to + (move.promotion ?? ''),
        color: move.color,
        before: move.before,
        after: move.after
      }));
      if (!moves.length) continue;
      const site = String(headers.Site ?? '').trim();
      const url = gameUrl(site);
      const lichessId = url && /(^|\.)lichess\.org$/i.test(new URL(url).hostname)
        ? new URL(url).pathname.split('/').filter(Boolean)[0] ?? null
        : null;
      games.push({
        id: (lichessId ?? site) || null,
        url,
        headers,
        moves,
        date: parseDate(headers.UTCDate ?? headers.Date),
        event: headers.Event ?? 'Partida PGN',
        opening: openingLabel(headers, moves),
        eco: String(headers.ECO ?? '').trim() || null,
        speed: classifySpeed(headers),
        result: String(headers.Result ?? '*')
      });
    } catch {
      // A malformed game must not prevent the remaining PGN collection from loading.
    }
  }
  return games;
}

/**
 * Build a descriptive profile of one player from already-fetched public games.
 * No persistence, network access, repertoire writes, or FSRS changes occur here.
 */
export function buildOpponentProfile(games = [], username = '', { speeds = null } = {}) {
  const target = normalizedName(username);
  if (!target) throw new Error('Informe o username do adversário.');
  const speedFilter = Array.isArray(speeds) && speeds.length ? new Set(speeds) : null;
  const analyzed = [];

  for (const game of games ?? []) {
    const headers = game.headers ?? {};
    const white = normalizedName(headers.White);
    const black = normalizedName(headers.Black);
    const playerColor = white === target ? 'w' : black === target ? 'b' : null;
    if (!playerColor) continue;
    const speed = game.speed ?? classifySpeed(headers);
    if (speedFilter && !speedFilter.has(speed)) continue;
    const result = game.result ?? headers.Result ?? '*';
    const opponent = playerColor === 'w' ? headers.Black : headers.White;
    analyzed.push({
      id: game.id ?? null,
      url: game.url ?? gameUrl(headers.Site),
      date: game.date ?? parseDate(headers.UTCDate ?? headers.Date),
      event: game.event ?? headers.Event ?? 'Partida',
      opening: game.opening ?? openingLabel(headers, game.moves ?? []),
      eco: game.eco ?? (String(headers.ECO ?? '').trim() || null),
      speed,
      playerColor,
      opponent: String(opponent ?? 'Adversário desconhecido'),
      outcome: targetOutcome(result, playerColor),
      result: String(result),
      plyCount: Array.isArray(game.moves) ? game.moves.length : null
    });
  }

  analyzed.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  const byColor = ['w', 'b'].map(color => {
    const colorGames = analyzed.filter(game => game.playerColor === color);
    const openingsMap = new Map();
    for (const game of colorGames) {
      if (!openingsMap.has(game.opening)) openingsMap.set(game.opening, []);
      openingsMap.get(game.opening).push(game);
    }
    const openings = [...openingsMap.entries()].map(([name, items]) => ({
      name,
      eco: items.find(item => item.eco)?.eco ?? null,
      frequency: colorGames.length ? Math.round(items.length / colorGames.length * 100) : 0,
      latestDate: items.find(item => item.date)?.date ?? null,
      ...summarize(items),
      sample: sampleAssessment(items.length)
    })).sort((a, b) => b.games - a.games || (b.latestDate ?? '').localeCompare(a.latestDate ?? '') || a.name.localeCompare(b.name));
    const summary = summarize(colorGames);
    return {
      color,
      games: colorGames.length,
      latestDate: colorGames.find(item => item.date)?.date ?? null,
      ...summary,
      sample: sampleAssessment(colorGames.length),
      openings,
      recentGames: colorGames.slice(0, 10)
    };
  });

  const bySpeed = [...new Set(analyzed.map(game => game.speed))].sort().map(speed => {
    const speedGames = analyzed.filter(game => game.speed === speed);
    return {
      speed,
      ...summarize(speedGames),
      byColor: ['w', 'b'].map(color => ({
        color,
        ...summarize(speedGames.filter(game => game.playerColor === color))
      }))
    };
  });

  return {
    username: String(username).trim(),
    totalGames: analyzed.length,
    latestDate: analyzed.find(item => item.date)?.date ?? null,
    sample: sampleAssessment(analyzed.length),
    byColor,
    bySpeed,
    games: analyzed
  };
}
