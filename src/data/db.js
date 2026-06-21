/**
 * Tiny Promise-wrapped IndexedDB key-value store.
 *
 * Database: `mmp.v1`
 * Object store: `kv` (single store, no indexes)
 *
 * The wrapper is intentionally minimal — we only need get / set / del /
 * keys / clear for Persistence today. If multi-store needs arise in
 * Phase 2 (multi-project), version the schema by bumping the DB name
 * (`mmp.v2`) rather than IDB `version`, to keep migrations explicit.
 *
 * Why our own wrapper rather than `idb-keyval`:
 *  - This is < 90 lines and serves our exact surface.
 *  - Avoids a runtime dependency on an external package for code paths
 *    that run on every save/restore.
 *  - Lets us add MMP-specific error reporting if needed.
 */

const DB_NAME = 'mmp.v1';
const STORE   = 'kv';

let _dbPromise = null;

function openDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Re-open after a forced close (e.g. a parallel tab triggered an upgrade)
      db.onversionchange = () => { db.close(); _dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
  return _dbPromise;
}

function runTx(mode, fn) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onerror    = () => reject(tx.error);
    tx.onabort    = () => reject(tx.error ?? new Error('IDB transaction aborted'));
    Promise.resolve(fn(store)).then(r => { result = r; }, reject);
  }));
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

export const idb = {
  /** Read a value by key. Resolves to the stored value or `undefined`. */
  get(key) {
    return runTx('readonly', store => reqToPromise(store.get(key)));
  },

  /**
   * Write a value at key. Throws on QuotaExceededError — caller decides UX.
   * Values can be any structured-clonable type (Blob, ArrayBuffer, plain
   * objects, etc.) — IDB serialises natively, no base64 needed.
   */
  set(key, value) {
    return runTx('readwrite', store => reqToPromise(store.put(value, key)));
  },

  /** Delete a key (no-op if missing). */
  del(key) {
    return runTx('readwrite', store => reqToPromise(store.delete(key)));
  },

  /** Resolve with all keys in insertion order. */
  keys() {
    return runTx('readonly', store => reqToPromise(store.getAllKeys()));
  },

  /** Drop every key in the store. */
  clear() {
    return runTx('readwrite', store => reqToPromise(store.clear()));
  },
};
