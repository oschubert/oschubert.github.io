#!/usr/bin/env node
// Boots each app against a stub browser and reports whether it starts cleanly.
// Cheap safety net before packaging: catches a broken import, a missing module
// or a crash on first paint without a real browser.
//
//   node --import ./tools/register-loader.mjs tools/smoke.mjs
//   node --import ./tools/register-loader.mjs tools/smoke.mjs recipes-app

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const oneIndex = args.indexOf('--one');
const single = oneIndex >= 0 ? args[oneIndex + 1] : null;
const targets = args.filter(a => !a.startsWith('--') && a !== single);

// ------------------------------------------------------------------ заглушки
class ClassList {
  constructor() { this.set = new Set(); }
  add(...c) { c.forEach(x => this.set.add(x)); }
  remove(...c) { c.forEach(x => this.set.delete(x)); }
  toggle(c, on) {
    const has = this.set.has(c);
    if (on === undefined ? !has : on) this.set.add(c); else this.set.delete(c);
  }
  contains(c) { return this.set.has(c); }
}

class Node2 {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.dataset = {};
    this.attrs = {};
    this.classList = new ClassList();
    this.children = [];
    this.html = '';
    this.text = '';
    this.value = '';
    this.title = '';
    this.hidden = false;
    this.checked = false;
    this.disabled = false;
    this.files = [];
    this.style = { setProperty() {}, removeProperty() {} };
    this.listeners = {};
  }
  set innerHTML(v) {
    this.html = String(v);
    // разметка, созданная кодом, тоже даёт элементы с id — как в браузере
    if (globalThis.__registerHtml) globalThis.__registerHtml(this.html);
  }
  get innerHTML() { return this.html; }
  set textContent(v) { this.text = String(v); }
  get textContent() { return this.text; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener() {}
  querySelector() { return new Node2(); }
  querySelectorAll() { return []; }
  append(...c) { this.children.push(...c); }
  appendChild(c) { this.children.push(c); return c; }
  prepend(...c) { this.children.unshift(...c); }
  insertBefore(c) { this.children.unshift(c); return c; }
  replaceChildren(...c) { this.children = c; }
  get firstChild() { return this.children[0] || null; }
  get parentNode() { return null; }
  closest() { return new Node2(); }
  matches() { return false; }
  remove() {}
  focus() {}
  blur() {}
  click() { (this.listeners.click || []).forEach(f => f({ target: this })); }
  showModal() {}
  close() {}
  scrollIntoView() {}
  insertAdjacentHTML() {}
}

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
      get: id => ({ result: store.map.get(id) }),
      put: (value, key) => {
        const k = key !== undefined ? key : value[store.keyPath];
        store.map.set(k, JSON.parse(JSON.stringify(value)));
        return {};
      },
      delete: id => { store.map.delete(id); return {}; },
      clear: () => { store.map.clear(); return {}; },
    });
    queueMicrotask(() => tx.oncomplete && tx.oncomplete());
    return tx;
  }
}

function mountBrowser(appDir) {
  const page = readFileSync(join(appDir, 'index.html'), 'utf8');
  const ids = [...page.matchAll(/id="([^"]+)"/g)].map(m => m[1]);
  const nodes = new Map(ids.map(id => [id, new Node2('div', id)]));
  // стартовый текст из разметки: он тоже считается содержимым страницы
  for (const m of page.matchAll(/id="([^"]+)"[^>]*>([^<]*)/g)) {
    const node = nodes.get(m[1]);
    if (node && m[2].trim()) node.text = m[2].trim();
  }
  globalThis.__registerHtml = html => {
    for (const m of String(html).matchAll(/id="([^"]+)"/g)) {
      if (!nodes.has(m[1])) nodes.set(m[1], new Node2('div', m[1]));
    }
  };
  const databases = new Map();
  const mounted = [];

  const doc = {
    documentElement: new Node2('html'),
    head: new Node2('head'),
    body: new Node2('body'),
    getElementById: id => nodes.get(id) || null,
    querySelector: () => new Node2(),
    querySelectorAll: () => [],
    createElement: tag => {
      const el = new Node2(tag);
      if (tag === 'template') el.content = { firstChild: new Node2('span') };
      return el;
    },
    createDocumentFragment: () => new Node2('fragment'),
    addEventListener() {},
    dispatchEvent() {},
  };

  const memory = new Map();
  const win = {
    addEventListener() {},
    dispatchEvent() {},
    scrollTo() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };

  globalThis.document = doc;
  globalThis.window = win;
  globalThis.self = win;
  globalThis.matchMedia = win.matchMedia;
  globalThis.localStorage = {
    getItem: k => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
    removeItem: k => memory.delete(k),
  };
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, opts = {}) { this.type = type; this.detail = opts.detail; }
  };
  globalThis.URL.createObjectURL = () => 'blob:smoke';
  globalThis.URL.revokeObjectURL = () => {};
  try {
    Object.defineProperty(globalThis, 'navigator', {
      value: { language: 'ru', onLine: true, userAgent: 'smoke' },
      configurable: true,
    });
  } catch (e) { /* уже определено */ }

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

  // данные приложения лежат рядом, как на сайте
  globalThis.fetch = async url => {
    const raw = String(url).split('?')[0];
    const file = raw.startsWith('file:')
      ? fileURLToPath(raw)                       // new URL('../data/x.json', import.meta.url)
      : join(appDir, raw.replace(/^\.?\//, ''));
    if (!existsSync(file)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(file, 'utf8')) };
  };

  // общая шапка — обычный скрипт, исполняем как в браузере
  (0, eval)(readFileSync(join(ROOT, 'shared', 'shell.js'), 'utf8'));
  const realMount = win.PortalShell.mount;
  win.PortalShell.mount = opts => {
    mounted.push(opts || {});
    return realMount(opts);
  };

  return { nodes, mounted, body: doc.body };
}

