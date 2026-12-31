// Google Drive sync for the wardrobe app.
//
// /shared/auth.js owns sign-in, /shared/drive.js owns the Drive protocol, and
// /shared/store.js owns the local records — this file only wires them together
// for the wardrobe and keeps the version map for outfits (one extra file in Drive).

import { createAuth } from '/shared/auth.js';
import { confirmDialog } from '/shared/ui.js';
import { createDrive as createPortalDrive } from '/shared/drive.js';


// Outfits keep their version map and tombstones in localStorage (they are a
// small list, not records), so this tiny helper is the only thing left here.
const ls = {
  get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} },
};

export function createDrive({ appId, t, toast, db, getStore, onChange, onSignedIn, dropUrl }) {
  const auth = createAuth({ onChange: () => onChange?.(), t });

  // The portal sync engine is created on first use: it needs the store instance,
  // and the store is only ready after IndexedDB opens.
  let portal = null;
  async function engine() {
    portal ??= createPortalDrive({ appId, getToken: auth.getToken, store: await getStore(), t, toast });
    return portal;
  }


  async function guardAccount(account) {
    const store = await getStore();
    const sub = account?.sub;
    if (!sub) return true;
    const stored = await store.accountId();
    if (!stored) { await store.setAccountId(sub); return true; }
    if (stored === sub) return true;

    const ok = await confirmDialog({
      title: t('accTitle'),
      message: t('accMismatch', { email: account?.email || sub }),
      confirmText: t('accUpload'),
      cancelText: t('cancel'),
    });
    if (ok) { await store.setAccountId(sub); return true; }
    return false;
  }

  async function signIn() {
    let res;
    try {
      res = await auth.signIn();
    } catch (e) {
      toast('Google: ' + e.message, 'error');
      return;
    }
    onChange?.();
    if (await guardAccount(res.account)) await onSignedIn?.();
  }

  function signOut() {
    auth.signOut();
    onChange?.();
  }

  async function pushItem(item) {
    if (!auth.getToken()) return null;
    const record = { ...item, updatedAt: item.updatedAt || Date.now() };
    // persist updatedAt locally so the next merge compares like with like
    await db.putLocal(record);
    const saved = await (await engine()).push(record);
    const imgName = saved?.imgName || record.imgName || null;
    // app.js updates its in-memory list from the returned imgName
    if (imgName && imgName !== item.imgName) await db.putLocal({ ...record, imgName });
    return imgName;
  }

  async function deleteItem(id) {
    if (!auth.getToken()) return;
    try { await (await engine()).remove(id); } catch (e) { toast('Drive: ' + e.message, 'error'); }
  }

  /* Outfits: a separate file with per-outfit versions and tombstones.
     app.js keeps them in localStorage and hands over the whole list, so this
     adapter derives what changed: a changed outfit gets a new updatedAt, an id
     that disappeared becomes a tombstone. Without that, deleting an outfit on
     one device resurrects it on the next pull. */

  const OUTFITS = 'wardrobe-outfits';
  const OUTFIT_STAMP = 'wardrobe-outfit-stamps';      // { id: { ts, sig } }
  const OUTFIT_IDS = 'wardrobe-outfit-ids';           // last pushed ids
  const OUTFIT_TOMB = 'wardrobe-outfit-tombstones';   // { id: ts }
  const TOMB_TTL = 90 * 24 * 60 * 60 * 1000;

  const readLS = (k, fb) => {
    try { return JSON.parse(ls.get(k) || '') ?? fb; } catch (e) { return fb; }
  };
  const sigOf = o => JSON.stringify([o.name ?? '', o.slots ?? null, o.seasons ?? null]);

  let outfitChain = Promise.resolve();

  function pushOutfits(list) {
    if (!auth.getToken()) return Promise.resolve();
    outfitChain = outfitChain
      .then(async () => {
        const stamps = readLS(OUTFIT_STAMP, {});
        const tombstones = readLS(OUTFIT_TOMB, {});
        const prevIds = readLS(OUTFIT_IDS, []);
        const nowIds = list.map(o => o.id);
        const now = Date.now();

        const items = list.map(o => {
          const sig = sigOf(o);
          const prev = stamps[o.id];
          const ts = prev && prev.sig === sig ? prev.ts : now;
          stamps[o.id] = { ts, sig };
          delete tombstones[o.id];          // it exists again
          return { ...o, updatedAt: ts };
        });

        for (const id of prevIds) {
          if (!nowIds.includes(id)) tombstones[id] = now;
        }
        for (const [id, ts] of Object.entries(tombstones)) {
          if (now - ts > TOMB_TTL) delete tombstones[id];
        }

        // persist first: a failed upload must not lose the local version stamp
        ls.set(OUTFIT_STAMP, JSON.stringify(stamps));
        ls.set(OUTFIT_IDS, JSON.stringify(nowIds));
        ls.set(OUTFIT_TOMB, JSON.stringify(tombstones));

        await (await engine()).writeJSON('outfits.json', {
          schemaVersion: 1,
          updatedAt: now,
          items,
          deleted: tombstones,
        });
      })
      .catch(e => toast('Drive: ' + e.message, 'error'));
    return outfitChain;
  }

  async function readOutfits() {
    if (!auth.getToken()) return null;
    const remote = await (await engine()).readJSON('outfits.json');
    if (!remote) return null;

    // backwards compatible with the old plain-array file
    const items = Array.isArray(remote) ? remote : remote.items || [];
    const deleted = Array.isArray(remote) ? {} : remote.deleted || {};

    const stamps = readLS(OUTFIT_STAMP, {});
    const tombstones = readLS(OUTFIT_TOMB, {});
    const local = readLS(OUTFITS, []);
    const localById = new Map(local.map(o => [o.id, o]));
    const out = new Map();

    for (const [id, o] of localById) {
      const stamp = stamps[id]?.ts || 0;
      if (deleted[id] && deleted[id] >= stamp) { tombstones[id] = deleted[id]; continue; }
      out.set(id, o);
    }

    for (const o of items) {
      if (!o || !o.id) continue;
      const remoteTs = o.updatedAt || 0;
      if (deleted[o.id] && deleted[o.id] >= remoteTs) { tombstones[o.id] = deleted[o.id]; continue; }
      const localTs = stamps[o.id]?.ts || 0;
      if (!out.has(o.id) || remoteTs > localTs) {
        out.set(o.id, { ...o, updatedAt: remoteTs });
        stamps[o.id] = { ts: remoteTs, sig: sigOf(o) };
      }
    }

    ls.set(OUTFIT_STAMP, JSON.stringify(stamps));
    ls.set(OUTFIT_TOMB, JSON.stringify(tombstones));
    return Array.from(out.values());
  }

  async function pull() {
    // Silent no-op here used to look like "synced" while nothing happened.
    if (!auth.getToken()) throw new Error('Google session expired');
    let res = await (await engine()).sync();
    if (res?.skipped) {
      // another sync was still running — wait for it and try once more
      await new Promise(r => setTimeout(r, 900));
      res = await (await engine()).sync();
    }
    if (res?.skipped) throw new Error('Sync is already running, try again');
    return res || { pulled: 0, pushed: 0, downloaded: 0 };
  }

  // No automatic sign-in on load: a Google window that opens and closes by itself
  // looked like a jump in the UI. The session is restored only when the user taps
  // the Google button, and the local data is available without any of it.

  return {
    signIn,
    signOut,
    signedIn: () => auth.state().signedIn,
    pushItem,
    deleteItem,
    pushOutfits,
    readOutfits,
    pull,
    lastSync: async () => (await getStore()).lastSync(),
  };
}
