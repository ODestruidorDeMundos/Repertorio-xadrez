import { activeDeletedMoveUcis, mergeMoveTombstones } from './move-tombstones.js';

const DB_NAME = 'repertorio-xadrez-v3';
const DB_VERSION = 5;
export const LEGACY_REPERTOIRE_ID = 'legacy-default';

let dbPromise;

export function openDatabase() {
  if (!('indexedDB' in globalThis)) return Promise.reject(new Error('Este navegador não oferece IndexedDB.'));
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = event => {
      const db = request.result;
      const tx = request.transaction;
      let positions;
      if (!db.objectStoreNames.contains('positions')) {
        positions = db.createObjectStore('positions', { keyPath: 'id' });
        positions.createIndex('due', 'due', { unique: false });
        positions.createIndex('opening', 'opening', { unique: false });
      } else {
        positions = tx.objectStore('positions');
        if (!positions.indexNames.contains('due')) positions.createIndex('due', 'due', { unique: false });
        if (!positions.indexNames.contains('opening')) positions.createIndex('opening', 'opening', { unique: false });
      }
      if (!db.objectStoreNames.contains('reviews')) {
        db.createObjectStore('reviews', { keyPath: 'id' });
      } else if (event.oldVersion < 3) {
        const oldReviews = tx.objectStore('reviews').getAll();
        oldReviews.onsuccess = () => {
          const records = oldReviews.result;
          db.deleteObjectStore('reviews');
          const migrated = db.createObjectStore('reviews', { keyPath: 'id' });
          for (const record of records) {
            migrated.put({ ...record, id: globalThis.crypto.randomUUID() });
          }
        };
      }
      if (!db.objectStoreNames.contains('lichessCache')) {
        const cache = db.createObjectStore('lichessCache', { keyPath: 'key' });
        cache.createIndex('expiresAt', 'expiresAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('syncTombstones')) db.createObjectStore('syncTombstones', { keyPath: 'id' });
      const repertoires = db.objectStoreNames.contains('repertoires')
        ? tx.objectStore('repertoires')
        : db.createObjectStore('repertoires', { keyPath: 'id' });
      repertoires.put({
        id: LEGACY_REPERTOIRE_ID,
        name: 'Meu repertório anterior',
        opening: 'Importações anteriores',
        color: 'both',
        archived: false,
        legacy: true,
        createdAt: new Date().toISOString()
      });
      // Preserve every existing card and its FSRS schedule while assigning it to
      // the compatibility repertoire. No positions or review logs are deleted.
      const cursorRequest = positions.openCursor();
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor) return;
        if (!cursor.value.repertoireId) {
          cursor.update({ ...cursor.value, repertoireId: LEGACY_REPERTOIRE_ID });
        }
        cursor.continue();
      };
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); dbPromise = null; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Feche outras abas do Repertório para atualizar o banco local.'));
  });
  return dbPromise;
}

export async function transaction(storeName, mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    try { result = operation(store); } catch (error) { reject(error); return; }
    tx.oncomplete = () => resolve(result?.result ?? result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transação cancelada.'));
  });
}

