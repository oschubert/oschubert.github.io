#!/usr/bin/env node
// Сессия Google: вход только по нажатию, токен только в памяти.
//
//   node --import ./tools/register-loader.mjs tools/auth-test.mjs
//
// Правило портала: каждый заход и каждая перезагрузка начинаются без входа —
// тогда показывается окно «сохраните свои данные», и ничего не синхронизируется
// само. Токен нельзя прятать в localStorage или sessionStorage: иначе окно
// пропадёт, а данные начнут уезжать без команды человека.

import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const mem = () => ({
  m: new Map(),
  writes: 0,
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; },
  setItem(k, v) { this.writes += 1; this.m.set(k, String(v)); },
  removeItem(k) { this.writes += 1; this.m.delete(k); },
});
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();
globalThis.window = { addEventListener() {} };
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };

const { createAuth } = await import(pathToFileURL(join(ROOT, 'shared', 'auth.js')).href);

const fail = [];
const ok = (n, c, d = '') => { if (!c) fail.push(n + (d ? ' — ' + d : '')); };

const TOKEN = 'ya29.test';

// 1. чистый браузер — входа нет
let auth = createAuth({ onChange() {}, t: k => k });
ok('на чистой странице входа нет', auth.getToken() === null);

// 2. токен не пишется ни в sessionStorage, ни в localStorage
globalThis.sessionStorage = mem();
globalThis.localStorage = mem();
auth = createAuth({ onChange() {}, t: k => k });
auth.getToken();
ok('токен не кладётся в хранилище браузера',
  globalThis.sessionStorage.writes === 0 && globalThis.localStorage.writes === 0,
  `записей: session ${globalThis.sessionStorage.writes}, local ${globalThis.localStorage.writes}`);

// 3. даже если в хранилище что-то лежит, приложение не «входит» само
globalThis.sessionStorage.setItem('portal-session', JSON.stringify({ token: TOKEN, expiresAt: Date.now() + 600000 }));
auth = createAuth({ onChange() {}, t: k => k });
ok('сессия не восстанавливается из хранилища', auth.getToken() === null, String(auth.getToken()));

// 4. перезагрузка страницы = новый экземпляр без токена
const first = createAuth({ onChange() {}, t: k => k });
const second = createAuth({ onChange() {}, t: k => k });
ok('после перезагрузки нужно войти заново', second.getToken() === null && first.getToken() === null);

// 5. «тихого» входа, который открывал окно Google, больше нет
ok('тихого входа через Google нет', typeof auth.trySilentSignIn === 'undefined');

if (fail.length) { console.log('✗ ' + fail.join('\n✗ ')); process.exit(1); }
console.log('· сессия Google: 5 проверок пройдено, 0 ошибок');
