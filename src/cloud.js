import { createClient } from '@supabase/supabase-js';
import { getAllPositions, getAllRepertoires, getAllReviews, putPosition, putRepertoire, putReview } from './storage.js';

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

function newer(local, remote) {
  const a = Date.parse(local?.updatedAt ?? 0) || 0;
  const b = Date.parse(remote?.updated_at ?? remote?.payload?.updatedAt ?? 0) || 0;
  return a > b;
}

async function syncStore(table, localRecords, saveLocal, foreignKey) {
  const { data: remoteRows, error: readError } = await supabase.from(table).select('record_id,payload,updated_at');
  if (readError) throw readError;
  const localById = new Map(localRecords.map(record => [String(record.id), record]));
  const remoteById = new Map((remoteRows ?? []).map(row => [String(row.record_id), row]));
  let downloaded = 0, uploaded = 0;
  for (const [id, row] of remoteById) {
    const local = localById.get(id);
    if (!local || newer(row.payload, { ...row, updated_at: row.updated_at })) {
      if (!local || (Date.parse(row.updated_at) || 0) > (Date.parse(local.updatedAt) || 0)) {
        await saveLocal(row.payload);
        downloaded++;
      }
    }
  }
  const refreshed = await localRecords();
  const rows = refreshed.filter(record => {
    const remote = remoteById.get(String(record.id));
    return !remote || (Date.parse(record.updatedAt) || 0) > (Date.parse(remote.updated_at) || 0);
  }).map(record => ({
    record_id: String(record.id),
    payload: record,
    ...(foreignKey ? { [foreignKey]: String(record[foreignKey === 'repertoire_id' ? 'repertoireId' : 'positionId'] ?? '') } : {})
  }));
  if (rows.length) {
    const { error } = await supabase.from(table).upsert(rows, { onConflict: 'user_id,record_id' });
    if (error) throw error;
    uploaded = rows.length;
  }
  return { downloaded, uploaded };
}

export async function syncAll() {
  if (!supabase) throw new Error('Configure as variáveis do Supabase para ativar a sincronização.');
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!session) throw new Error('Entre na sua conta para sincronizar.');
  const repertoires = await syncStore('sync_repertoires', getAllRepertoires, putRepertoire);
  const positions = await syncStore('sync_positions', getAllPositions, putPosition, 'repertoire_id');
  const reviews = await syncStore('sync_reviews', getAllReviews, putReview, 'position_id');
  return {
    downloaded: repertoires.downloaded + positions.downloaded + reviews.downloaded,
    uploaded: repertoires.uploaded + positions.uploaded + reviews.uploaded
  };
}
