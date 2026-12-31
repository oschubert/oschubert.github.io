// Google Drive sync for every portal app (scope: drive.file).
//
// Layout in the user's Drive — one visible folder for the whole portal:
//   Creative Universe/
//     <appId>/
//       index.json          { schemaVersion, updatedAt, accountSub, items: { id: updatedAt } }
//       item-<id>.json      one record per file, always with updatedAt
//       img-<id>-<ts>.<ext> images that belong to a record
//       <anything>.json     extra app files through readJSON/writeJSON
//
// Why index.json: one small read tells us which records changed, so a sync of
// 300 items costs a handful of requests instead of one per item.
//
//   import { createDrive } from '/shared/drive.js';
//   const drive = createDrive({ appId: 'wardrobe-app', getToken: auth.getToken, store, t, toast });
//   await drive.sync();

export const DEFAULT_ROOT = 'Creative Universe';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export class DriveError extends Error {
  constructor(code, message) { super(message || code); this.name = 'DriveError'; this.code = code; }
}
export class AuthExpiredError extends DriveError {
  constructor() { super('auth_expired', 'Google session expired'); this.name = 'AuthExpiredError'; }
}
export class AccountMismatchError extends DriveError {
  constructor(remoteAccount, localAccount) {
    super('account_mismatch', 'Drive folder belongs to a different Google account');
    this.remoteAccount = remoteAccount;
    this.localAccount = localAccount;
  }
}

// Надгробия живут ограниченное время: без срока index.json растёт годами, и
// папка приложения в Drive пухнет от записей, которых уже нет.
const TOMBSTONE_TTL = 90 * 24 * 60 * 60 * 1000;   // 90 дней

