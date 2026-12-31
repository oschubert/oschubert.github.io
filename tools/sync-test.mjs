#!/usr/bin/env node
// Two-device sync test: a fake Google Drive, two independent local stores.
//
//   node tools/sync-test.mjs
//
// Checks what only a real second device would show:
//   1. a record added on the phone arrives on the laptop;
//   2. the newer edit wins, regardless of who synced last;
//   3. a deletion stays deleted and is not resurrected by a stale copy;
//   4. another Google account is refused instead of mixing data;
//   5. a broken request can be retried without duplicates.
//
// Exit code 1 on the first failed expectation.

import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/* ---------------------------------------------------------------- fake Drive */

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';

function createFakeDrive() {
  const files = new Map();              // id -> { id, name, mimeType, parents, content }
  let seq = 0;
  let failNext = null;                  // 'write' | 'read' — имитация обрыва
  let slowItemWrite = 0;                // задержка одной записи: сеть отвечает не по порядку
  let calls = 0;                        // все обращения к Drive: следим за фоновыми

  const add = (name, mimeType, parents, content = '') => {
    const id = `f${++seq}`;
    files.set(id, { id, name, mimeType, parents, content });
    return files.get(id);
  };

  const json = body => ({
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  });

  function list(q) {
    const nameMatch = q.match(/name='((?:[^'\\]|\\.)*)'/);
    const mimeMatch = q.match(/mimeType='([^']+)'/);
    const parentMatch = q.match(/'([^']+)' in parents/);
    return [...files.values()].filter(f => {
      if (nameMatch && f.name !== nameMatch[1].replace(/\\'/g, "'")) return false;
      if (mimeMatch && f.mimeType !== mimeMatch[1]) return false;
      if (parentMatch && !(f.parents || []).includes(parentMatch[1])) return false;
      return true;
    });
  }

  // multipart/related: метаданные и содержимое идут двумя частями
  async function multipart(body, boundary) {
    const text = typeof body === 'string' ? body : await body.text();
    const parts = text.split(`--${boundary}`)
      .map(p => p.replace(/^\r\n/, '').replace(/\r\n$/, ''))
      .filter(p => p && !p.startsWith('--'))
      .map(p => {
        const cut = p.indexOf('\r\n\r\n');
        return { head: cut < 0 ? p : p.slice(0, cut), body: cut < 0 ? '' : p.slice(cut + 4) };
      });
    const metaPart = parts.find(p => p.head.includes('application/json'));
    const dataPart = parts.find(p => p !== metaPart);
    return {
      meta: JSON.parse(metaPart ? metaPart.body : '{}'),
      content: dataPart ? dataPart.body : '',
    };
  }

  globalThis.fetch = async (url, opts = {}) => {
    calls += 1;
    const u = new URL(String(url));
    const method = (opts.method || 'GET').toUpperCase();
    const isWrite = method !== 'GET';

    // Ответ может прийти не в том порядке, в каком ушли запросы. Задерживаем
    // ровно одну запись файла записи, чтобы это воспроизвести.
    if (isWrite && slowItemWrite && String(opts.body || '').includes('"updatedAt"')) {
      const wait = slowItemWrite;
      slowItemWrite = 0;
      await new Promise(r => setTimeout(r, wait));
    }

    if (failNext === (isWrite ? 'write' : 'read')) {
      failNext = null;
      return { ok: false, status: 500, text: async () => 'injected failure', json: async () => ({}) };
    }

    // список файлов
    if (u.origin + u.pathname === API && method === 'GET') {
      return json({ files: list(u.searchParams.get('q') || '') });
    }
    // создание папки
    if (u.origin + u.pathname === API && method === 'POST') {
      const meta = JSON.parse(opts.body);
      return json({ id: add(meta.name, meta.mimeType, meta.parents || []).id });
    }
    // загрузка файла
    if (u.origin + u.pathname === UPLOAD && method === 'POST') {
      const boundary = /boundary=(.+)$/.exec(opts.headers['Content-Type'])[1];
      const { meta, content } = await multipart(opts.body, boundary);
      return json({ id: add(meta.name, 'application/json', meta.parents, content).id });
    }
    // обновление содержимого
    if (u.pathname.startsWith(new URL(UPLOAD).pathname + '/') && method === 'PATCH') {
      const id = u.pathname.split('/').pop();
      const file = files.get(id);
      if (file) file.content = typeof opts.body === 'string' ? opts.body : await opts.body.text();
      return json({});
    }
    // чтение / удаление по id
    if (u.pathname.startsWith(new URL(API).pathname + '/')) {
      const id = u.pathname.split('/').pop();
      const file = files.get(id);
      if (!file) return { ok: false, status: 404, text: async () => 'not found', json: async () => ({}) };
      if (method === 'DELETE') {
        files.delete(id);
        return json({});
      }
      return { ok: true, status: 200, json: async () => JSON.parse(file.content || '{}'), text: async () => file.content };
    }
    throw new Error('unexpected request ' + method + ' ' + u.pathname);
  };

  return {
    files,
    failOnce(kind = 'write') { failNext = kind; },
    calls: () => calls,
    slowNextItemWrite(ms) { slowItemWrite = ms; },
    dump: () => [...files.values()].map(f => ({ name: f.name, content: f.content })),
  };
}

