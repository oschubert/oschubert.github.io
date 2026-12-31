#!/usr/bin/env node
// Сессия Google без окна: что происходит после перезагрузки страницы.
//
//   node --import ./tools/register-loader.mjs tools/auth-test.mjs
//
// Проверяет правило портала: токен живёт в sessionStorage вкладки, Ctrl+F5 его
// не теряет, а «тихого» входа через Google (который открывает окно) больше нет.

import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const mem = () => ({
  m: new Map(),
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; },
  setItem(k, v) { this.m.set(k, String(v)); },
  removeItem(k) { this.m.delete(k); },
});
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();
globalThis.window = { addEventListener() {} };
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };

const { createAuth } = await import(pathToFileURL(join(ROOT, 'shared', 'auth.js')).href);

const fail = [];
const ok = (n, c, d = '') => { if (!c) fail.push(n + (d ? ' — ' + d : '')); };

const TOKEN = 'ya29.test';
const KEY = 'portal-session';

// 1. чистая вкладка — не вошли
let auth = createAuth({ onChange() {}, t: k => k });
ok('на чистой вкладке входа нет', auth.getToken() === null);

// 2. перезагрузка (Ctrl+F5) с живым токеном в sessionStorage — вход сохраняется
sessionStorage.setItem(KEY, JSON.stringify({ token: TOKEN, expiresAt: Date.now() + 30 * 60 * 1000 }));
auth = createAuth({ onChange() {}, t: k => k });
ok('после перезагрузки сессия на месте', auth.getToken() === TOKEN, String(auth.getToken()));

// 3. просроченный токен не подхватывается и вычищается
sessionStorage.setItem(KEY, JSON.stringify({ token: TOKEN, expiresAt: Date.now() - 1000 }));
auth = createAuth({ onChange() {}, t: k => k });
ok('просроченный токен не подхватывается', auth.getToken() === null);
ok('просроченная запись удалена', sessionStorage.getItem(KEY) === null);

// 4. выход убирает токен из вкладки
sessionStorage.setItem(KEY, JSON.stringify({ token: TOKEN, expiresAt: Date.now() + 60_000 }));
auth = createAuth({ onChange() {}, t: k => k });
auth.signOut();
ok('выход очищает сессию вкладки', sessionStorage.getItem(KEY) === null, String(sessionStorage.getItem(KEY)));

// 5. никакого «тихого» входа: метода, который открывал окно, больше нет
ok('тихого входа через Google нет', typeof auth.trySilentSignIn === 'undefined');

if (fail.length) { console.log('✗ ' + fail.join('\n✗ ')); process.exit(1); }
console.log('· сессия Google: 6 проверок пройдено, 0 ошибок');