export async function putPosition(position) {
  return transaction('positions', 'readwrite', store => store.put({
    ...position,
    updatedAt: position.updatedAt ?? position.moveCardsUpdatedAt ?? new Date().toISOString()
  }));
}
export async function getAllPositions() { return transaction('positions', 'readonly', store => store.getAll()); }
export async function deletePosition(id) {
  const timestamp = new Date().toISOString();
  const reviews = (await getAllReviews()).filter(item => String(item.positionId) === String(id));
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['positions', 'reviews', 'syncTombstones'], 'readwrite');
    tx.objectStore('positions').delete(id);
    for (const review of reviews) {
      tx.objectStore('reviews').delete(review.id);
      tx.objectStore('syncTombstones').put({ id: 'sync_reviews:' + review.id, table: 'sync_reviews', recordId: String(review.id), deletedAt: timestamp });
    }
    tx.objectStore('syncTombstones').put({ id: 'sync_positions:' + id, table: 'sync_positions', recordId: String(id), deletedAt: timestamp });
    tx.oncomplete = () => resolve({ position: 1, reviews: reviews.length });
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Exclusão cancelada.'));
  });
}
/** Persist the updated FSRS card and its review log as one atomic IndexedDB commit. */
export async function saveReview(position, review) {
  if (!position?.id || !review?.id || String(review.positionId) !== String(position.id)) {
    throw new TypeError('Posição ou registro de revisão inválido.');
  }
  const db = await openDatabase();
  const updatedAt = new Date().toISOString();
  const savedPosition = {
    ...position,
    updatedAt,
    ...(Array.isArray(position.moveCards) ? { moveCardsUpdatedAt: updatedAt } : {})
  };
  const savedReview = { ...review, id: String(review.id), updatedAt };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['positions', 'reviews'], 'readwrite');
    tx.objectStore('positions').put(savedPosition);
    tx.objectStore('reviews').add(savedReview);
    tx.oncomplete = () => resolve({ position: savedPosition, review: savedReview });
    tx.onerror = () => reject(tx.error ?? new Error('Falha ao salvar a avaliação.'));
    tx.onabort = () => reject(tx.error ?? new Error('A avaliação foi cancelada; nenhum dado foi alterado.'));
  });
}
export async function getAllReviews() { return transaction('reviews', 'readonly', store => store.getAll()); }
export async function undoReview(reviewId, restoredPosition) {
  const deletedAt = new Date().toISOString();
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['positions', 'reviews', 'syncTombstones'], 'readwrite');
    tx.objectStore('positions').put({
      ...restoredPosition,
      updatedAt: deletedAt,
      ...(Array.isArray(restoredPosition.moveCards) ? { moveCardsUpdatedAt: deletedAt } : {})
    });
    tx.objectStore('reviews').delete(reviewId);
    tx.objectStore('syncTombstones').put({
      id: 'sync_reviews:' + reviewId,
      table: 'sync_reviews',
      recordId: String(reviewId),
      deletedAt
    });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Não foi possível desfazer a avaliação.'));
  });
}
export async function putReview(review) {
  const record = { ...review, id: String(review.id), updatedAt: review.updatedAt ?? new Date().toISOString() };
  return transaction('reviews', 'readwrite', store => store.put(record));
}
export async function putRepertoire(repertoire) {
  return transaction('repertoires', 'readwrite', store => store.put({ ...repertoire, updatedAt: repertoire.updatedAt ?? new Date().toISOString() }));
}
export async function getAllRepertoires() { return transaction('repertoires', 'readonly', store => store.getAll()); }
export async function getAllSyncTombstones() { return transaction('syncTombstones', 'readonly', store => store.getAll()); }
export async function putSyncTombstone(table, recordId, deletedAt = new Date().toISOString()) {
  const record = { id: table + ':' + recordId, table, recordId: String(recordId), deletedAt };
  return transaction('syncTombstones', 'readwrite', store => store.put(record));
}
export async function clearSyncTombstone(table, recordId) {
  return transaction('syncTombstones', 'readwrite', store => store.delete(table + ':' + recordId));
}
export async function deleteSyncedRecord(table, recordId) {
  const stores = { sync_repertoires: 'repertoires', sync_positions: 'positions', sync_reviews: 'reviews' };
  const storeName = stores[table];
  if (!storeName) throw new Error('Tipo de registro sincronizado inválido.');
  return transaction(storeName, 'readwrite', store => store.delete(recordId));
}
export async function setSetting(key, value) { return transaction('settings', 'readwrite', store => store.put({ key, value })); }
export async function getSetting(key) {
  const record = await transaction('settings', 'readonly', store => store.get(key));
  return record?.value;
}
export async function exportData() {
  const [positions, reviews, repertoires] = await Promise.all([getAllPositions(), getAllReviews(), getAllRepertoires()]);
  return { schema: 2, app: 'repertorio-xadrez', exportedAt: new Date().toISOString(), repertoires, positions, reviews };
}
export async function importData(data) {
  if (data?.app !== 'repertorio-xadrez' || !Array.isArray(data.positions) || !Array.isArray(data.reviews) ||
      (data.schema !== 1 && data.schema !== 2) || (data.schema === 2 && !Array.isArray(data.repertoires))) {
    throw new Error('Backup inválido ou incompatível.');
  }
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['positions', 'reviews', 'repertoires', 'syncTombstones'], 'readwrite');
    const positions = tx.objectStore('positions');
    const reviews = tx.objectStore('reviews');
    const repertoires = tx.objectStore('repertoires');
    tx.objectStore('syncTombstones').clear();
    positions.clear(); reviews.clear(); repertoires.clear();
    const legacy = {
      id: LEGACY_REPERTOIRE_ID, name: 'Meu repertório anterior',
      opening: 'Importações anteriores', color: 'both', archived: false,
      legacy: true, createdAt: new Date().toISOString()
    };
    const repertoireList = data.schema === 2 ? data.repertoires : [legacy];
    repertoireList.forEach(item => repertoires.put(item));
    if (!repertoireList.some(item => item.id === LEGACY_REPERTOIRE_ID)) repertoires.put(legacy);
    data.positions.forEach(item => positions.put({
      ...item,
      repertoireId: item.repertoireId ?? LEGACY_REPERTOIRE_ID
    }));
    data.reviews.forEach(item => reviews.put({ ...item, id: String(item.id ?? globalThis.crypto.randomUUID()) }));
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  });
}

