import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  stores: { repertoires: [], positions: [], reviews: [], tombstones: [] },
  remote: {},
  uploads: [],
  failUpload: false,
  createClient: vi.fn()
}));

vi.mock('@supabase/supabase-js', () => ({ createClient: h.createClient }));

function queryFor(table) {
  const query = {
    select: vi.fn(() => query),
    order: vi.fn(() => query),
    range: vi.fn(async () => ({ data: h.remote[table] ?? [], error: null })),
    upsert: vi.fn(async rows => {
      if (h.failUpload) return { error: new Error('network unavailable') };
      h.uploads.push({ table, rows });
      return { error: null };
    })
  };
  return query;
}

function makeClient() {
  return {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: { user: { id: 'user-test-1' } } },
        error: null
      })),
      signInWithOtp: vi.fn(),
      signOut: vi.fn()
    },
    from: vi.fn(table => queryFor(table))
  };
}

describe('cloud sync integration boundary', () => {
  let syncAll;

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test-key');

    h.stores = { repertoires: [], positions: [], reviews: [], tombstones: [] };
    h.remote = {};
    h.uploads = [];
    h.failUpload = false;

    h.createClient.mockImplementation(() => makeClient());

    vi.doMock('../src/storage.js', () => ({
      getAllRepertoires: vi.fn(async () => [...h.stores.repertoires]),
      getAllPositions: vi.fn(async () => [...h.stores.positions]),
      getAllReviews: vi.fn(async () => [...h.stores.reviews]),
      getAllSyncTombstones: vi.fn(async () => [...h.stores.tombstones]),
      putSyncTombstone: vi.fn(async (table, recordId, deletedAt) => {
        h.stores.tombstones = h.stores.tombstones.filter(item => !(item.table === table && String(item.recordId) === String(recordId)));
        h.stores.tombstones.push({ table, recordId: String(recordId), deletedAt });
      }),
      clearSyncTombstone: vi.fn(async (table, recordId) => {
        h.stores.tombstones = h.stores.tombstones.filter(item => !(item.table === table && String(item.recordId) === String(recordId)));
      }),
      deleteSyncedRecord: vi.fn(async (table, id) => {
        const key = table === 'sync_repertoires' ? 'repertoires' : table === 'sync_positions' ? 'positions' : 'reviews';
        h.stores[key] = h.stores[key].filter(item => String(item.id) !== String(id));
      }),
      putPosition: vi.fn(async record => {
        h.stores.positions = h.stores.positions.filter(item => String(item.id) !== String(record.id));
        h.stores.positions.push(record);
      }),
      putRepertoire: vi.fn(async record => {
        h.stores.repertoires = h.stores.repertoires.filter(item => String(item.id) !== String(record.id));
        h.stores.repertoires.push(record);
      }),
      putReview: vi.fn(async record => {
        h.stores.reviews = h.stores.reviews.filter(item => String(item.id) !== String(record.id));
        h.stores.reviews.push(record);
      })
    }));

    ({ syncAll } = await import('../src/cloud.js'));
  });

  it('downloads remote records into the matching local stores', async () => {
    h.remote = {
      sync_repertoires: [{
        record_id: 'rep-1',
        payload: { id: 'rep-1', name: 'Abertura Italiana' },
        updated_at: '2026-06-01T10:00:00.000Z',
        deleted_at: null
      }],
      sync_positions: [{
        record_id: 'pos-1',
        payload: { id: 'pos-1', repertoireId: 'rep-1', acceptedMoves: [] },
        updated_at: '2026-06-01T10:00:00.000Z',
        deleted_at: null
      }],
      sync_reviews: [{
        record_id: 'review-1',
        payload: { id: 'review-1', positionId: 'pos-1', rating: 3 },
        updated_at: '2026-06-01T10:00:00.000Z',
        deleted_at: null
      }]
    };

    const result = await syncAll();

    expect(h.stores.repertoires).toEqual([expect.objectContaining({ id: 'rep-1', name: 'Abertura Italiana' })]);
    expect(h.stores.positions).toEqual([expect.objectContaining({ id: 'pos-1', repertoireId: 'rep-1' })]);
    expect(h.stores.reviews).toEqual([expect.objectContaining({ id: 'review-1', positionId: 'pos-1' })]);
    expect(result.downloaded).toBe(3);
    expect(result.uploaded).toBe(0);
    expect(h.uploads).toHaveLength(0);
  });

  it('uploads local-only records scoped to the authenticated user', async () => {
    h.stores.repertoires = [{
      id: 'rep-local',
      name: 'Defesa Siciliana',
      createdAt: '2026-06-02T10:00:00.000Z',
      updatedAt: '2026-06-02T10:00:00.000Z'
    }];

    const result = await syncAll();
    const repertoireUpload = h.uploads.find(item => item.table === 'sync_repertoires');

    expect(repertoireUpload.rows).toEqual([expect.objectContaining({
      user_id: 'user-test-1',
      record_id: 'rep-local',
      payload: expect.objectContaining({ id: 'rep-local' }),
      deleted_at: null
    })]);
    expect(result.uploaded).toBe(1);
    expect(result.diagnostics.repertoires.pendingUploads).toBe(1);
  });

  it('applies a remote deletion tombstone without uploading the deleted local record', async () => {
    h.stores.repertoires = [{
      id: 'rep-deleted',
      name: 'Removido',
      updatedAt: '2026-05-01T10:00:00.000Z'
    }];
    h.remote.sync_repertoires = [{
      record_id: 'rep-deleted',
      payload: { id: 'rep-deleted' },
      updated_at: '2026-05-02T10:00:00.000Z',
      deleted_at: '2026-05-02T10:00:00.000Z'
    }];

    const result = await syncAll();

    expect(h.stores.repertoires).toEqual([]);
    expect(h.stores.tombstones).toContainEqual(expect.objectContaining({
      table: 'sync_repertoires',
      recordId: 'rep-deleted'
    }));
    expect(h.uploads.flatMap(item => item.rows).some(row => row.record_id === 'rep-deleted')).toBe(false);
    expect(result.downloaded).toBe(1);
  });

  it('rejects an upload failure and leaves the local source record intact for retry', async () => {
    h.stores.repertoires = [{
      id: 'rep-offline',
      name: 'Local preservado',
      createdAt: '2026-06-03T10:00:00.000Z',
      updatedAt: '2026-06-03T10:00:00.000Z'
    }];
    h.failUpload = true;

    await expect(syncAll()).rejects.toThrow('network unavailable');
    expect(h.stores.repertoires).toEqual([expect.objectContaining({
      id: 'rep-offline',
      name: 'Local preservado'
    })]);
  });

  it('keeps a newer local edit and queues it for upload instead of overwriting it', async () => {
    h.stores.repertoires = [{
      id: 'rep-conflict',
      name: 'Versão local mais nova',
      updatedAt: '2026-06-05T10:00:00.000Z'
    }];
    h.remote.sync_repertoires = [{
      record_id: 'rep-conflict',
      payload: { id: 'rep-conflict', name: 'Versão remota antiga' },
      updated_at: '2026-06-04T10:00:00.000Z',
      deleted_at: null
    }];

    await syncAll();

    expect(h.stores.repertoires[0].name).toBe('Versão local mais nova');
    expect(h.uploads.find(item => item.table === 'sync_repertoires').rows[0].payload.name)
      .toBe('Versão local mais nova');
  });

  it('downloads a newer remote edit over an older local copy', async () => {
    h.stores.repertoires = [{
      id: 'rep-remote-newer',
      name: 'Versão local antiga',
      updatedAt: '2026-06-04T10:00:00.000Z'
    }];
    h.remote.sync_repertoires = [{
      record_id: 'rep-remote-newer',
      payload: { id: 'rep-remote-newer', name: 'Versão remota mais nova' },
      updated_at: '2026-06-05T10:00:00.000Z',
      deleted_at: null
    }];

    const result = await syncAll();

    expect(h.stores.repertoires[0].name).toBe('Versão remota mais nova');
    expect(result.downloaded).toBe(1);
    expect(h.uploads.flatMap(item => item.rows).some(row => row.record_id === 'rep-remote-newer')).toBe(false);
  });

});