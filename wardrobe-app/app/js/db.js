// Local storage for the wardrobe: /shared/store.js, nothing own.
//
// The app used to keep its records in its own IndexedDB ("wardrobe"). Phones and
// laptops already have data there, so opening the portal store runs a one-time
// migration: every record (photos included) is copied, the old database is left
// untouched as a backup, and a flag in localStorage makes it run exactly once.

import { createStore } from '/shared/store.js';

const LEGACY_DB = 'wardrobe';
const LEGACY_STORE = 'items';
const FLAG = 'wardrobe-moved-to-portal-store';

function readLegacy() {
  return new Promise(done => {
    let settled = false;
    const resolve = value => { if (!settled) { settled = true; done(value); } };
    if (typeof indexedDB === 'undefined') return resolve([]);
    let req;
    try {
      req = indexedDB.open(LEGACY_DB, 1);
    } catch (e) {
      return resolve([]);
    }
    // A missing database must not be created just to check it.
    req.onupgradeneeded = () => {
      try { req.transaction.abort(); } catch (e) {}
      resolve([]);
    };
    req.onerror = () => resolve([]);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LEGACY_STORE)) {
        db.close();
        return resolve([]);
      }
      const tx = db.transaction(LEGACY_STORE, 'readonly');
      const all = tx.objectStore(LEGACY_STORE).getAll();
      tx.oncomplete = () => {
        db.close();
        resolve(Array.isArray(all.result) ? all.result : []);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        resolve([]);
      };
    };
  });
}

async function migrate(store) {
  try {
    if (localStorage.getItem(FLAG) === 'done') return 0;
  } catch (e) {}

  const legacy = await readLegacy();
  const existing = await store.all();

  // Never overwrite a store that already holds something: a second device that
  // pulled from Drive first must not get the old local copy mixed in.
  if (!legacy.length || existing.length) {
    try { localStorage.setItem(FLAG, 'done'); } catch (e) {}
    return 0;
  }

  for (const record of legacy) {
    if (!record || !record.id) continue;
    await store.put(record);
  }
  try { localStorage.setItem(FLAG, 'done'); } catch (e) {}
  return legacy.length;
}

export async function openWardrobeDB() {
  const store = await createStore({ appId: 'wardrobe-app' }).init();
  const moved = await migrate(store);
  if (moved) console.info(`[wardrobe] перенесено записей в общее хранилище: ${moved}`);
  return store;
}
