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

  /* Тихий возврат в Google на старте: браузер помнит согласие, окно не
     открывается. Без него вкладка на ноутбуке остаётся без токена и просто не
     узнаёт, что телефон уже что-то изменил. */
  async function resume() {
    if (auth.getToken()) return true;
    const ok = await auth.trySilentSignIn().catch(() => false);
    if (ok) onChange?.({ busy: false });
    return ok;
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

  /* Образы (наборы вещей). Раньше они жили в localStorage, а в Drive — в
     отдельном outfits.json, причём карта версий тоже была в localStorage. Это
     единственное место в приложении, которое не проходило общий путь: новая
     машина образов не получала, а очистка данных браузера тихо затирала их.
     Теперь образ — обычная запись /shared/store.js (type: 'outfit'): свой
     updatedAt, надгробие при удалении и тот же merge, что у вещей. */

  const readLS = (k, fb) => {
    try { return JSON.parse(ls.get(k) || '') ?? fb; } catch (e) { return fb; }
  };

  const OUTFIT_TYPE = 'outfit';
  const OUTFIT_PREFIX = 'outfit-';
  const LEGACY_LS = 'wardrobe-outfits';       // старый список в localStorage
  const LEGACY_FILE = 'outfits.json';         // старый файл в Drive

  const sigOf = o => JSON.stringify([o.name ?? '', o.slots ?? null, o.seasons ?? null, !!o.worn]);
  const toRecord = (o, i, base) => ({
    ...(base || {}),
    id: OUTFIT_PREFIX + o.id,
    type: OUTFIT_TYPE,
    outfitId: o.id,
    order: o.order ?? i,
    createdAt: o.createdAt ?? Date.now(),
    outfit: o,
  });
  const fromRecord = r => ({
    ...r.outfit,
    id: r.outfitId || String(r.id).slice(OUTFIT_PREFIX.length),
  });

  let outfitChain = Promise.resolve();

  /* Сохраняем разницу, а не весь список: неизменённый образ не должен получать
     новый updatedAt, иначе каждая перерисовка гнала бы его в Drive заново. */
  function saveOutfits(list) {
    outfitChain = outfitChain
      .then(async () => {
        const store = await getStore();
        const live = (await store.all()).filter(r => r.type === OUTFIT_TYPE && !r.deleted);
        const byId = new Map(live.map(r => [r.id, r]));
        const keep = new Set();
        for (let i = 0; i < list.length; i++) {
          const rec = toRecord(list[i], i, byId.get(OUTFIT_PREFIX + list[i].id));
          keep.add(rec.id);
          const old = byId.get(rec.id);
          if (old && sigOf(old.outfit) === sigOf(rec.outfit) && old.order === rec.order) continue;
          // db.put сам ставит updatedAt и отправляет запись в Drive
          await db.put({ ...rec, updatedAt: undefined });
        }
        for (const r of live) if (!keep.has(r.id)) await db.del(r.id);
      })
      .catch(e => {
        console.warn('[outfits]', e);
        toast('Drive: ' + (e?.message || e), 'error');
      });
    return outfitChain;
  }

  async function loadOutfits() {
    const store = await getStore();
    const all = await store.all();
    let live = all.filter(r => r.type === OUTFIT_TYPE && !r.deleted);
    // Импорт — только если приложение вообще никогда не видело образов: если
    // все образы удалены, на их месте надгробия, и старый файл не должен
    // возвращать их обратно.
    if (!live.length && !all.some(r => r.type === OUTFIT_TYPE)) live = await importLegacyOutfits(store);
    return live
      .slice()
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || 0) - (b.createdAt || 0))
      .map(fromRecord);
  }

  /* Разовый импорт: сначала из localStorage, если там пусто — из старого файла
     в Drive. Иначе образы, созданные до перехода, пропали бы с экрана. */
  async function importLegacyOutfits(store) {
    let legacy = readLS(LEGACY_LS, []);
    if (!Array.isArray(legacy) || !legacy.length) {
      legacy = [];
      if (auth.getToken()) {
        try {
          const remote = await (await engine()).readJSON(LEGACY_FILE);
          legacy = (Array.isArray(remote) ? remote : remote?.items) || [];
        } catch (e) { legacy = []; }
      }
    }
    if (!Array.isArray(legacy) || !legacy.length) return [];
    for (let i = 0; i < legacy.length; i++) {
      const o = legacy[i];
      if (!o || !o.id) continue;
      await db.put(toRecord({ ...o, createdAt: o.createdAt ?? Date.now() + i }, i));
    }
    await store.markSynced?.();
    return (await store.all()).filter(r => r.type === OUTFIT_TYPE && !r.deleted);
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
    resume,
    signedIn: () => auth.state().signedIn,
    pushItem,
    deleteItem,
    saveOutfits,
    loadOutfits,
    pull,
    lastSync: async () => (await getStore()).lastSync(),
  };
}
