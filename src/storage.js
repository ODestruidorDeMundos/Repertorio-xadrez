const DB_NAME = 'repertorio-xadrez-v3';
const DB_VERSION = 1;
const STORES = ['positions', 'reviews', 'settings'];

let dbPromise;

export function openDatabase() {
  if (!('indexedDB' in globalThis)) return Promise.reject(new Error('Este navegador não oferece IndexedDB.'));
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('positions')) {
        const store = db.createObjectStore('positions', { keyPath: 'id' });
        store.createIndex('due', 'due', { unique: false });
        store.createIndex('opening', 'opening', { unique: false });
      }
      if (!db.objectStoreNames.contains('reviews')) db.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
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
  return transaction('positions', 'readwrite', store => store.put(position));
}
export async function getAllPositions() {
  return transaction('positions', 'readonly', store => store.getAll());
}
export async function deletePosition(id) {
  return transaction('positions', 'readwrite', store => store.delete(id));
}
export async function addReview(review) {
  return transaction('reviews', 'readwrite', store => store.add(review));
}
export async function getAllReviews() {
  return transaction('reviews', 'readonly', store => store.getAll());
}
export async function setSetting(key, value) {
  return transaction('settings', 'readwrite', store => store.put({ key, value }));
}
export async function getSetting(key) {
  const record = await transaction('settings', 'readonly', store => store.get(key));
  return record?.value;
}
export async function exportData() {
  const [positions, reviews] = await Promise.all([getAllPositions(), getAllReviews()]);
  return { schema: 1, app: 'repertorio-xadrez', exportedAt: new Date().toISOString(), positions, reviews };
}
export async function importData(data) {
  if (data?.app !== 'repertorio-xadrez' || !Array.isArray(data.positions) || !Array.isArray(data.reviews)) {
    throw new Error('Backup inválido ou incompatível.');
  }
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['positions', 'reviews'], 'readwrite');
    const positions = tx.objectStore('positions');
    const reviews = tx.objectStore('reviews');
    positions.clear(); reviews.clear();
    data.positions.forEach(item => positions.put(item));
    data.reviews.forEach(item => { const copy = { ...item }; delete copy.id; reviews.add(copy); });
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  });
}