/** Delete one repertoire and only its own cards/review history in one transaction. */
export async function deleteRepertoireData(repertoireId) {
  if (!repertoireId) throw new Error('Repertório inválido.');
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['positions', 'reviews', 'repertoires', 'syncTombstones'], 'readwrite');
    const positions = tx.objectStore('positions');
    const reviews = tx.objectStore('reviews');
    const repertoires = tx.objectStore('repertoires');
    const tombstones = tx.objectStore('syncTombstones');
    const positionsRequest = positions.getAll();
    const reviewsRequest = reviews.getAll();
    let removedPositions = 0;
    let removedReviews = 0;
    let ready = 0;
    const clean = () => {
      ready += 1;
      if (ready !== 2) return;
      const ids = new Set(positionsRequest.result
        .filter(item => (item.repertoireId ?? LEGACY_REPERTOIRE_ID) === repertoireId)
        .map(item => item.id));
      const deletedAt = new Date().toISOString();
      removedPositions = ids.size;
      for (const id of ids) {
        positions.delete(id);
        tombstones.put({ id: 'sync_positions:' + id, table: 'sync_positions', recordId: String(id), deletedAt });
      }
      for (const review of reviewsRequest.result) {
        if (ids.has(review.positionId)) {
          reviews.delete(review.id);
          tombstones.put({ id: 'sync_reviews:' + review.id, table: 'sync_reviews', recordId: String(review.id), deletedAt });
          removedReviews += 1;
        }
      }
      repertoires.delete(repertoireId);
      tombstones.put({ id: 'sync_repertoires:' + repertoireId, table: 'sync_repertoires', recordId: String(repertoireId), deletedAt });
    };
    positionsRequest.onsuccess = clean;
    reviewsRequest.onsuccess = clean;
    positionsRequest.onerror = () => tx.abort();
    reviewsRequest.onerror = () => tx.abort();
    tx.oncomplete = () => resolve({ positions: removedPositions, reviews: removedReviews });
    tx.onerror = () => reject(tx.error ?? new Error('Falha ao excluir o repertório.'));
    tx.onabort = () => reject(tx.error ?? new Error('Exclusão cancelada.'));
  });
}