export function createDrive({
  appId, getToken, store, t = k => k, toast, rootName = DEFAULT_ROOT, onChange,
  onSynced, autoPull = true, pullInterval = 30_000,
  tombstoneTtl = TOMBSTONE_TTL,
} = {}) {
  if (!appId) throw new Error('createDrive: appId is required');
  let appFolderId = null;
  let fileMap = null;      // name -> { id }
  let indexData = null;    // last index.json read
  let syncing = false;     // a full sync is running (re-entry guard)
  let quietRun = false;    // текущий sync — фоновый: без плашки на весь экран
  let active = 0;          // запросов к Drive в полёте: push / remove / sync

  // Все записи идут строго по очереди. Без этого два быстрых нажатия (сердечко,
  // отметка «надевала») отправляли одну и ту же запись двумя параллельными
  // запросами, и в index.json мог остаться более старый updatedAt — на другой
  // машине правка «не доезжала». Одна очередь на весь портал.
  let chain = Promise.resolve();
  function serial(task) {
    const run = chain.then(task, task);   // прошлая ошибка не блокирует следующую
    chain = run.catch(() => {});
    return run;
  }

  /* busy — это полная синхронизация, и только она: приложения показывают на неё
     оверлей на весь экран. Отправка одной записи (сердечко, отметка «надевала»)
     идёт в очереди молча, иначе экран мигал бы на каждое нажатие. */
  const notify = (error = null) => {
    try { onChange?.({ busy: syncing && !quietRun, writing: active > 0, error }); } catch (e) { console.warn(e); }
  };

  /* Повтор после обрыва. Запись уже лежит локально и новее индекса, поэтому
     достаточно один раз прогнать sync(): он дошьёт то, что не уехало. */
  let dirty = false;
  let retryTimer = 0;
  function syncSoon(delay = 1500) {
    dirty = true;
    if (retryTimer || typeof setTimeout !== 'function') return;
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      if (!dirty || !getToken?.()) return;
      sync({ quiet: true }).then(() => { dirty = false; }).catch(() => {});
    }, delay);
  }

  /* Ноутбук не должен жить вчерашней картинкой: телефон уже отметил вещь, а
     вкладка на ноутбуке об этом не знает. При возврате на вкладку (или в сеть)
     тихо подтягиваем изменения — без тостов и не чаще раза в минуту. */
  let lastPull = 0;
  function pullSoon(delay = 600) {
    if (!autoPull || !getToken?.() || syncing) return;
    if (Date.now() - lastPull < pullInterval) return;
    setTimeout(() => {
      if (!getToken?.() || syncing) return;
      lastPull = Date.now();
      sync({ quiet: true }).catch(() => {});
    }, delay);
  }

  // Сессия восстанавливается из sessionStorage ещё до первого кадра: сразу
  // сверяемся с Drive, чтобы после Ctrl+F5 вкладка не показывала вчерашнее.
  if (typeof setTimeout === 'function' && getToken?.()) {
    setTimeout(() => pullSoon(0), 1200);
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    const retryNow = () => { if (dirty) syncSoon(400); };
    window.addEventListener('online', retryNow);
    // Вкладка может стоять открытой часами: раз в минуту тихо проверяем, не
    // изменилось ли что-то на другой машине. Это дешевле, чем объяснять,
    // почему отметка с телефона «не появилась».
    if (typeof setInterval === 'function') {
      const poll = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
        pullSoon(0);
      }, 60_000);
      poll?.unref?.();
    }
    window.addEventListener('focus', () => pullSoon());
    document.addEventListener?.('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      retryNow();
      pullSoon();
    });
  }

  async function req(url, opts = {}) {
    const token = getToken?.();
    if (!token) throw new AuthExpiredError();
    const headers = { Authorization: 'Bearer ' + token, ...(opts.headers || {}) };
    const res = await fetch(url, { ...opts, headers });
    if (res.status === 401) throw new AuthExpiredError();
    if (!res.ok) throw new DriveError('http_' + res.status, 'Drive ' + res.status + ': ' + (await res.text()).slice(0, 200));
    return res;
  }

  async function listAll(query) {
    const out = [];
    let pageToken = '';
    do {
      const url = `${API}?q=${encodeURIComponent(query)}`
        + `&fields=${encodeURIComponent('nextPageToken,files(id,name,modifiedTime,size)')}`
        + '&pageSize=1000'
        + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
      const data = await (await req(url)).json();
      out.push(...(data.files || []));
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    return out;
  }

  async function ensureFolder(name, parentId) {
    const parentClause = parentId ? ` and '${parentId}' in parents` : '';
    const found = await listAll(`name='${name.replace(/'/g, "\\'")}' and mimeType='${FOLDER_MIME}'${parentClause} and trashed=false`);
    if (found.length) return found[0].id;
    const body = { name, mimeType: FOLDER_MIME };
    if (parentId) body.parents = [parentId];
    const res = await req(`${API}?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return (await res.json()).id;
  }

  async function ensureAppFolder() {
    if (appFolderId) return appFolderId;
    const rootId = await ensureFolder(rootName, null);
    appFolderId = await ensureFolder(appId, rootId);
    return appFolderId;
  }

  async function refreshFileMap() {
    const parent = await ensureAppFolder();
    const files = await listAll(`'${parent}' in parents and trashed=false`);
    fileMap = new Map(files.map(f => [f.name, { id: f.id, size: Number(f.size || 0) }]));
    return fileMap;
  }

  async function findFile(name) {
    if (!fileMap) await refreshFileMap();
    return fileMap.get(name) || null;
  }

  async function createFile(name, mime, body) {
    const parent = await ensureAppFolder();
    const boundary = 'portal' + Date.now().toString(36) + Math.random().toString(36).slice(2);
    const payload = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify({ name, parents: [parent] }),
      `\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
      body,
      `\r\n--${boundary}--`,
    ]);
    const res = await req(`${UPLOAD}?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: payload,
    });
    const id = (await res.json()).id;
    fileMap?.set(name, { id });
    return id;
  }

  async function updateMedia(fileId, mime, body) {
    await req(`${UPLOAD}/${fileId}?uploadType=media`, {
      method: 'PATCH',
      headers: { 'Content-Type': mime },
      body,
    });
  }

  async function putFile(name, mime, body) {
    const existing = await findFile(name);
    if (existing) await updateMedia(existing.id, mime, body);
    else await createFile(name, mime, body);
  }

  async function deleteFileByName(name) {
    const existing = await findFile(name);
    if (!existing) return;
    await req(`${API}/${existing.id}`, { method: 'DELETE' });
    fileMap?.delete(name);
  }

  async function readJSON(name) {
    const existing = await findFile(name);
    if (!existing) return null;
    return await (await req(`${API}/${existing.id}?alt=media`)).json();
  }

  const writeJSON = (name, value) => putFile(name, 'application/json', JSON.stringify(value));

  const itemFile = id => `item-${id}.json`;

  async function readIndex() {
    if (indexData) return indexData;
    indexData = (await readJSON('index.json')) || null;
    return indexData;
  }

  /* Свежий индекс перед изменением. Кэш внутри сессии нужен, чтобы не читать
     index.json на каждый чих, но писать по кэшу нельзя: пока вкладка открыта,
     другое устройство могло добавить записи, и наш push затёр бы их строчки. */
  async function freshIndex() {
    indexData = null;
    return readIndex();
  }

  async function writeIndex(items, accountSub, deleted) {
    const payload = {
      schemaVersion: 1,
      updatedAt: Date.now(),
      accountSub: accountSub || indexData?.accountSub || null,
      items,
      // Tombstones live here, not as item-<id>.json files: the folder stays clean
      // while other devices still learn about deletions.
      deleted: deleted || indexData?.deleted || {},
    };
    indexData = payload;
    await writeJSON('index.json', payload);
    return payload;
  }

  async function uploadImage(item) {
    const mime = item.blob?.type || 'image/webp';
    const ext = (mime.split('/')[1] || 'webp').replace('jpeg', 'jpg');
    const name = `img-${item.id}-${Date.now()}.${ext}`;
    await createFile(name, mime, item.blob);
    // drop older images of the same record
    for (const key of Array.from(fileMap.keys())) {
      if (key !== name && key.startsWith(`img-${item.id}-`)) await deleteFileByName(key);
    }
    return name;
  }

  /* Обёртка для всех запросов к Drive: показывает «Синхронизация…» и, если
     запись не уехала, ставит повтор. Ошибку при этом не глотает — приложение
     всё равно должно её показать. */
  async function track(task) {
    active += 1;
    try {
      return await task();
    } catch (e) {
      syncSoon();
      throw e;
    } finally {
      active -= 1;
    }
  }

  function push(item) {
    if (!getToken()) return null;
    return serial(() => track(() => pushNow(item)));
  }

  async function pushNow(item) {
    await ensureAppFolder();
    if (!fileMap) await refreshFileMap();

    const record = { ...item };
    const blob = record.blob;
    delete record.blob;
    if (!record.updatedAt) record.updatedAt = Date.now();

    // Re-upload when the image is missing in *this* folder. This also covers the
    // case of an app that moved to a new folder (or a fresh device): the record
    // already has imgName, but the file itself still has to exist here.
    if (blob && (!record.imgName || !fileMap.has(record.imgName))) {
      record.imgName = await uploadImage({ id: record.id, blob });
    }

    await writeJSON(itemFile(record.id), record);

    const idx = (await freshIndex()) || { items: {}, accountSub: await store?.accountId?.() };
    idx.items = { ...(idx.items || {}), [record.id]: record.updatedAt };
    await writeIndex(idx.items, idx.accountSub, idx.deleted);

    if (record.imgName && record.imgName !== item.imgName && store) {
      await store.put({ ...item, imgName: record.imgName });
    }
    return record;
  }

  function remove(id, updatedAt = Date.now()) {
    if (!getToken()) return Promise.resolve();
    return serial(() => track(() => removeNow(id, updatedAt)));
  }

  async function removeNow(id, updatedAt) {
    await ensureAppFolder();
    await refreshFileMap();          // fresh map: the photo may be brand new
    const idx = (await freshIndex()) || { items: {}, deleted: {}, accountSub: await store?.accountId?.() };

    const items = { ...(idx.items || {}) };
    delete items[id];
    const deleted = { ...(idx.deleted || {}), [id]: updatedAt };

    // remove the record file (also covers legacy tombstone files) and its photos
    if (fileMap.has(itemFile(id))) await deleteFileByName(itemFile(id));
    for (const key of Array.from(fileMap.keys())) {
      if (key.startsWith(`img-${id}-`)) await deleteFileByName(key);
    }

    await writeIndex(items, idx.accountSub, deleted);
  }

  async function downloadRecord(id, remoteUpdatedAt) {
    const record = await readJSON(itemFile(id));
    if (!record) return null;
    // old-style tombstone file: the deletion itself is valid, but the file is
    // clutter — drop it, the index keeps the entry from now on
    if (record.deleted) {
      try { await deleteFileByName(itemFile(id)); } catch (e) {}
      return { id: record.id || id, deleted: true, updatedAt: record.updatedAt || remoteUpdatedAt || Date.now() };
    }
    if (record.imgName) {
      // A single missing image must not abort the whole sync: the record is
      // still valid, only its photo is gone. The UI shows a placeholder.
      try {
        const file = await findFile(record.imgName);
        if (file) {
          const blob = await (await req(`${API}/${file.id}?alt=media`)).blob();
          record.blob = blob;
        }
      } catch (e) {
        console.warn('[drive] image missing for', id, e?.message || e);
      }
    }
    record.updatedAt = record.updatedAt || remoteUpdatedAt || Date.now();
    return record;
  }

  async function sync({ quiet = false } = {}) {
    if (syncing) return { skipped: true };
    if (!getToken()) throw new AuthExpiredError();
    syncing = true;
    quietRun = quiet;
    active += 1;
    notify();
    try {
      await chain;          // не начинаем обход, пока не доехали последние правки
      await ensureAppFolder();
      await refreshFileMap();
      // Drop the cached index: without this a long-lived tab keeps seeing the
      // Drive state from the first sync of the session and never learns about
      // changes made elsewhere.
      indexData = null;

      const localAccount = await store?.accountId?.();
      const remote = await readIndex();
      if (remote?.accountSub && localAccount && remote.accountSub !== localAccount) {
        throw new AccountMismatchError(remote.accountSub, localAccount);
      }

      const remoteItems = remote?.items || {};
      const localItems = (await store.all());
      const localMap = new Map(localItems.map(x => [x.id, x]));

      const toDownload = Object.entries(remoteItems)
        .filter(([id, ts]) => {
          const mine = localMap.get(id);
          return !mine || (ts || 0) > (mine.updatedAt || 0);
        })
        .map(([id, ts]) => ({ id, ts }));

      const downloaded = [];
      for (const { id, ts } of toDownload) {
        const record = await downloadRecord(id, ts);
        if (record) downloaded.push(record);
      }
      // Deletions come from the index, not from files on disk
      for (const [id, ts] of Object.entries(remote?.deleted || {})) {
        const mine = localMap.get(id);
        if (!mine || (ts || 0) > (mine.updatedAt || 0)) downloaded.push({ id, deleted: true, updatedAt: ts });
      }

      const merged = await store.merge(downloaded);

      // Push every local record that is newer than what the index knows — this
      // includes tombstones, which the merge step alone used to skip when the
      // remote copy was older (the record was simply not downloaded).
      const remoteDeleted = remote?.deleted || {};
      let pushed = 0;
      for (const item of await store.all()) {
        const knownTs = item.deleted
          ? Math.max(remoteItems[item.id] || 0, remoteDeleted[item.id] || 0)
          : (remoteItems[item.id] || 0);
        if ((item.updatedAt || 0) <= knownTs) continue;
        if (item.deleted) await remove(item.id, item.updatedAt);
        else await push(item);
        pushed += 1;
      }

      // Надгробия старше срока хранения убираем и локально, и из индекса: сама
      // запись в Drive уже удалена в момент удаления, остаётся только строчка.
      const ttl = Number.isFinite(tombstoneTtl) && tombstoneTtl > 0 ? tombstoneTtl : TOMBSTONE_TTL;
      const cutoff = Date.now() - ttl;
      await store?.purgeTombstones?.(ttl);

      // Build the final index from the live copy (push/remove already updated
      // it), never from the snapshot taken at the start of this sync: otherwise
      // a line of an item deleted here would be written back into index.json.
      const cur = (await readIndex()) || {};
      const finalIndex = { ...(cur.items || {}) };
      const finalDeleted = { ...(cur.deleted || {}) };
      for (const item of await store.all()) {
        const ts = item.updatedAt || 0;
        if (item.deleted) {
          finalDeleted[item.id] = Math.max(finalDeleted[item.id] || 0, ts);
          if ((finalIndex[item.id] || 0) <= finalDeleted[item.id]) delete finalIndex[item.id];
          continue;
        }
        if (finalDeleted[item.id] && finalDeleted[item.id] >= ts) { delete finalIndex[item.id]; continue; }
        finalIndex[item.id] = Math.max(finalIndex[item.id] || 0, ts);
      }
      for (const [id, ts] of Object.entries(finalDeleted)) {
        if (!(ts > cutoff)) delete finalDeleted[id];
      }
      await writeIndex(finalIndex, localAccount || remote?.accountSub, finalDeleted);
      await store?.markSynced?.();
      dirty = false;
      const result = { pulled: merged.pulled.length, pushed, downloaded: downloaded.length };
      if (result.pulled || result.pushed) {
        try { onSynced?.(result); } catch (e) { console.warn(e); }
      }
      return result;
    } finally {
      syncing = false;
      quietRun = false;
      active -= 1;
      notify();
    }
  }

  return {
    sync,
    push,
    remove,
    readJSON,
    writeJSON,
    async status() {
      return {
        busy: syncing,
        writing: active > 0,
        hasToken: !!getToken?.(),
        folderId: appFolderId,
        files: fileMap ? fileMap.size : null,
        lastSync: (await store?.lastSync?.()) || 0,
      };
    },
    reset() { appFolderId = null; fileMap = null; indexData = null; },
  };
}
