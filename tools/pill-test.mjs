#!/usr/bin/env node
// Плашка «Синхронизация…»: доходит ли до неё сигнал Drive.
//
//   node --import ./tools/register-loader.mjs tools/pill-test.mjs
//
// Проверяет то, что ломалось: быстрый синк раньше не показывал плашку вообще
// (её отменял дебаунс), и снаружи это выглядело как «кнопка не работает».

import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

globalThis.localStorage = { m: new Map(), getItem(k) { return this.m.get(k) ?? null; }, setItem(k, v) { this.m.set(k, String(v)); }, removeItem(k) { this.m.delete(k); } };

const created = [];
globalThis.document = {
  body: {
    children: created,
    attrs: {},
    append(n) { n.isConnected = true; },
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
  },
  createElement() {
    const el = {
      hidden: true, isConnected: false, innerHTML: '', text: '',
      classList: { add() {}, remove() {} },
      setAttribute() {}, append() {}, remove() {},
      querySelector() { return { set textContent(v) { el.text = v; }, get textContent() { return el.text; } }; },
    };
    created.push(el);
    return el;
  },
  addEventListener() {}, visibilityState: 'visible',
};
globalThis.window = { addEventListener() {} };

const FOLDER = 'application/vnd.google-apps.folder';
globalThis.fetch = async url => {
  const q = decodeURIComponent(String(url));
  if (q.includes(`mimeType='${FOLDER}'`)) return { ok: true, status: 200, json: async () => ({ files: [{ id: 'app', name: 'wardrobe-app', mimeType: FOLDER }] }) };
  return { ok: true, status: 200, json: async () => ({ files: [] }), text: async () => '{}' };
};

const { createDrive } = await import(pathToFileURL(join(ROOT, 'shared', 'drive.js')).href);
const { createSyncNotice } = await import(pathToFileURL(join(ROOT, 'shared', 'ui.js')).href);

const fail = [];
const ok = (n, c, d = '') => { if (!c) fail.push(n + (d ? ' — ' + d : '')); };

const store = {
  all: async () => [], live: async () => [], merge: async () => ({ pulled: [] }),
  accountId: async () => 'acc', setAccountId: async () => {}, markSynced: async () => {},
  purgeTombstones: async () => 0, lastSync: async () => 0,
};

const notice = createSyncNotice({ label: 'Синхронизация…' });
const statuses = [];
const drive = createDrive({
  appId: 'wardrobe-app', getToken: () => 'tok', store, t: k => k, toast: () => {},
  onChange: s => { statuses.push(s); notice.set(!!s?.busy); },
});

// быстрый синк: самое важное — плашка должна успеть появиться
await drive.sync();
const el = created.find(n => n.className === 'p-sync');
ok('во время синка пришёл busy:true', statuses.some(s => s.busy === true), JSON.stringify(statuses));
ok('после синка пришёл busy:false', statuses.some(s => s.busy === false), JSON.stringify(statuses));
ok('плашка создана с классом .p-sync', !!el);
ok('плашка показана, хотя синк был мгновенным', el?.hidden === false);

// aria-busy ставится, пока плашка висит
notice.set(true);
ok('на время синка выставлен aria-busy', document.body.attrs['aria-busy'] === 'true', JSON.stringify(document.body.attrs));
notice.set(false);

// и через minVisible она убирается
await new Promise(r => setTimeout(r, 520));
ok('плашка скрывается после показа', el.hidden === true);
ok('страница больше не «занята»', document.body.attrs['aria-busy'] === undefined, JSON.stringify(document.body.attrs));

/* Статическая часть: приложение обязано связать плашку с Drive. Именно здесь
   была ошибка — гардероб создавал общий движок без onChange, и плашка не
   появлялась, хотя синхронизация шла. */
const wired = [
  ['wardrobe-app/app/js/drive.js', /onChange/],
  ['recipes-app/app/js/app.js', /onChange:\s*status\s*=>\s*syncNotice\.set/],
  ['tools/template/app/js/app.js', /onChange:\s*status\s*=>\s*syncNotice\.set/],
  ['wardrobe-app/app/js/app.js', /onChange:\s*status\s*=>\s*\{[^}]*syncNotice\.set/],
];
for (const [file, pattern] of wired) {
  const src = readFileSync(join(ROOT, file), 'utf8');
  const calls = src.match(/create(?:Portal)?Drive\(\{[^}]*\}/g) || [];
  ok(`${file}: createDrive получает onChange`, calls.length > 0 && calls.every(c => /onChange/.test(c)),
    calls.length ? calls.find(c => !/onChange/.test(c)) : 'вызов не найден');
  ok(`${file}: onChange связан с плашкой`, pattern.test(src));
}

if (fail.length) { console.log('✗ ' + fail.join('\n✗ ')); process.exit(1); }
console.log('· плашка «Синхронизация…»: ' + (6 + wired.length * 2) + ' проверок пройдено, 0 ошибок');
