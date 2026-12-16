import { normalizeFen } from './pgn.js';
import { getLichessCacheEntry, putLichessCacheEntry } from './storage.js';
import { fetchLichessOpeningStats, fetchLichessMastersStats } from './lichess.js';

const CACHE_VERSION = 2;
const LICHESS_TTL = 7 * 24 * 60 * 60 * 1000;
const MASTERS_TTL = 30 * 24 * 60 * 60 * 1000;
// Explorer requests are serialized and spaced to avoid bursts that trigger HTTP 429.
const MIN_REQUEST_INTERVAL = 1100;
const RATE_LIMIT_COOLDOWN = 60 * 1000;
let requestQueue = Promise.resolve();
let lastRequestAt = 0;
let cooldownUntil = 0;

export function ratingsForMinimum(minimum = 2000) {
  const groups = [1600, 1800, 2000, 2200, 2500];
  const threshold = Number(minimum);
  if (!groups.includes(threshold)) throw new RangeError('Faixa mínima de rating inválida.');
  return groups.filter(rating => rating >= threshold);
}

export function lichessCacheKey(fen, { source = 'lichess', ratings = [2000, 2200, 2500], speeds = ['rapid', 'classical'] } = {}) {
  const filters = source === 'lichess'
    ? `r=${[...ratings].map(Number).sort((a, b) => a - b).join(',')};s=${[...speeds].map(String).sort().join(',')}`
    : 'masters';
  return `v${CACHE_VERSION}|${source}|${normalizeFen(fen)}|${filters}`;
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function enqueueRequest(operation) {
  const result = requestQueue.then(async () => {
    const delay = Math.max(
      MIN_REQUEST_INTERVAL - (Date.now() - lastRequestAt),
      cooldownUntil - Date.now(),
      0
    );
    if (delay > 0) await wait(delay);
    lastRequestAt = Date.now();
    try {
      return await operation();
    } catch (error) {
      if (error?.status === 429) cooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN;
      throw error;
    }
  });
  requestQueue = result.catch(() => {});
  return result;
}

/** Reads a fresh cached snapshot or fetches and stores it without touching FSRS data. */
export async function getLichessStatsCached(fen, {
  source = 'lichess',
  ratings = [2000, 2200, 2500],
  speeds = ['rapid', 'classical'],
  now = Date.now()
} = {}) {
  const options = { source, ratings, speeds };
  const normalizedFen = normalizeFen(fen);
  const key = lichessCacheKey(normalizedFen, options);
  const cached = await getLichessCacheEntry(key);
  if (cached && cached.expiresAt > now) {
    return { stats: cached.stats, cached: true, source, fetchedAt: cached.fetchedAt };
  }

  let stats;
  // Pause and retry a rate-limited request once. Earlier positions remain cached.
  for (let attempt = 0; ; attempt += 1) {
    try {
      stats = await enqueueRequest(() => source === 'masters'
        ? fetchLichessMastersStats(normalizedFen)
        : fetchLichessOpeningStats(normalizedFen, { ratings, speeds }));
      break;
    } catch (error) {
      if (error?.status !== 429 || attempt >= 1) throw error;
      await wait(RATE_LIMIT_COOLDOWN);
    }
  }
  const fetchedAt = new Date().toISOString();
  const ttl = source === 'masters' ? MASTERS_TTL : LICHESS_TTL;
  await putLichessCacheEntry({ key, source, fen: normalizedFen, filters: options, stats, fetchedAt, expiresAt: Date.now() + ttl });
  return { stats, cached: false, source, fetchedAt };
}
