import { normalizeFen } from './pgn.js';
import { getLichessCacheEntry, putLichessCacheEntry } from './storage.js';
import { fetchLichessOpeningStats, fetchLichessMastersStats } from './lichess.js';

const CACHE_VERSION = 1;
const LICHESS_TTL = 7 * 24 * 60 * 60 * 1000;
const MASTERS_TTL = 30 * 24 * 60 * 60 * 1000;
let requestQueue = Promise.resolve();

export function lichessCacheKey(fen, { source = 'lichess', ratings = [2000, 2200, 2500], speeds = ['rapid', 'classical'] } = {}) {
  const filters = source === 'lichess'
    ? `r=${[...ratings].map(Number).sort((a, b) => a - b).join(',')};s=${[...speeds].map(String).sort().join(',')}`
    : 'masters';
  return `v${CACHE_VERSION}|${source}|${normalizeFen(fen)}|${filters}`;
}

function enqueueRequest(operation) {
  const result = requestQueue.then(operation, operation);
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
  const key = lichessCacheKey(fen, options);
  const cached = await getLichessCacheEntry(key);
  if (cached && cached.expiresAt > now) {
    return { stats: cached.stats, cached: true, source, fetchedAt: cached.fetchedAt };
  }

  // Lichess asks clients to make only one Explorer request at a time.
  const stats = await enqueueRequest(() => source === 'masters'
    ? fetchLichessMastersStats(normalizeFen(fen))
    : fetchLichessOpeningStats(normalizeFen(fen), { ratings, speeds }));
  const fetchedAt = new Date(now).toISOString();
  const ttl = source === 'masters' ? MASTERS_TTL : LICHESS_TTL;
  await putLichessCacheEntry({ key, source, fen: normalizeFen(fen), filters: options, stats, fetchedAt, expiresAt: now + ttl });
  return { stats, cached: false, source, fetchedAt };
}
