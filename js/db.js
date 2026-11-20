// Capa mínima sobre IndexedDB. Todo lo de Lector Suave vive aquí, en tu navegador.
//
// Almacenes:
//   books      { id, title, author, fileName, size, pageCount, pageSizes, cover, addedAt, lastReadAt, progress, hasText }
//   files      { bookId, blob }                      ← el PDF, aparte para que la biblioteca cargue rápido
//   texts      { bookId, pages: [...] }              ← texto extraído (Etapa 2)
//   positions  { bookId, mode, page, frac, sentence, updatedAt }
//   highlights { id, bookId, page, start, end, text, color, note, createdAt }  (Etapa 4)
//   settings   { key, value }

const DB_NAME = 'lector-suave';
const DB_VERSION = 1;
let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'bookId' });
      if (!db.objectStoreNames.contains('texts')) db.createObjectStore('texts', { keyPath: 'bookId' });
      if (!db.objectStoreNames.contains('positions')) db.createObjectStore('positions', { keyPath: 'bookId' });
      if (!db.objectStoreNames.contains('highlights')) {
        const h = db.createObjectStore('highlights', { keyPath: 'id' });
        h.createIndex('bookId', 'bookId');
        h.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close(); // otra pestaña actualizó la base
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => console.warn('IndexedDB bloqueada por otra pestaña abierta');
  });
  return dbPromise;
}

const asPromise = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const txDone = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('Transacción cancelada'));
});

export async function get(store, key) {
  const db = await openDB();
  return asPromise(db.transaction(store).objectStore(store).get(key));
}

export async function getAll(store) {
  const db = await openDB();
  return asPromise(db.transaction(store).objectStore(store).getAll());
}

export async function getAllKeys(store) {
  const db = await openDB();
  return asPromise(db.transaction(store).objectStore(store).getAllKeys());
}

export async function getAllByIndex(store, index, key) {
  const db = await openDB();
  return asPromise(db.transaction(store).objectStore(store).index(index).getAll(key));
}

export async function put(store, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  return txDone(tx);
}

/** Escribe varios registros en distintos almacenes en una sola transacción. */
export async function putMany(entries) {
  const db = await openDB();
  const stores = [...new Set(entries.map(([s]) => s))];
  const tx = db.transaction(stores, 'readwrite');
  for (const [store, value] of entries) tx.objectStore(store).put(value);
  return txDone(tx);
}

export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  return txDone(tx);
}

/** Borra un libro y todo lo asociado (archivo, texto, posición, subrayados). */
export async function deleteBook(bookId) {
  const db = await openDB();
  const tx = db.transaction(['books', 'files', 'texts', 'positions', 'highlights'], 'readwrite');
  tx.objectStore('books').delete(bookId);
  tx.objectStore('files').delete(bookId);
  tx.objectStore('texts').delete(bookId);
  tx.objectStore('positions').delete(bookId);
  const idx = tx.objectStore('highlights').index('bookId');
  idx.openKeyCursor(IDBKeyRange.only(bookId)).onsuccess = (e) => {
    const cur = e.target.result;
    if (cur) { tx.objectStore('highlights').delete(cur.primaryKey); cur.continue(); }
  };
  return txDone(tx);
}

// ---- Ajustes ----
export async function getSetting(key, fallback = undefined) {
  const row = await get('settings', key);
  return row === undefined ? fallback : row.value;
}
export function setSetting(key, value) {
  return put('settings', { key, value });
}

// ---- Almacenamiento persistente ----
/** Pide al navegador que no borre nuestros datos si se queda sin espacio. */
export async function requestPersistence() {
  if (!navigator.storage?.persist) return false;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return false; }
}

export async function storageInfo() {
  const info = { persisted: false, usage: 0, quota: 0 };
  try {
    if (navigator.storage?.persisted) info.persisted = await navigator.storage.persisted();
    if (navigator.storage?.estimate) Object.assign(info, await navigator.storage.estimate());
  } catch { /* sin datos */ }
  return info;
}