// -------------------------------------------------------------------- один апп
const savedConsoleError = console.error;

async function boot(id) {
  const appDir = join(ROOT, id, 'app');
  if (!existsSync(join(appDir, 'js', 'app.js'))) return { id, ok: false, errors: [new Error('нет app/js/app.js')] };

  const errors = [];
  process.on('uncaughtException', e => errors.push(e));
  process.on('unhandledRejection', e => errors.push(e));
  // приложение не должно ругаться в консоль на старте
  const realError = savedConsoleError;
  console.error = (...a) => { errors.push(new Error('console.error: ' + a.join(' ').slice(0, 160))); };

  const env = mountBrowser(appDir);
  try {
    await import(pathToFileURL(join(appDir, 'js', 'app.js')).href);
    await new Promise(r => setTimeout(r, 700));
  } catch (e) {
    errors.push(e);
  } finally {
    console.error = realError;
  }

  if (!env.mounted.length) errors.push(new Error('PortalShell.mount не вызван'));
  else if (env.mounted[0].appId !== id) errors.push(new Error(`шапка смонтирована с appId ${env.mounted[0].appId}`));

  // шапка обязана быть первым элементом страницы: у приложений бывает своя панель
  // над <main>, и вставка «перед main» ставила шапку между ней и контентом
  const first = env.body.children[0];
  if (!first || !String(first.className || '').includes('p-shell')) {
    errors.push(new Error('шапка не первая на странице'));
  }

  // контракт шапки: ряд внутри полосы (ширина = колонка контента) и плитка «все приложения»
  const markup = String(first ? first.innerHTML || '' : '');
  if (!/p-shell__inner/.test(markup)) {
    errors.push(new Error('в шапке нет .p-shell__inner — её края разъедутся с контентом'));
  }
  if (!/p-shell__apps/.test(markup)) {
    errors.push(new Error('в шапке нет .p-shell__apps — ссылка на лаунчер без иконки'));
  }
  if (!/p-shell__lang/.test(markup) || !/data-lang="en"/.test(markup)) {
    errors.push(new Error('в шапке нет переключателя языка (langs в PortalShell.mount)'));
  }

  const rendered = [...env.nodes.values()].filter(n => n.html.length + n.text.length > 0).length;
  if (!rendered) errors.push(new Error('на странице ничего не отрисовано'));

  return { id, ok: errors.length === 0, errors, rendered };
}

// ------------------------------------------------------------------------- run
if (single) {
  const res = await boot(single);
  if (res.ok) {
    console.log(`ok   ${res.id}: шапка смонтирована, узлов с содержимым ${res.rendered}`);
    process.exit(0);
  }
  console.error(`FAIL ${res.id}: ${res.errors.map(e => e.message).join('; ')}`);
  process.exit(1);
}

const registry = JSON.parse(readFileSync(join(ROOT, 'apps.json'), 'utf8'));
const specs = (Array.isArray(registry) ? registry : registry.apps)
  .filter(s => s.status === 'live' && s.path && !/^https?:/.test(s.path));
const chosen = targets.length ? specs.filter(s => targets.includes(s.id)) : specs;

let failed = 0;
for (const spec of chosen) {
  const res = spawnSync(
    process.execPath,
    ['--import', join(ROOT, 'tools', 'register-loader.mjs'), fileURLToPath(import.meta.url), '--one', spec.id],
    { encoding: 'utf8' },
  );
  if (res.status === 0) {
    console.log((res.stdout || `ok   ${spec.id}`).trim());
  } else {
    failed++;
    const detail = ((res.stderr || '').trim().split('\n').pop() || '').slice(0, 200);
    console.log(`FAIL ${spec.id}${detail ? ' — ' + detail : ''}`);
  }
}
console.log(`\n${failed ? 'НЕ ПРОЙДЕНО' : 'ПРОЙДЕНО'}: ${chosen.length - failed} из ${chosen.length}`);
process.exit(failed ? 1 : 0);