/* ---------------------------------------------------------------- fake browser */

class FakeDatabase {
  constructor(name) {
    this.name = name;
    this.stores = new Map();
    this.objectStoreNames = { contains: n => this.stores.has(n) };
  }
  createObjectStore(name, opts = {}) {
    this.stores.set(name, { keyPath: opts.keyPath || null, map: new Map() });
    return {};
  }
  close() {}
  transaction(name) {
    const store = this.stores.get(name);
    const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
    if (!store) {
      queueMicrotask(() => tx.onerror && tx.onerror());
      return tx;
    }
    tx.objectStore = () => ({
      getAll: () => ({ result: [...store.map.values()] }),
      get: key => ({ result: store.map.get(key) }),
      put: (value, key) => {
        const k = key !== undefined ? key : value[store.keyPath];
        store.map.set(k, JSON.parse(JSON.stringify(value)));
        return {};
      },
      delete: key => { store.map.delete(key); return {}; },
      clear: () => { store.map.clear(); return {}; },
    });
    queueMicrotask(() => tx.oncomplete && tx.oncomplete());
    return tx;
  }
}

function mountBrowser() {
  const databases = new Map();
  globalThis.indexedDB = {
    open(name) {
      const req = { result: null };
      setTimeout(() => {
        let db = databases.get(name);
        const fresh = !db;
        if (fresh) {
          db = new FakeDatabase(name);
          databases.set(name, db);
        }
        req.result = db;
        if (fresh && req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      }, 0);
      return req;
    },
  };
  const memory = new Map();
  globalThis.localStorage = {
    getItem: k => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
    removeItem: k => memory.delete(k),
  };
  if (!globalThis.navigator) {
    Object.defineProperty(globalThis, 'navigator', { value: { language: 'en', onLine: true }, configurable: true });
  }
  if (!globalThis.Blob) throw new Error('нужен Node 18+ (Blob)');
}

/* ------------------------------------------------------------------- device */

const { createStore } = await import(pathToFileURL(join(ROOT, 'shared', 'store.js')).href);
const { createDrive, AccountMismatchError } = await import(pathToFileURL(join(ROOT, 'shared', 'drive.js')).href);

let deviceSeq = 0;

async function device(appId, accountSub) {
  deviceSeq += 1;
  const store = await createStore({ appId, dbName: `device-${deviceSeq}` }).init();
  if (accountSub) await store.setAccountId(accountSub);
  const drive = createDrive({ appId, getToken: () => 'token-' + accountSub, store, t: k => k, toast: () => {} });
  return { store, drive };
}

/* -------------------------------------------------------------------- tests */

const fail = [];
const pass = [];
const check = (name, ok, detail = '') => {
  if (ok) pass.push(name);
  else fail.push(name + (detail ? ' — ' + detail : ''));
};

const rec = (id, text, updatedAt) => ({ id, text, updatedAt });

// Метки времени считаем от «сейчас»: привязка к эпохе Unix ломала бы
// проверку срока хранения надгробий (она сравнивает updatedAt с Date.now()).
const T0 = Date.now() - 10 * 60 * 1000;
const at = ms => T0 + ms;

async function main() {
  mountBrowser();
  const cloud = createFakeDrive();
  const APP = 'sync-test';

  // 1. запись с телефона доезжает до ноутбука
  const phone = await device(APP, 'account-a');
  const laptop = await device(APP, 'account-a');
  await phone.store.put(rec('r1', 'свитер', at(0)));
  const firstPush = await phone.drive.sync();
  const firstPull = await laptop.drive.sync();
  // счётчики в сообщении «синхронизировано» должны говорить правду
  check('счётчик отправленного не ноль', firstPush.pushed >= 1, JSON.stringify(firstPush));
  check('счётчик полученного не ноль', firstPull.pulled >= 1, JSON.stringify(firstPull));
  const idleSync = await laptop.drive.sync();
  check('когда меняться нечему, оба счётчика нули',
    idleSync.pulled === 0 && idleSync.pushed === 0, JSON.stringify(idleSync));
  const onLaptop = await laptop.store.live();
  check('запись с телефона доезжает до ноутбука', onLaptop.some(x => x.id === 'r1' && x.text === 'свитер'),
    JSON.stringify(onLaptop));

  // 2. побеждает более поздняя правка, а не тот, кто синкнул последним
  await laptop.store.put(rec('r1', 'свитер синий', at(1000)));
  await phone.store.put(rec('r1', 'свитер серый', at(500)));
  await laptop.drive.sync();
  await phone.drive.sync();
  const merged = (await phone.store.live()).find(x => x.id === 'r1');
  check('побеждает более поздняя правка (updatedAt)', merged?.text === 'свитер синий', JSON.stringify(merged));

  // 3. удаление не воскресает со старой копией
  await laptop.store.put({ id: 'r1', deleted: true, updatedAt: at(2000) });
  await laptop.drive.sync();
  await phone.drive.sync();
  const afterDelete = await phone.store.live();
  check('удаление доезжает и запись исчезает', !afterDelete.some(x => x.id === 'r1'), JSON.stringify(afterDelete));
  await phone.drive.sync();               // телефон со старым состоянием синкает ещё раз
  await laptop.drive.sync();
  const stillGone = await laptop.store.live();
  check('удалённое не воскресает повторным синком', !stillGone.some(x => x.id === 'r1'), JSON.stringify(stillGone));

  // 4. чужой аккаунт не смешивается с локальными данными
  const stranger = await device(APP, 'account-b');
  let mismatch = null;
  try {
    await stranger.drive.sync();
  } catch (e) {
    mismatch = e;
  }
  check('чужой Google-аккаунт получает отказ', mismatch instanceof AccountMismatchError,
    mismatch ? mismatch.name : 'исключения не было');
  const strangerItems = await stranger.store.live();
  check('после отказа данные не подмешались', strangerItems.length === 0, JSON.stringify(strangerItems));

  // 5. обрыв запроса и повтор без дублей
  await phone.store.put(rec('r2', 'пальто', at(3000)));
  cloud.failOnce('write');
  let broke = false;
  try {
    await phone.drive.sync();
  } catch (e) {
    broke = !!e;
  }
  check('обрыв записи виден как ошибка, а не тихий успех', broke);
  await phone.drive.sync();               // повтор
  await laptop.drive.sync();
  const files = cloud.files;
  const r2Files = [...files.values()].filter(f => f.name === 'item-r2.json');
  check('после повтора файл записи ровно один', r2Files.length === 1, `файлов: ${r2Files.length}`);
  const r2 = (await laptop.store.live()).find(x => x.id === 'r2');
  check('запись после повтора доехала', r2?.text === 'пальто', JSON.stringify(r2));

  // 6. срок хранения надгробий: старое не копится ни в индексе, ни локально
  const OLD = Date.now() - 200 * 24 * 60 * 60 * 1000;      // 200 дней назад
  await phone.store.put({ id: 'r3', deleted: true, updatedAt: OLD });
  await phone.drive.sync();
  const idxFile = [...files.values()].find(f => f.name === 'index.json');
  const idx = JSON.parse(idxFile.content);
  check('надгробие старше срока не остаётся в index.json', !idx.deleted?.r3, JSON.stringify(idx.deleted));
  check('надгробие старше срока убрано и локально',
    !(await phone.store.all()).some(x => x.id === 'r3'));
  check('свежее надгробие остаётся в index.json', !!idx.deleted?.r1, JSON.stringify(idx.deleted));

  // 7. отметка на вещи (надевала / фаворит), отправленная сразу нажатием,
  //    доезжает до второй машины без полного синка
  await phone.store.put({ id: 'r4', text: 'джинсы', worn: false, fav: false, updatedAt: at(4000) });
  await phone.drive.sync();
  await laptop.drive.sync();
  const marked = { ...(await laptop.store.get?.('r4') ?? (await laptop.store.live()).find(x => x.id === 'r4')), worn: true, updatedAt: at(5000) };
  await laptop.store.put(marked);
  await laptop.drive.push(marked);            // ровно то, что делает приложение
  await phone.drive.sync();
  const onPhone = (await phone.store.live()).find(x => x.id === 'r4');
  check('отметка «надевала» доезжает до второй машины', onPhone?.worn === true, JSON.stringify(onPhone));

  // 8. два быстрых нажатия подряд: в индексе должен остаться последний updatedAt
  // два нажатия подряд, не дожидаясь ответа Drive — так это и выглядит в браузере
  cloud.slowNextItemWrite(120);      // старый запрос доедет последним, как в жизни
  const tap1 = laptop.drive.push({ id: 'r4', worn: true, fav: true, updatedAt: at(6000) });
  const tap2 = laptop.drive.push({ id: 'r4', worn: false, fav: true, updatedAt: at(7000) });
  await Promise.all([tap1, tap2]);
  await phone.drive.sync();
  const afterTaps = (await phone.store.live()).find(x => x.id === 'r4');
  check('последнее из быстрых нажатий побеждает', afterTaps?.worn === false && afterTaps?.fav === true,
    JSON.stringify(afterTaps));

  // 9. одиночная запись не стирает из индекса то, что добавила другая машина
  await phone.store.put({ id: 'r5', text: 'шарф', updatedAt: at(8000) });
  await phone.drive.sync();                   // телефон добавил r5
  await laptop.drive.push({ id: 'r6', text: 'кепка', updatedAt: at(9000) });   // ноутбук пишет одну вещь
  const idxNow = JSON.parse([...cloud.files.values()].find(f => f.name === 'index.json').content);
  check('одиночная запись не выкидывает чужие строки из index.json',
    !!idxNow.items?.r5 && !!idxNow.items?.r6, JSON.stringify(idxNow.items));

  // 10. образ — такая же запись: удаление на одной машине убирает его и на другой
  await phone.store.put({ id: 'outfit-o1', type: 'outfit', outfitId: 'o1', outfit: { id: 'o1', name: 'Осень' }, updatedAt: at(10000) });
  await phone.drive.sync();
  await laptop.drive.sync();
  check('образ доезжает до второй машины',
    (await laptop.store.live()).some(x => x.id === 'outfit-o1'));
  const tombTime = Math.max(Date.now(), at(11000));
  await laptop.store.put({ id: 'outfit-o1', deleted: true, updatedAt: tombTime });
  await laptop.drive.sync();
  await phone.drive.sync();
  check('удалённый образ не возвращается', !(await phone.store.live()).some(x => x.id === 'outfit-o1'));

  // 11. отметка на уже существующей вещи: часы записи обязаны двигаться,
  //     иначе вторая машина считает правку старой и не забирает её
  await phone.store.put({ id: 'r7', text: 'пижама', worn: false, updatedAt: at(12000) });
  await phone.drive.sync();
  await laptop.drive.sync();
  const before = (await phone.store.live()).find(x => x.id === 'r7');
  const edited = await phone.store.save({ ...before, worn: true });     // как кнопка «надевала»
  check('save() сдвигает updatedAt существующей записи',
    edited.updatedAt > before.updatedAt, `${before.updatedAt} → ${edited.updatedAt}`);
  await phone.drive.push(edited);
  await laptop.drive.sync();
  const afterMark = (await laptop.store.live()).find(x => x.id === 'r7');
  check('отметка на существующей вещи доезжает до второй машины',
    afterMark?.worn === true, JSON.stringify(afterMark));

  // 12. put() часы не двигает — это запись «как есть» для синка и импорта
  const same = await laptop.store.put({ ...before });
  check('put() не двигает часы записи', same.updatedAt === before.updatedAt,
    `${before.updatedAt} → ${same.updatedAt}`);

  // 13. никаких фоновых синхронизаций: без действия человека Drive не трогаем
  const idle = await device(APP, 'account-a');
  const beforeIdle = cloud.calls();
  await new Promise(r => setTimeout(r, 1700));
  check('drive сам не синхронизируется', cloud.calls() === beforeIdle,
    `новых запросов: ${cloud.calls() - beforeIdle}`);
  check('в API нет автоматических повторов', typeof idle.drive.syncSoon === 'undefined'
    && typeof idle.drive.pullSoon === 'undefined');

  // индекс не растёт дублями
  const indexFiles = [...files.values()].filter(f => f.name === 'index.json');
  check('index.json один на папку', indexFiles.length === 1, `файлов: ${indexFiles.length}`);

  // папки приложения не дублируются
  const appFolders = [...files.values()].filter(f => f.name === APP && f.mimeType === FOLDER);
  check('папка приложения в Drive одна', appFolders.length === 1, `папок: ${appFolders.length}`);
}

try {
  await main();
} catch (e) {
  fail.push('тест упал: ' + (e?.stack || e));
}

if (fail.length) {
  console.log('✗ не прошло:');
  for (const f of fail) console.log('   ' + f);
}
for (const p of pass) console.log('· ' + p);
console.log(`\n${fail.length ? 'НЕ ПРОЙДЕНО' : 'ПРОЙДЕНО'}: ${pass.length} проверок, ${fail.length} ошибок.`);
process.exit(fail.length ? 1 : 0);
