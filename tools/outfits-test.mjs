#!/usr/bin/env node
// Адаптер «своих списков» в гардеробе (образы) без браузера и без Drive.
//
//   node --import ./tools/register-loader.mjs tools/outfits-test.mjs
//
// Проверяет то, что ломается тихо: неизменённый список не перезаписывается,
// удалённый образ остаётся надгробием, старый список из localStorage
// импортируется один раз и не воскрешает удалённое.
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = pathToFileURL(join(ROOT, 'wardrobe-app', 'app', 'js', 'drive.js')).href;

const store = new Map();
globalThis.localStorage = {
  m: new Map(),
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; },
  setItem(k, v) { this.m.set(k, String(v)); },
  removeItem(k) { this.m.delete(k); },
};
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };
globalThis.window = { addEventListener() {} };

const { createDrive } = await import(APP);
const now = () => Date.now();
const fakeStore = {
  all: async () => [...store.values()],
  put: async r => { const rec = { ...r, updatedAt: r.updatedAt || now() }; store.set(rec.id, rec); return rec; },
  del: async id => { const t = { ...(store.get(id) || {}), id, deleted: true, updatedAt: now() }; store.set(id, t); return t; },
  accountId: async () => 'acc', setAccountId: async () => {}, lastSync: async () => 0, markSynced: async () => {},
};
let pushed = 0;
const db = {
  put: async r => { pushed += 1; return fakeStore.put(r); },
  del: async id => { pushed += 1; return fakeStore.del(id); },
  putLocal: fakeStore.put,
  all: fakeStore.all,
};
const drive = createDrive({
  appId: 'wardrobe-app', t: k => k, toast: () => {}, db,
  getStore: async () => fakeStore,
  onSignedIn: async () => {},
});

const fail = [];
const ok = (n, c, d = '') => { if (!c) fail.push(n + (d ? ' — ' + d : '')); };

const list = [
  { id: 'o1', name: 'Осень', slots: { top: ['a'], bottom: [] }, seasons: ['autumn'] },
  { id: 'o2', name: 'Зима', slots: { top: ['b'], bottom: [] }, seasons: ['winter'] },
];
await drive.saveOutfits(list);
ok('два образа записались', pushed === 2, 'push: ' + pushed);
let recs = [...store.values()].filter(r => r.type === 'outfit');
ok('образы лежат записями хранилища', recs.length === 2, JSON.stringify(recs.map(r => r.id)));
ok('у записи есть updatedAt', recs.every(r => r.updatedAt > 0));

// неизменный список не должен ничего перезаписывать
pushed = 0;
await drive.saveOutfits(list);
ok('без правок ничего не перезаписывается', pushed === 0, 'push: ' + pushed);

// правка одного образа — одна запись
pushed = 0;
const edited = [list[0], { ...list[1], name: 'Зима 2' }];
await drive.saveOutfits(edited);
ok('правка одного образа — одна запись', pushed === 1, 'push: ' + pushed);

// удаление — надгробие, не стирание
await drive.saveOutfits([edited[1]]);
const gone = store.get('outfit-o1');
ok('удалённый образ стал надгробием', gone?.deleted === true);
const back = await drive.loadOutfits();
ok('loadOutfits не отдаёт удалённое', back.length === 1 && back[0].name === 'Зима 2', JSON.stringify(back));

// форма образа сохранилась
ok('форма образа не потерялась', back[0].slots?.top?.[0] === 'b' && back[0].seasons?.[0] === 'winter', JSON.stringify(back[0]));

// старый список в localStorage подхватывается один раз
store.clear();
localStorage.setItem('wardrobe-outfits', JSON.stringify([{ id: 'old1', name: 'Старый', slots: { top: [] } }]));
const imported = await drive.loadOutfits();
ok('старые образы из localStorage импортируются', imported.length === 1 && imported[0].name === 'Старый', JSON.stringify(imported));
const again = await drive.loadOutfits();
ok('повторный импорт не дублирует', again.length === 1, JSON.stringify(again.map(o => o.id)));

// после удаления всех образов старый список не возвращает их
await drive.saveOutfits([]);
const afterWipe = await drive.loadOutfits();
ok('удалённые образы не возвращаются из старого списка', afterWipe.length === 0, JSON.stringify(afterWipe));

if (fail.length) { console.log('✗ ' + fail.join('\n✗ ')); process.exit(1); }
console.log('· адаптер образов: 9 проверок пройдено, 0 ошибок');
