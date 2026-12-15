import { createClient } from '@supabase/supabase-js';
import { getAllPositions, getAllRepertoires, getAllReviews, getAllSyncTombstones, putSyncTombstone, clearSyncTombstone, deleteSyncedRecord, putPosition, putRepertoire, putReview } from './storage.js';
import { ensureMoveCards, mergePositionMoveCards } from './study-cards.js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const cloudConfigured = Boolean(url && key && url.startsWith('https://') && key.startsWith('sb_publishable_'));
export const supabase = cloudConfigured ? createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
}) : null;

export async function sendMagicLink(email) {
  if (!supabase) throw new Error('A sincronização ainda não foi configurada nesta publicação.');
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: window.location.href }
  });
  if (error) throw error;
}

export async function signOutCloud() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

async function fetchAllRemoteRows(table) {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(table)
      .select('record_id,payload,updated_at,deleted_at')
      .order('record_id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

function stableStringify(value) {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

async function syncStore(table, localRecords, saveLocal, userId, foreignKey, deleteLocal, mergeLocalRemote = null) {
  const remoteRows = await fetchAllRemoteRows(table);

  const initialLocal = await localRecords();
  const localById = new Map(initialLocal.map(record => [String(record.id), record]));
  let blockedByTombstone = 0;
  let localNewer = 0;
  let sameOrOlderLocal = 0;
  let remoteNewer = 0;
  const tombstones = (await getAllSyncTombstones()).filter(item => item.table === table);
  const tombstoneById = new Map(tombstones.map(item => [String(item.recordId), item]));
  const remoteById = new Map((remoteRows ?? []).map(row => [String(row.record_id), row]));
  let downloaded = 0;
  let uploaded = 0;

  for (const [id, row] of remoteById) {
    const local = localById.get(id);
    const localTombstone = tombstoneById.get(id);
    const remoteVersion = Date.parse(row.deleted_at || row.updated_at) || 0;
    const localVersion = Date.parse(local?.updatedAt) || 0;
    const tombstoneVersion = Date.parse(localTombstone?.deletedAt) || 0;

    if (row.deleted_at) {
      if (local && localVersion > remoteVersion) { localNewer++; continue; }
      if (tombstoneVersion > remoteVersion) { blockedByTombstone++; continue; }
      if (local) {
        await deleteLocal(id);
        downloaded++;
      }
      await putSyncTombstone(table, id, row.deleted_at);
      tombstoneById.set(id, { table, recordId: id, deletedAt: row.deleted_at });
      continue;
    }

    if (tombstoneVersion >= (Date.parse(row.updated_at) || 0) && tombstoneVersion >= localVersion) {
      blockedByTombstone++;
      continue;
    }
    if (local && mergeLocalRemote) {
      const remotePayload = {
        ...row.payload,
        updatedAt: row.payload?.updatedAt || row.updated_at
      };
      const merged = await mergeLocalRemote(local, remotePayload);
      const differsLocal = stableStringify(merged) !== stableStringify(local);
      const differsRemote = stableStringify(merged) !== stableStringify(remotePayload);
      if (differsRemote) {
        const stamp = new Date(Math.max(Date.now(), localVersion + 1, remoteVersion + 1)).toISOString();
        merged.updatedAt = stamp;
        if (Array.isArray(merged.moveCards)) merged.moveCardsUpdatedAt = stamp;
      }
      if (differsLocal || differsRemote) {
        await saveLocal(merged);
        localById.set(id, merged);
        if (differsLocal) downloaded++;
        if (differsRemote) localNewer++;
      } else {
        sameOrOlderLocal++;
      }
      await clearSyncTombstone(table, id);
      tombstoneById.delete(id);
      continue;
    }
    if (!local || (Date.parse(row.updated_at) || 0) > localVersion) {
      await saveLocal({
        ...row.payload,
        updatedAt: row.payload?.updatedAt || row.updated_at
      });
      await clearSyncTombstone(table, id);
      tombstoneById.delete(id);
      if (local) remoteNewer++;
      downloaded++;
    } else if (localVersion > (Date.parse(row.updated_at) || 0)) {
      localNewer++;
    } else {
      sameOrOlderLocal++;
    }
  }

  // Normalize local-only positions only after checking remote tombstones. This
  // avoids turning a legacy card migration into a newer edit that could revive a deletion.
  if (mergeLocalRemote) {
    for (let index = 0; index < initialLocal.length; index += 1) {
      const record = initialLocal[index];
      const id = String(record.id);
      if (remoteById.has(id)) continue;
      const tombstone = tombstoneById.get(id);
      const localVersion = Date.parse(record.updatedAt) || Date.parse(record.createdAt) || 0;
      if ((Date.parse(tombstone?.deletedAt) || 0) >= localVersion) continue;
      const normalized = await ensureMoveCards(record);
      if (stableStringify(normalized) !== stableStringify(record)) {
        await saveLocal(normalized);
        initialLocal[index] = normalized;
        localById.set(id, normalized);
      }
    }
  }

  // Legacy records without updatedAt must receive a stable timestamp before upload.
  // Prefer createdAt so old records do not appear newer merely because they were migrated.
  for (const record of initialLocal) {
    if (record.updatedAt) continue;
    const id = String(record.id);
    if (remoteById.has(id)) continue; // A remote copy, if present, was reconciled above.
    const tombstone = tombstoneById.get(id);
    const tombstoneVersion = Date.parse(tombstone?.deletedAt) || 0;
    const createdVersion = Date.parse(record.createdAt) || 0;
    if (tombstoneVersion >= createdVersion) continue;
    await saveLocal({
      ...record,
      updatedAt: record.createdAt || new Date().toISOString()
    });
  }

  const refreshed = await localRecords();
  const liveRows = refreshed.filter(record => {
    const id = String(record.id);
    const remote = remoteById.get(id);
    const tombstone = tombstoneById.get(id);
    const localVersion = Date.parse(record.updatedAt) || 0;
    const tombstoneVersion = Date.parse(tombstone?.deletedAt) || 0;
    if (tombstoneVersion >= localVersion) return false;
    if (!remote) return true;
    const remoteVersion = Date.parse(remote.deleted_at || remote.updated_at) || 0;
    return localVersion > remoteVersion;
  }).map(record => ({
    user_id: userId,
    record_id: String(record.id),
    payload: {
      ...record,
      updatedAt: record.updatedAt || record.createdAt || new Date().toISOString()
    },
    updated_at: record.updatedAt || record.createdAt || new Date().toISOString(),
    deleted_at: null,
    ...(foreignKey ? { [foreignKey]: String(record[foreignKey === 'repertoire_id' ? 'repertoireId' : 'positionId'] ?? '') } : {})
  }));

  const deletionRows = [...tombstoneById.values()].filter(tombstone => {
    const remote = remoteById.get(String(tombstone.recordId));
    const deletedAt = Date.parse(tombstone.deletedAt) || 0;
    const remoteVersion = remote ? (Date.parse(remote.deleted_at || remote.updated_at) || 0) : 0;
    return !remote || (remote.deleted_at ? deletedAt > remoteVersion : deletedAt >= remoteVersion);
  }).map(tombstone => ({
    user_id: userId,
    record_id: String(tombstone.recordId),
    payload: { id: String(tombstone.recordId) },
    updated_at: tombstone.deletedAt,
    deleted_at: tombstone.deletedAt
  }));

  const rows = [...liveRows, ...deletionRows];
  if (rows.length) {
    const { error } = await supabase.from(table).upsert(rows, { onConflict: 'user_id,record_id' });
    if (error) throw error;
    uploaded = rows.length;
  }

  for (const record of refreshed) {
    const id = String(record.id);
    const tombstone = tombstoneById.get(id);
    if (tombstone && (Date.parse(record.updatedAt) || 0) > (Date.parse(tombstone.deletedAt) || 0)) {
      await clearSyncTombstone(table, id);
    }
  }
  const pendingUploads = liveRows.length;
  const pendingDeletions = deletionRows.length;
  return {
    downloaded,
    uploaded,
    diagnostics: {
      localCount: refreshed.length,
      remoteCount: remoteRows?.length ?? 0,
      downloaded,
      uploaded,
      missingUpdatedAt: refreshed.filter(record => !record.updatedAt).length,
      pendingUploads,
      pendingDeletions,
      tombstoneCount: tombstoneById.size,
      blockedByTombstone,
      localNewer,
      remoteNewer,
      sameOrOlderLocal
    }
  };
}

export async function syncAll() {
  if (!supabase) throw new Error('Configure as variáveis do Supabase para ativar a sincronização.');
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!session) throw new Error('Entre na sua conta para sincronizar.');
  const userId = session.user.id;
  const repertoires = await syncStore('sync_repertoires', getAllRepertoires, putRepertoire, userId, null, id => deleteSyncedRecord('sync_repertoires', id));
  const positions = await syncStore('sync_positions', getAllPositions, putPosition, userId, 'repertoire_id', id => deleteSyncedRecord('sync_positions', id), mergePositionMoveCards);
  const reviews = await syncStore('sync_reviews', getAllReviews, putReview, userId, 'position_id', id => deleteSyncedRecord('sync_reviews', id));
  return {
    downloaded: repertoires.downloaded + positions.downloaded + reviews.downloaded,
    uploaded: repertoires.uploaded + positions.uploaded + reviews.uploaded,
    diagnostics: {
      repertoires: repertoires.diagnostics,
      positions: positions.diagnostics,
      reviews: reviews.diagnostics
    }
  };
}