/** Remove one imported PGN game tree while preserving positions/cards still referenced by other lines. */
export async function deleteLineGroup(repertoireId, selector) {
  if (!repertoireId || !selector) throw new Error('Linha inválida.');
  const criteria = typeof selector === 'string' ? { sourceGroupId: selector } : selector;
  const samePosition = (left, right) => String(left ?? '').trim().split(/\s+/).slice(0, 4).join(' ') === String(right ?? '').trim().split(/\s+/).slice(0, 4).join(' ');
  const matchesLine = (line, position) => {
    if (Array.isArray(criteria.prefixUci)) {
      // A structural branch belongs to the move sequence, not to one PGN
      // game's index, variation path, or import batch. The explorer can merge
      // the same branch from several PGNs, so remove every matching occurrence.
      if (!samePosition(line.replayStartFen ?? position.replayStartFen, criteria.replayStartFen)) return false;
      const sequence = [...(line.replayMoves ?? []), line.uci].filter(Boolean);
      return criteria.prefixUci.length > 0 && criteria.prefixUci.every((uci, index) => sequence[index] === uci);
    }
    const inScope = criteria.sourceGroupId
      ? line.sourceGroupId === criteria.sourceGroupId
      : !line.sourceGroupId && Number(line.game || 1) === Number(criteria.game || 1) && samePosition(line.replayStartFen ?? position.replayStartFen, criteria.replayStartFen);
    return inScope && (line.path ?? 'mainline') === (criteria.path ?? 'mainline');
  };
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['positions', 'reviews', 'syncTombstones'], 'readwrite');
    const positions = tx.objectStore('positions');
    const reviews = tx.objectStore('reviews');
    const tombstones = tx.objectStore('syncTombstones');
    const allPositions = positions.getAll();
    const allReviews = reviews.getAll();
    let removedPositions = 0, updatedPositions = 0, removedReviews = 0, matchedLines = 0;
    let ready = 0;
    const apply = () => {
      if (++ready !== 2) return;
      const deletedAt = new Date().toISOString();
      const removedIds = new Set();
      const orphanCardIds = new Set();
      for (const position of allPositions.result) {
        if (position.repertoireId !== repertoireId) continue;
        const lines = position.lines ?? [];
        if (!lines.some(line => matchesLine(line, position))) continue;
        const remainingLines = lines.filter(line => !matchesLine(line, position));
        const removedLines = lines.filter(line => matchesLine(line, position));
        matchedLines += removedLines.length;
        const remainingContinuations = (position.continuations ?? []).filter(item => {
          if (!Array.isArray(criteria.prefixUci)) {
            return criteria.sourceGroupId
              ? item.sourceGroupId !== criteria.sourceGroupId
              : item.sourceGroupId || Number(item.game || 1) !== Number(criteria.game || 1) || (item.path ?? 'mainline') !== (criteria.path ?? 'mainline');
          }
          return !removedLines.some(line => line.uci === item.afterUci && line.game === item.game && line.path === item.path && line.sourceGroupId === (item.sourceGroupId ?? null));
        });
        const remainingLineUcis = new Set(remainingLines.map(line => line.uci).filter(Boolean));
        const removedLineUcis = new Set(removedLines.map(line => line.uci).filter(Boolean));
        // Persist move-level deletion markers so a stale offline/cloud copy cannot
        // reintroduce an alternative during the next position merge.
        const moveTombstones = mergeMoveTombstones(position);
        for (const uci of removedLineUcis) {
          if (!remainingLineUcis.has(uci)) {
            moveTombstones[uci] = { ...moveTombstones[uci], deletedAt, restoredAt: moveTombstones[uci]?.restoredAt ?? null };
          }
        }
        const deletedMoveUcis = new Set(activeDeletedMoveUcis(moveTombstones));
        const acceptedMoves = (position.acceptedMoves ?? [])
          .filter(move => !deletedMoveUcis.has(String(move.uci)))
          .filter(move => !removedLineUcis.has(move.uci) || remainingLineUcis.has(move.uci));
        for (const line of remainingLines) {
          if (line.uci && !deletedMoveUcis.has(String(line.uci)) && !acceptedMoves.some(move => move.uci === line.uci)) acceptedMoves.push({ uci: line.uci, san: line.san });
        }
        if (!acceptedMoves.length) {
          removedIds.add(position.id);
          for (const card of position.moveCards ?? []) orphanCardIds.add(String(card.cardId ?? (String(position.id) + '::' + card.uci)));
          positions.delete(position.id);
          tombstones.put({ id: 'sync_positions:' + position.id, table: 'sync_positions', recordId: String(position.id), deletedAt });
          removedPositions += 1;
          continue;
        }
        const validUcis = new Set(acceptedMoves.map(move => move.uci));
        const moveCards = (position.moveCards ?? []).filter(card => validUcis.has(card.uci));
        for (const card of position.moveCards ?? []) {
          if (!validUcis.has(card.uci)) orphanCardIds.add(String(card.cardId ?? (String(position.id) + '::' + card.uci)));
        }
        const updated = {
          ...position,
          lines: remainingLines,
          continuations: remainingContinuations,
          moveTombstones,
          deletedMoveUcis: [...deletedMoveUcis],
          acceptedMoves,
          expectedSan: acceptedMoves[0].san,
          expectedUci: acceptedMoves[0].uci,
          sourceGames: [...new Set(remainingLines.map(line => line.game).filter(Number.isFinite))],
          ...(Array.isArray(position.moveCards) ? {
            moveCards,
            schedule: moveCards[0]?.schedule ?? position.schedule,
            reps: moveCards.reduce((sum, card) => sum + (Number(card.reps) || 0), 0),
            lapses: moveCards.reduce((sum, card) => sum + (Number(card.lapses) || 0), 0)
          } : {}),
          updatedAt: deletedAt,
          ...(Array.isArray(position.moveCards) ? { moveCardsUpdatedAt: deletedAt } : {})
        };
        positions.put(updated);
        updatedPositions += 1;
      }
      for (const review of allReviews.result) {
        const positionId = String(review.positionId);
        const cardId = String(review.cardId ?? (positionId + '::' + (review.moveUci ?? '')));
        if (removedIds.has(review.positionId) || removedIds.has(positionId) || orphanCardIds.has(cardId)) {
          reviews.delete(review.id);
          tombstones.put({ id: 'sync_reviews:' + review.id, table: 'sync_reviews', recordId: String(review.id), deletedAt });
          removedReviews += 1;
        }
      }
    };
    allPositions.onsuccess = apply;
    allReviews.onsuccess = apply;
    allPositions.onerror = () => tx.abort();
    allReviews.onerror = () => tx.abort();
    tx.oncomplete = () => resolve({ positions: removedPositions, updatedPositions, reviews: removedReviews, matchedLines });
    tx.onerror = () => reject(tx.error ?? new Error('Falha ao excluir a linha.'));
    tx.onabort = () => reject(tx.error ?? new Error('Exclusão cancelada.'));
  });
}

/** Opening Explorer cache is isolated from cards, reviews, backups and cloud sync. */
export async function getLichessCacheEntry(key) {
  return transaction('lichessCache', 'readonly', store => store.get(key));
}
export async function putLichessCacheEntry(entry) {
  return transaction('lichessCache', 'readwrite', store => store.put(entry));
}
export async function deleteExpiredLichessCache(now = Date.now()) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('lichessCache', 'readwrite');
    const store = tx.objectStore('lichessCache');
    const request = store.openCursor();
    let removed = 0;
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (Number(cursor.value.expiresAt) <= now) { cursor.delete(); removed += 1; }
      cursor.continue();
    };
    request.onerror = () => tx.abort();
    tx.oncomplete = () => resolve(removed);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Falha ao limpar cache da Lichess.'));
  });
}
