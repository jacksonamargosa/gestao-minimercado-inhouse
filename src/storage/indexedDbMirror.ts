import type { LocalFinanceDB } from '../types/finance';

const IDB_NAME = 'InHouseMinimercadoDB';
const IDB_VERSION = 1;
const STORE_NAME = 'state_snapshots';
const PRIMARY_KEY = 'finance_db_v2';

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Non-blocking IndexedDB mirror for offline resilience & large local queues.
 * Never throws or blocks UI interactions.
 */
export async function saveDBToIndexedDB(db: LocalFinanceDB): Promise<void> {
  const idb = await openDatabase();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(
        {
          savedAt: new Date().toISOString(),
          payload: db,
        },
        PRIMARY_KEY
      );
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

/**
 * Loads the mirrored database snapshot from IndexedDB when localStorage is empty or evicted.
 */
export async function loadDBFromIndexedDB(): Promise<LocalFinanceDB | null> {
  const idb = await openDatabase();
  if (!idb) return null;
  return new Promise<LocalFinanceDB | null>((resolve) => {
    try {
      const tx = idb.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(PRIMARY_KEY);
      req.onsuccess = () => {
        const record = req.result as { payload?: LocalFinanceDB } | undefined;
        idb.close();
        resolve(record?.payload || null);
      };
      req.onerror = () => {
        idb.close();
        resolve(null);
      };
    } catch {
      idb.close();
      resolve(null);
    }
  });
}
