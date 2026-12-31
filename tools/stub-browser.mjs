// Заглушка браузера для статических проверок приложений портала.
//
// Даёт минимальный document/window/IndexedDB, читает index.html приложения,
// поднимает узел на каждый id и исполняет shared/shell.js как в браузере.
// Используется smoke.mjs (старт без ошибок) и cycle-render-test.mjs (разметка).
//
// Ограничение: document.querySelector в заглушке отдаёт новый узел, поэтому
// приложению, которое ищет элементы через $('#id'), в тесте нужен патч — см.
// patchQuery(env) ниже.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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
  const docListeners = new Map();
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
    // события на document — как в браузере: приложения слушают portal:lang и portal:theme
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
    dispatchEvent(ev) {
      (docListeners.get(ev.type) || []).forEach(fn => fn(ev));
      return true;
    },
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

// Заглушка отдаёт новый узел на любой querySelector — направляем по id в те же
// узлы, чтобы проверять именно то, что приложение записало в разметку.
export function patchQuery(env) {
  globalThis.document.querySelector = sel => (String(sel).startsWith('#')
    ? (env.nodes.get(String(sel).slice(1)) || new Node2())
    : new Node2());
  globalThis.document.querySelectorAll = () => [];
}

export { mountBrowser, Node2 };
