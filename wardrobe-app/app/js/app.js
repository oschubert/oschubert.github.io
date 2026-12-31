// WardrobeApp - a local-first wardrobe and outfit planner.
// Plain ES modules, no build step. Storage: IndexedDB, optional Google Drive sync.
// Layout: inline icons -> local store -> filters -> cards -> outfit editor ->
// item picker -> saved outfits -> item dialog -> Drive wiring -> handlers -> boot.

// Identity of the app: the folder name, the Drive folder and the launcher tile.
const APP = { id: 'wardrobe-app', title: 'Wardrobe', accent: '#111111' };

import { T, getLang, setLang as setLangData, applyStaticTexts } from './i18n.js?v=86';
import { CATEGORIES, COLORS, LEAVES, SEASONS, SEASON_SVG, SLOTS, groupOf, leafOf, slotOf } from './data.js?v=86';
import { dominantColor, removeBg, suggestCategory } from './photo.js?v=86';
import { createDrive } from './drive.js?v=86';
import { toast as portalToast, confirmDialog, welcomeDialog, createSyncNotice } from '/shared/ui.js';
import { openWardrobeDB } from './db.js?v=86';
import { syncSummary } from '/shared/errors.js';

const iconNode = svg => {
  const t = document.createElement('template');
  t.innerHTML = svg.trim();
  return t.content.firstChild;
};

const cname = c => c.name[getLang()] ?? c.name.ru;
const seasonLabel = id => SEASONS.find(s => s.id === id)?.name[getLang()] ?? id;
const colorName = id => COLORS.find(c => c.id === id)?.name[getLang()] ?? '';
const colorHex = id => COLORS.find(c => c.id === id)?.hex ?? 'transparent';
const leafPath = id => {
  const top = groupOf(id);
  const leaf = leafOf(id);
  if (!top || !leaf) return '';
  return top.id === id ? cname(top) : `${cname(top)} / ${cname(leaf)}`;
};

let outfit = { outer:[], top:[], bottom:[], socks:[], shoes:[], acc:[] };
let outfitOn = true;
let showSaved = false;
let editingId = null;   // id of the saved outfit being edited (null = new)
let editorPop = false;  // editor shown as a modal popup over the saved list
let pickGroup = 'all';  // active section filter in the item picker
let pickQ = '';
let outfitSeasons = [];      // season tags of the outfit being edited
let outfitSelect = false;    // multi-select mode in "My outfits"
const selOutfits = new Set();
// Образы — обычные записи общего хранилища (см. js/drive.js): тот же синк,
// те же надгробия и updatedAt, что у вещей. В памяти остаётся простой массив.
let savedOutfits = [];
function saveOutfits() { drive.saveOutfits(savedOutfits); }

// Черновик образа — то, что собирается или надето прямо сейчас. Живёт локально
// (это рабочая полка, а не сохранённый образ), но переживает перезагрузку:
// раньше отметки «в образе» исчезали при каждом обновлении страницы.
const DRAFT_KEY = 'wardrobe-draft';
function saveDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ outfit, seasons: outfitSeasons, at: Date.now() }));
  } catch {}
}
function readDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!d || typeof d !== 'object' || !d.outfit) return null;
    return d;
  } catch { return null; }
}
/* ---------- inline icons ---------- */

const X_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const inOutfit = id => SLOTS.some(s => outfit[s].includes(id));
const PLUS_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5V19M5 12H19"/></svg>';
const CHECKBOX_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/></svg>';
const CHECKBOX_ON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M8 12.4l2.8 2.8L16.4 9"/></svg>';
const TRASH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>';
const HANGER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3 L3 6 L5 10 L7 9 V20 H17 V9 L19 10 L21 6 L16 3 C15.5 4.5 14 5.5 12 5.5 C10 5.5 8.5 4.5 8 3 Z"/></svg>';
const WORN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const PENCIL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

/* ---------- local store ---------- */

// Everything lives in /shared/store.js (see js/db.js for the one-time migration
// away from the wardrobe's own database). The methods below keep their old
// names because the rest of the app was written against them.
const DB = (() => {
  let opening = null;
  const ready = () => opening ??= openWardrobeDB();
  return {
    ready,
    store: () => opening,
    all: async () => (await ready()).all(),
    putLocal: async item => (await ready()).put(item),
    // save(), не put(): правка существующей вещи обязана сдвинуть updatedAt,
    // иначе вторая машина считает её старой и не забирает
    put: async item => {
      const saved = await (await ready()).save(item);
      pushToDrive(saved);
      return saved;
    },
    delLocal: async id => (await ready()).del(id),
    // Deletion is a tombstone, never a wiped row: a device that only sees the
    // absence would treat the Drive copy as new and bring the item back.
    del: async id => {
      const store = await ready();
      const old = await store.get(id);
      const tomb = await store.del(id);
      // Clock skew: the tombstone has to be newer than the record it replaces.
      if (old && (tomb.updatedAt || 0) <= (old.updatedAt || 0)) {
        await store.put({ id, deleted: true, updatedAt: (old.updatedAt || 0) + 1 });
      }
      drive.deleteItem(id);
    },
  };
})();

/* ---------- shortcuts, state helpers, toast ---------- */

const $ = id => document.getElementById(id);
const filters = { q: '', cat: null, subs: [], colors: [], tags: [], fav: false, worn: 'all' };
let items = [];
let current = null;
const urls = new Map();

const urlFor = it => {
  // After a Drive pull an item can carry imgName but no blob (photo deleted in
  // Drive, download failed, quota). Creating an object URL from undefined throws
  // and used to abort the whole render, so missing photos are simply "no photo".
  if (it.blob instanceof Blob) {
    if (!urls.has(it.id)) urls.set(it.id, URL.createObjectURL(it.blob));
    return urls.get(it.id);
  }
  return urls.get(it.id) || '';
};
const setPhoto = (img, it) => {
  const u = urlFor(it);
  if (u) { img.src = u; img.classList.remove('no-photo'); }
  else { img.removeAttribute('src'); img.classList.add('no-photo'); }
};
const dropUrl = id => { if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } };
const itemById = id => items.find(x => x.id === id);

// Одна плашка «Синхронизация…» на весь портал: текст берём из словаря,
// поэтому подпись обновляем при каждом показе — язык мог смениться.
let syncBox = null;
const notice = () => (syncBox ??= createSyncNotice({}));
const syncNotice = {
  set(busy) {
    const n = notice();
    n.label(T('syncing'));
    n.set(busy);
  },
};

const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
// One toast for the whole portal: appearance, role and timing live in /shared/ui.js.
function toast(msg, type = 'ok') {
  portalToast(msg, { type });
}

// Язык живёт в общей шапке: она рисует EN/DE/RU, приложение только отвечает
// на portal:lang и подсвечивает выбранное.
function applyLangChrome() {
  document.title = T('appName');
  window.PortalShell?.setLang?.(getLang());
}

function setLang(next) {
  setLangData(next);
  paintShellLabels();
  applyStaticTexts();
  applyLangChrome();
  buildCategoryIndex();
  buildFilters();
  renderOutfit();
  render();
}

/* ---------- язык ---------- */

// Светлая и тёмная тема — не забота приложения: их ведёт /shared/shell.js
// через [data-theme] и хранит выбор сам.
function syncThemeColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  meta.content = dark ? '#0e0d16' : '#f4f4f2';
}

function tab(label, active, onClick, cls = 'tab') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `${cls} ${active ? 'active' : ''}`.trim();
  b.textContent = label;
  b.setAttribute('aria-pressed', String(active));
  b.onclick = onClick;
  return b;
}

/* ---------- filters and tabs ---------- */

function buildTabs() {
  const tabs = $('tabs');
  tabs.innerHTML = '';
  tabs.append(tab(T('all'), !filters.cat && !filters.fav, () => setFilter({ cat: null, subs: [], fav: false })));
  const current = groupOf(filters.cat);
  for (const top of CATEGORIES) {
    tabs.append(tab(cname(top), current?.id === top.id, () => setFilter({ cat: top.id, subs: [], fav: false })));
  }

  const sub = $('subtabs');
  sub.innerHTML = '';
  if (current?.children) {
    sub.hidden = false;
    sub.append(tab(T('all'), !filters.subs.length, () => setFilter({ subs: [] }), 'chip'));
    for (const c of current.children) {
      const on = filters.subs.includes(c.id);
      sub.append(tab(cname(c), on, () => setFilter({ subs: on ? filters.subs.filter(x => x !== c.id) : [...filters.subs, c.id] }), 'chip'));
    }
  } else {
    sub.hidden = true;
  }
}

const matchCat = (it, cat) => !cat || it.catId === cat || groupOf(it.catId)?.id === cat;
const scopeItems = () => items.filter(it => matchCat(it, filters.cat));

function buildFilterBar() {
  const scope = showSaved ? items : scopeItems();

  const colorsBox = $('fColors');
  colorsBox.innerHTML = '';
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.background = c.hex;
    b.title = c.name[getLang()];
    b.setAttribute('aria-label', c.name[getLang()]);
    b.setAttribute('aria-pressed', String(filters.colors.includes(c.id)));
    b.onclick = () => setFilter({ colors: filters.colors.includes(c.id) ? filters.colors.filter(x => x !== c.id) : [...filters.colors, c.id] });
    colorsBox.append(b);
  }
  // chips for items that were saved without a colour
  const noColor = document.createElement('button');
  noColor.type = 'button';
  noColor.className = 'swatch swatch-none';
  noColor.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M6 18L18 6"/></svg>';
  noColor.title = T('noColor');
  noColor.setAttribute('aria-label', T('noColor'));
  noColor.setAttribute('aria-pressed', String(filters.colors.includes('none')));
  noColor.onclick = () => setFilter({
    colors: filters.colors.includes('none')
      ? filters.colors.filter(x => x !== 'none')
      : [...filters.colors, 'none'],
  });
  colorsBox.append(noColor);

  const tagsBox = $('fTags');
  tagsBox.innerHTML = '';
  const tagSet = new Set(SEASONS.map(s => s.id));
  if (showSaved) for (const o of savedOutfits) for (const t of (o.tags || [])) tagSet.add(t);
  else for (const it of scope) for (const t of it.tags) tagSet.add(t);
  for (const t of tagSet) {
    const active = filters.tags.includes(t);
    const label = SEASONS.some(s => s.id === t) ? seasonLabel(t) : t;
    const chip = tab(label, active, () => {
      const tags = active ? filters.tags.filter(x => x !== t) : [...filters.tags, t];
      setFilter({ tags });
    }, 'chip');
    if (SEASON_SVG[t]) chip.prepend(iconNode(SEASON_SVG[t]));
    tagsBox.append(chip);
  }

  const wornBox = $('fWorn');
  wornBox.innerHTML = '';
  for (const m of ['all', 'worn', 'unworn']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = m === 'all' ? T('all') : T(m === 'worn' ? 'wornOnly' : 'unwornOnly');
    b.setAttribute('aria-pressed', String(filters.worn === m));
    b.onclick = () => setFilter({ worn: m });
    wornBox.append(b);
  }

  const hasFilters = filters.colors.length > 0 || filters.tags.length > 0 || filters.worn !== 'all';
  $('btnClearFilters').hidden = !hasFilters;
}

function setFilter(patch) {
  Object.assign(filters, patch);
  if ('cat' in patch || 'fav' in patch) {
    showSaved = false;
    outfitOn = true;
  }
  syncOutfitPanel();
  buildFilters();
  render();
}

function buildFilters() {
  buildTabs();
  buildFilterBar();
}

/* ---------- filter predicates ---------- */

// 'none' is a real filter value: items saved without a colour
const colorPasses = color => !filters.colors.length
  || filters.colors.includes(color)
  || (filters.colors.includes('none') && !color);

function passes(it, { cat = true, fav = true } = {}) {
  const q = filters.q.trim().toLowerCase();
  return (!cat || matchCat(it, filters.cat))
    && (!cat || !filters.subs.length || filters.subs.includes(it.catId))
    && colorPasses(it.color)
    && (!filters.tags.length || filters.tags.some(t => it.tags.includes(t)))
    && (!fav || !filters.fav || it.fav)
    && (filters.worn === 'all' || (filters.worn === 'worn') === !!it.worn)
    && (!q || [it.name, leafPath(it.catId), colorName(it.color), ...it.tags].join(' ').toLowerCase().includes(q));
}

function outfitMatches(o) {
  const q = filters.q.trim().toLowerCase();
  const nameOk = !q || (o.name || '').toLowerCase().includes(q);
  const colorOk = !filters.colors.length || SLOTS.some(s => (o.slots[s] || []).some(id => colorPasses(itemById(id)?.color)));
  const tagOk = !filters.tags.length || filters.tags.some(t => (o.tags || []).includes(t));
  const wornOk = filters.worn === 'all' || (filters.worn === 'worn') === !!o.worn;
  return nameOk && colorOk && tagOk && wornOk;
}

function visible() {
  return items.filter(it => passes(it)).sort((a, b) => b.createdAt - a.createdAt);
}

async function toggleWorn(it) {
  it.worn = !it.worn;
  await DB.put(it);
  render();
  toast(T(it.worn ? 'wornAdded' : 'wornRemoved'));
}

async function toggleFav(it) {
  it.fav = !it.fav;
  await DB.put(it);
  render();
  toast(T(it.fav ? 'favAdded' : 'favRemoved'));
}

/* ---------- rendering: toolbar, grid, cards ---------- */

function syncToolbar() {
  const favOn = !showSaved && !!filters.fav;
  const outOn = showSaved;
  $('btnFav').setAttribute('aria-pressed', String(favOn));
  $('btnOutfit').setAttribute('aria-pressed', String(outOn));
  $('favCount').textContent = items.filter(it => it.fav).length;
  $('outfitsCount').textContent = savedOutfits.length;
  $('viewTitle').hidden = !favOn;
  $('viewTitle').textContent = T('favorites');
}

function render() {
  syncToolbar();
  $('search').placeholder = T(showSaved ? 'searchOutfitsPh' : 'searchPh');
  document.body.classList.toggle('saved-view', showSaved);
  document.body.classList.toggle('fav-view', !showSaved && filters.fav);
  $('grid').hidden = showSaved;
  $('saved').hidden = !showSaved;
  if (showSaved) {
    $('empty').hidden = true;
    renderSaved();
    return;
  }
  const grid = $('grid');
  const list = visible();
  grid.innerHTML = '';

  const emptyBox = $('empty');
  emptyBox.hidden = list.length > 0;
  if (list.length === 0) {
    emptyBox.querySelector('p').textContent = items.length === 0
      ? T('empty')
      : (filters.fav ? T('noFav') : T('noMatch'));
  }
  $('count').textContent = T('shown', { n: list.length, t: items.length });

  for (const it of list) {
    const name = it.name || T('untitled');
    const card = document.createElement('article');
    card.className = 'card' + (inOutfit(it.id) ? ' in-outfit' : '');
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', T('openCard', { n: name }));

    const pic = document.createElement('div');
    pic.className = 'pic';
    const img = document.createElement('img');
    img.alt = name;
    img.loading = 'lazy';
    setPhoto(img, it);
    pic.append(img);

    const fav = document.createElement('button');
    fav.type = 'button';
    fav.className = 'fav';
    fav.setAttribute('aria-pressed', String(!!it.fav));
    fav.setAttribute('aria-label', T(it.fav ? 'unfav' : 'fav'));
    fav.title = T(it.fav ? 'unfav' : 'fav');
    fav.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
    fav.onclick = e => { e.stopPropagation(); toggleFav(it); };

    const wornBtn = document.createElement('button');
    wornBtn.type = 'button';
    wornBtn.className = 'worn';
    wornBtn.setAttribute('aria-pressed', String(!!it.worn));
    wornBtn.setAttribute('aria-label', T(it.worn ? 'wornUnmark' : 'wornMark'));
    wornBtn.title = T(it.worn ? 'wornUnmark' : 'wornMark');
    wornBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    wornBtn.onclick = e => { e.stopPropagation(); toggleWorn(it); };

    const inBoard = inOutfit(it.id);
    const lookBtn = document.createElement('button');
    lookBtn.type = 'button';
    lookBtn.className = 'look';
    lookBtn.setAttribute('aria-pressed', String(inBoard));
    lookBtn.setAttribute('aria-label', T(inBoard ? 'removeFromOutfit' : 'addToOutfitBtn'));
    lookBtn.title = T(inBoard ? 'removeFromOutfit' : 'addToOutfitBtn');
    lookBtn.innerHTML = HANGER_SVG;
    lookBtn.onclick = e => { e.stopPropagation(); toggleOutfitItem(it); };

    const info = document.createElement('div');
    info.className = 'info';
    const title = document.createElement('strong');
    title.textContent = name;
    const meta = document.createElement('span');
    meta.className = 'small muted';
    meta.textContent = leafPath(it.catId);
    info.append(title, meta);
    const row = document.createElement('div');
    row.className = 'tags';
    if (it.color) {
      const dot = document.createElement('span');
      dot.className = 'cdot';
      dot.style.background = colorHex(it.color);
      dot.title = colorName(it.color);
      dot.setAttribute('aria-label', colorName(it.color));
      row.append(dot);
    }
    const ordered = [...it.tags.filter(t => SEASONS.some(x => x.id === t)), ...it.tags.filter(t => !SEASONS.some(x => x.id === t))];
    for (const tg of ordered) {
      const s = document.createElement('span');
      s.className = 'tag';
      if (SEASONS.some(x => x.id === tg)) { s.title = seasonLabel(tg); s.setAttribute('aria-label', seasonLabel(tg)); s.append(iconNode(SEASON_SVG[tg])); }
      else s.textContent = tg;
      row.append(s);
    }
    if (row.childElementCount) info.append(row);

    const actions = document.createElement('div');
    actions.className = 'card-actions';
    actions.append(fav, lookBtn, wornBtn);
    card.append(actions, pic, info);
    card.onclick = () => openEditor(it);
    card.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.click(); }
    };
    grid.append(card);
  }
}

function syncOutfitPanel() {
  $('outfit').hidden = !(outfitOn || editorPop);
  $('outfit').classList.toggle('pop', editorPop);
  $('layout').classList.toggle('outfit-on', outfitOn && !editorPop);
}
function showSavedView(on) {
  showSaved = on;
  if (!on) { outfitSelect = false; selOutfits.clear(); }
  if (on) filters.fav = false;
  outfitOn = !on;
  syncOutfitPanel();
  buildFilters();
  render();
}

function closeOutfitPop() {
  $('outfit').classList.remove('open');
  $('outfitToggle').setAttribute('aria-expanded', 'false');
  document.documentElement.classList.remove('pop-lock');
}

// One dialog for the whole portal: focus trap, Escape and ARIA come from
// /shared/ui.js instead of a hand-written <dialog>.
function ask(msg, { danger = false } = {}) {
  return confirmDialog({
    message: msg,
    confirmText: T('yes'),
    cancelText: T('no'),
    danger,
  });
}

function toggleOutfitWorn(o) {
  o.worn = !o.worn;
  o.updatedAt = Date.now();
  saveOutfits();
  renderSaved();
  toast(T(o.worn ? 'outfitWornAdded' : 'outfitWornRemoved'), 'ok');
}

/* ---------- saved outfits: selection and cards ---------- */

function toggleSelOutfit(id) {
  if (selOutfits.has(id)) selOutfits.delete(id); else selOutfits.add(id);
  renderSaved();
}

function renderSelBar(shown) {
  const list = shown || savedOutfits.filter(outfitMatches);
  $('outfitSelBar').hidden = !outfitSelect;
  $('btnNewOutfit').hidden = outfitSelect;
  $('btnSelectOutfits').hidden = !savedOutfits.length;
  $('btnSelectOutfits').setAttribute('aria-pressed', String(outfitSelect));
  const all = list.length > 0 && list.every(o => selOutfits.has(o.id));
  const allLabel = T(all ? 'deselectAll' : 'selectAll');
  const allBtn = $('btnSelAll');
  allBtn.disabled = !list.length;
  allBtn.innerHTML = (all ? CHECKBOX_ON_SVG : CHECKBOX_SVG) + `<span>${allLabel}</span>`;
  allBtn.setAttribute('aria-label', allLabel);
  allBtn.setAttribute('aria-pressed', String(all));
  const delLabel = T('deleteSelected', { n: selOutfits.size });
  const del = $('btnSelDelete');
  del.disabled = selOutfits.size === 0;
  del.innerHTML = TRASH_SVG + `<span>${delLabel}</span>`;
  del.setAttribute('aria-label', delLabel);
}

function outfitMetaNode(o) {
  const meta = document.createElement('div');
  meta.className = 'saved-meta';
  for (const t of (o.tags || [])) {
    if (!SEASON_SVG[t]) continue;
    const sp = document.createElement('span');
    sp.className = 'tag';
    sp.title = seasonLabel(t);
    sp.setAttribute('aria-label', seasonLabel(t));
    sp.append(iconNode(SEASON_SVG[t]));
    meta.append(sp);
  }
  return meta;
}

function renderSaved() {
  const box = $('savedList');
  box.innerHTML = '';
  const shown = savedOutfits.filter(outfitMatches);
  if (!shown.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = savedOutfits.length ? T('noOutfitsFilter') : T('savedEmpty');
    box.append(p);
    renderSelBar(shown);
    return;
  }
  for (const o of shown) {
    const picked = selOutfits.has(o.id);
    const card = document.createElement('article');
    card.className = 'saved-card' + (outfitSelect ? ' selectable' : '') + (outfitSelect && picked ? ' selected' : '');
    const head = document.createElement('div');
    head.className = 'saved-head';
    if (outfitSelect) {
      const chk = document.createElement('span');
      chk.className = 'sel-check';
      chk.setAttribute('aria-hidden', 'true');
      chk.innerHTML = CHECK_SVG;
      head.append(chk);
      card.setAttribute('role', 'checkbox');
      card.setAttribute('aria-checked', String(picked));
      card.tabIndex = 0;
      card.onclick = () => toggleSelOutfit(o.id);
      card.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSelOutfit(o.id); }
      };
    }
    const h = document.createElement('h3');
    h.textContent = o.name;
    head.append(h);
    if (!outfitSelect) {
      const acts = document.createElement('div');
      acts.className = 'saved-actions';
      const worn = document.createElement('button');
      worn.type = 'button';
      worn.className = 'saved-worn';
      worn.setAttribute('aria-pressed', String(!!o.worn));
      worn.title = T(o.worn ? 'outfitWornUnmark' : 'outfitWornMark');
      worn.setAttribute('aria-label', `${o.name}. ${T(o.worn ? 'outfitWornUnmark' : 'outfitWornMark')}`);
      worn.innerHTML = WORN_SVG;
      worn.onclick = () => toggleOutfitWorn(o);
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'saved-edit';
      edit.title = T('editOutfitBtn');
      edit.setAttribute('aria-label', `${o.name}. ${T('editOutfitBtn')}`);
      edit.innerHTML = PENCIL_SVG;
      edit.onclick = () => startEditOutfit(o);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'danger del-btn';
      del.title = T('deleteOutfit');
      del.setAttribute('aria-label', T('deleteOutfit'));
      del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>';
      del.onclick = async () => {
        if (!(await ask(T('confirmDeleteOutfit'), { danger: true }))) return;
        savedOutfits = savedOutfits.filter(x => x !== o);
        saveOutfits();
        if (editingId === o.id) { editingId = null; for (const sc of SLOTS) outfit[sc] = []; }
        closeEditorPop(true);
        buildFilters();
        render();
        toast(T('outfitDeleted'), 'ok');
      };
      acts.append(worn, edit, del);
      head.append(acts);
    }
    card.append(head);
    const meta = outfitMetaNode(o);
    if (meta.childElementCount) card.append(meta);
    const row = document.createElement('div');
    row.className = 'thumbs';
    for (const s of SLOTS) for (const id of (o.slots[s] || [])) {
      const it = itemById(id);
      if (!it) continue;
      const pic = document.createElement('div');
      pic.className = 'thumb-pic';
      const img = document.createElement('img');
      img.alt = it.name;
      setPhoto(img, it);
      pic.append(img);
      row.append(pic);
    }
    if (row.childElementCount) card.append(row);
    box.append(card);
  }
  renderSelBar(shown);
}

function toggleOutfitItem(it, quiet) {
  const s = slotOf(it);
  if (outfit[s].includes(it.id)) {
    outfit[s] = outfit[s].filter(x => x !== it.id);
    if (!quiet) toast(T('removedFromOutfit'));
  } else {
    outfit[s] = [...outfit[s], it.id];
    if (!quiet) toast(T('addedToOutfit'));
  }
  renderOutfit();
  render();
}

/* ---------- outfit editor: board ---------- */

const BOARD_GROUPS = [
  { id: 'top', label: 'slotTop', slots: ['top'] },
  { id: 'bottom', label: 'slotBottom', slots: ['bottom'] },
  { id: 'shoes_socks', label: 'slotShoesSocks', slots: ['shoes', 'socks'] },
  { id: 'outer', label: 'slotOuter', slots: ['outer'] },
  { id: 'acc', label: 'slotAcc', slots: ['acc'] },
];

function renderOutfitMeta() {
  const box = $('outfitSeasons');
  box.innerHTML = '';
  for (const s of SEASONS) {
    const on = outfitSeasons.includes(s.id);
    const b = tab(seasonLabel(s.id), on, () => {
      outfitSeasons = on ? outfitSeasons.filter(x => x !== s.id) : [...outfitSeasons, s.id];
      renderOutfitMeta();
    }, 'chip');
    b.prepend(iconNode(SEASON_SVG[s.id]));
    box.append(b);
  }
}

function renderOutfit() {
  for (const s of SLOTS) outfit[s] = outfit[s].filter(id => itemById(id));

  const box = $('slots');
  box.innerHTML = '';
  for (const g of BOARD_GROUPS) {
    const row = document.createElement('div');
    row.className = 'board-row';
    const lbl = document.createElement('span');
    lbl.className = 'lbl';
    lbl.textContent = T(g.label);
    const thumbs = document.createElement('div');
    thumbs.className = 'thumbs';
    const ids = g.slots.flatMap(s => outfit[s].map(id => ({ s, id })));
    for (const { s, id } of ids) {
      const it = itemById(id);
      const wrap = document.createElement('div');
      wrap.className = 'thumb-wrap';
      const pic = document.createElement('div');
      pic.className = 'thumb-pic';
      const img = document.createElement('img');
      img.alt = it.name;
      setPhoto(img, it);
      pic.append(img);
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'thumb-x';
      x.title = T('removeFromOutfit');
      x.setAttribute('aria-label', `${it.name}. ${T('removeFromOutfit')}`);
      x.innerHTML = X_SVG;
      x.onclick = () => {
        outfit[s] = outfit[s].filter(v => v !== id);
        renderOutfit();
        render();
      };
      wrap.append(pic, x);
      thumbs.append(wrap);
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.className = ids.length ? 'thumb-add' : 'slot-add';
    add.innerHTML = PLUS_SVG + (ids.length ? '' : `<span>${T('addItemsShort')}</span>`);
    add.title = T('pickTitle');
    add.setAttribute('aria-label', `${T('addItemsShort')}: ${T(g.label)}`);
    add.onclick = () => openPicker(g.id);
    thumbs.append(add);
    row.append(lbl, thumbs);
    box.append(row);
  }
  const any = SLOTS.some(s => outfit[s].length);
  $('btnSaveOutfit').disabled = !any;
  $('btnClearOutfit').disabled = !any;
  $('outfitCount').textContent = '· ' + SLOTS.reduce((n, s) => n + outfit[s].length, 0);
  renderOutfitMeta();
  syncEditorChrome();
  // Пустой список вещей — это ещё не загруженный гардероб, а не пустой образ:
  // сохранять в такой момент нельзя, иначе черновик затрётся при старте.
  if (items.length) saveDraft();
}

/* ---------- item picker ---------- */

function pickMatches(it) {
  if (pickGroup !== 'all') {
    const g = BOARD_GROUPS.find(x => x.id === pickGroup);
    if (!g || !g.slots.includes(slotOf(it))) return false;
  }
  const q = pickQ.trim().toLowerCase();
  if (!q) return true;
  return [it.name, leafPath(it.catId), colorName(it.color), ...it.tags].join(' ').toLowerCase().includes(q);
}

function buildPickGroups() {
  const box = $('pickGroups');
  box.innerHTML = '';
  box.append(tab(T('all'), pickGroup === 'all', () => { pickGroup = 'all'; buildPickGroups(); renderPicker(); }, 'chip'));
  for (const g of BOARD_GROUPS) {
    box.append(tab(T(g.label), pickGroup === g.id, () => { pickGroup = g.id; buildPickGroups(); renderPicker(); }, 'chip'));
  }
}

function updatePickCount() {
  $('pickCount').textContent = T('inOutfitCount', { n: SLOTS.reduce((n, s) => n + outfit[s].length, 0) });
}

function renderPicker() {
  const grid = $('pickGrid');
  grid.innerHTML = '';
  const list = items.filter(pickMatches).sort((a, b) => b.createdAt - a.createdAt);
  for (const it of list) {
    const name = it.name || T('untitled');
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'pick-tile';
    const pic = document.createElement('span');
    pic.className = 'pick-pic';
    const img = document.createElement('img');
    setPhoto(img, it);
    img.alt = '';
    img.loading = 'lazy';
    pic.append(img);
    const nm = document.createElement('span');
    nm.className = 'pick-name';
    nm.textContent = name;
    const meta = document.createElement('span');
    meta.className = 'pick-meta';
    meta.textContent = leafPath(it.catId);
    const chk = document.createElement('span');
    chk.className = 'pick-check';
    chk.innerHTML = CHECK_SVG;
    const paint = () => {
      const on = inOutfit(it.id);
      tile.setAttribute('aria-pressed', String(on));
      tile.setAttribute('aria-label', `${name}. ${T(on ? 'removeFromOutfit' : 'addToOutfitBtn')}`);
    };
    paint();
    tile.onclick = () => { toggleOutfitItem(it, true); paint(); updatePickCount(); };
    tile.append(chk, pic, nm, meta);
    grid.append(tile);
  }
  const empty = $('pickEmpty');
  empty.hidden = list.length > 0;
  empty.textContent = items.length ? T('pickEmpty') : T('pickNone');
  updatePickCount();
}

function openPicker(groupId) {
  pickGroup = groupId || 'all';
  pickQ = '';
  $('pickSearch').value = '';
  buildPickGroups();
  renderPicker();
  $('pickDlg').showModal();
  if (window.matchMedia('(min-width:761px)').matches) setTimeout(() => $('pickSearch').focus(), 0);
}

/* ---------- outfit editor: new + existing ---------- */
/* ---------- outfit editor: state ---------- */

function syncEditorChrome() {
  const o = editingId ? savedOutfits.find(x => x.id === editingId) : null;
  $('outfitTitle').textContent = o ? T('editOutfit') : (editorPop ? T('newOutfit') : T('outfitTitle'));
  $('btnSaveOutfit').textContent = o ? T('saveChanges') : T('saveOutfit');
}

function editorChanged() {
  const o = editingId ? savedOutfits.find(x => x.id === editingId) : null;
  if (!o) return true;
  if (($('outfitName').value.trim() || '') !== (o.name || '')) return true;
  if ([...(o.tags || [])].sort().join('|') !== [...outfitSeasons].sort().join('|')) return true;
  return SLOTS.some(s => [...outfit[s]].sort().join('|') !== [...(o.slots[s] || [])].sort().join('|'));
}

function openEditorPop() {
  editorPop = true;
  $('scrim').hidden = false;
  $('outfit').classList.add('pop', 'open');
  $('outfitToggle').setAttribute('aria-expanded', 'true');
  document.documentElement.classList.add('pop-lock');
  syncOutfitPanel();
  renderOutfit();
}

function closeEditorPop(force) {
  if (!editorPop) return Promise.resolve(true);
  const dirty = editingId ? editorChanged() : (SLOTS.some(s => outfit[s].length) || outfitSeasons.length > 0);
  const go = () => {
    editorPop = false;
    $('outfit').classList.remove('pop', 'open');
    $('outfitToggle').setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('pop-lock');
    $('scrim').hidden = true;
    editingId = null;
    outfitSeasons = [];
    for (const s of SLOTS) outfit[s] = [];
    $('outfitName').value = '';
    syncOutfitPanel();
    buildFilters();
    renderOutfit();
    render();
    return true;
  };
  if (!force && dirty) return ask(T('discardChanges')).then(ok => (ok ? go() : false));
  return Promise.resolve(go());
}

function startEditOutfit(o) {
  editingId = o ? o.id : null;
  outfitSeasons = o ? [...(o.tags || [])] : [];
  for (const s of SLOTS) outfit[s] = o ? [...(o.slots[s] || [])] : [];
  $('outfitName').value = o ? o.name : '';
  renderOutfit();
  openEditorPop();
}

function saveEditor() {
  if (!SLOTS.some(s => outfit[s].length)) return;
  const o = editingId ? savedOutfits.find(x => x.id === editingId) : null;
  const slots = Object.fromEntries(SLOTS.map(s => [s, [...outfit[s]]]));
  const name = $('outfitName').value.trim() || o?.name || T('outfitDefault', { n: savedOutfits.length + 1 });
  const data = { name, slots, tags: [...outfitSeasons], updatedAt: Date.now() };
  if (o) Object.assign(o, data);
  else savedOutfits.push({ id: `o${Date.now()}${savedOutfits.length}`, worn: false, ...data });
  saveOutfits();
  toast(T(o ? 'outfitUpdated' : 'outfitSaved'), 'ok');
  if (editorPop) { closeEditorPop(true); return; }
  editingId = null;
  outfitSeasons = [];
  for (const s of SLOTS) outfit[s] = [];
  $('outfitName').value = '';
  closeOutfitPop();
  buildFilters();
  renderOutfit();
  render();
}

function buildCategoryIndex() {
  CAT_LIST.length = 0;
  CAT_LABEL.clear();
  const shortCount = new Map();
  for (const top of CATEGORIES) for (const c of (top.children || [top])) shortCount.set(cname(c), (shortCount.get(cname(c)) || 0) + 1);
  const add = (c, parent) => {
    const full = parent ? `${cname(c)} · ${cname(parent)}` : cname(c);
    const short = shortCount.get(cname(c)) > 1 && parent ? full : cname(c);
    CAT_LIST.push({ id: c.id, label: full, lower: full.toLowerCase() });
    CAT_LABEL.set(c.id, short);
  };
  for (const top of CATEGORIES) {
    if (top.children) for (const c of top.children) add(c, top);
    else add(top, null);
  }
  setCatValue($('fCat').value);
  buildDialogColors();
}

/* ---------- category combo ---------- */

const CAT_LABEL = new Map();
const CAT_LIST = [];
let catActive = -1;

const catInput = () => $('fCatSearch');
const catUl = () => $('catList');

function updateCatClear() { $('catClear').hidden = !catInput().value; }

function setCatValue(id) {
  $('fCat').value = id || '';
  catInput().value = CAT_LABEL.get(id) || '';
  updateCatClear();
}

function openCat(query = '') {
  const q = query.trim().toLowerCase();
  const ul = catUl();
  ul.innerHTML = '';
  catActive = -1;
  const list = CAT_LIST.filter(c => !q || c.lower.includes(q));
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'cat-none';
    li.textContent = T('catNone');
    ul.append(li);
  }
  for (const c of list) {
    const li = document.createElement('li');
    li.role = 'option';
    li.id = 'cat-' + c.id;
    li.dataset.id = c.id;
    li.textContent = c.label;
    li.setAttribute('aria-selected', 'false');
    li.addEventListener('mousedown', ev => { ev.preventDefault(); pickCat(c.id); });
    ul.append(li);
  }
  ul.hidden = false;
  catInput().setAttribute('aria-expanded', 'true');
}

function closeCat() {
  catUl().hidden = true;
  catInput().setAttribute('aria-expanded', 'false');
  catActive = -1;
}

function pickCat(id) {
  setCatValue(id);
  closeCat();
}

function moveCat(step) {
  const rows = [...catUl().querySelectorAll('li[data-id]')];
  if (!rows.length) return;
  catActive = (catActive + step + rows.length) % rows.length;
  rows.forEach((li, i) => li.setAttribute('aria-selected', String(i === catActive)));
  catInput().setAttribute('aria-activedescendant', rows[catActive].id);
  rows[catActive].scrollIntoView({ block: 'nearest' });
}

let dlgSeasons = [];
/* ---------- item dialog: colour and seasons ---------- */

function buildDialogColors() {
  const box = $('fColorPick');
  box.innerHTML = '';
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.dataset.id = c.id;
    b.style.background = c.hex;
    b.title = c.name[getLang()];
    b.setAttribute('aria-label', c.name[getLang()]);
    b.onclick = () => setColor($('fColor').value === c.id ? '' : c.id);
    box.append(b);
  }
  setColor($('fColor').value);
}
function setColor(id) {
  $('fColor').value = id || '';
  document.querySelectorAll('#fColorPick .swatch').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.id === id)));
}
function buildDialogSeasons() {
  const box = $('fSeasons');
  box.innerHTML = '';
  for (const s of SEASONS) {
    const chip = tab(seasonLabel(s.id), dlgSeasons.includes(s.id), () => {
      dlgSeasons = dlgSeasons.includes(s.id) ? dlgSeasons.filter(x => x !== s.id) : [...dlgSeasons, s.id];
      buildDialogSeasons();
    }, 'chip');
    chip.prepend(iconNode(SEASON_SVG[s.id]));
    box.append(chip);
  }
}

let formTags = [];
let tagSuggestions = [];
let tagSuggestIndex = -1;

function isSeason(t) {
  return SEASONS.some(s => s.id === t);
}

function normTag(raw) {
  const t = String(raw).trim().replace(/^#+/, '').trim();
  return t ? '#' + t : '';
}

function bareTag(t) {
  return t.replace(/^#+/, '').toLowerCase();
}

function addFormTag(raw) {
  const t = normTag(raw);
  if (!t || formTags.some(x => bareTag(x) === bareTag(t))) return false;
  formTags = [...formTags, t];
  return true;
}

function renderTagBadges() {
  const box = $('dTagList');
  box.replaceChildren(...formTags.map(t => {
    const badge = document.createElement('span');
    badge.className = 'tag-badge';
    const label = document.createElement('span');
    label.textContent = t;
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'tag-badge-x';
    x.title = T('removeTag');
    x.setAttribute('aria-label', `${T('removeTag')}: ${t}`);
    x.textContent = '×';
    x.onclick = () => {
      formTags = formTags.filter(v => v !== t);
      renderTagBadges();
      $('dTags').focus();
    };
    badge.append(label, x);
    return badge;
  }));
  box.hidden = !formTags.length;
}

function commitTagInput() {
  const input = $('dTags');
  const added = addFormTag(input.value);
  input.value = '';
  hideTagSuggestions();
  if (added) renderTagBadges();
}

function hideTagSuggestions() {
  const list = $('tagSuggest');
  list.hidden = true;
  list.replaceChildren();
  tagSuggestions = [];
  tagSuggestIndex = -1;
  $('dTags').setAttribute('aria-expanded', 'false');
  $('dTags').removeAttribute('aria-activedescendant');
}

function highlightTagSuggestion(index) {
  tagSuggestIndex = index;
  const opts = $('tagSuggest').children;
  [...opts].forEach((li, i) => li.setAttribute('aria-selected', String(i === index)));
  if (opts[index]) $('dTags').setAttribute('aria-activedescendant', opts[index].id);
  else $('dTags').removeAttribute('aria-activedescendant');
}

function showTagSuggestions() {
  const q = bareTag($('dTags').value.trim());
  const have = new Set(formTags.map(bareTag));
  const known = new Map();
  for (const it of items) for (const t of it.tags) if (!isSeason(t)) known.set(bareTag(t), t);
  tagSuggestions = [...known.entries()]
    .filter(([key]) => !have.has(key) && (!q || key.includes(q)))
    .map(([, tag]) => tag)
    .slice(0, 6);
  const list = $('tagSuggest');
  list.replaceChildren(...tagSuggestions.map((t, i) => {
    const li = document.createElement('li');
    li.id = `tagOpt${i}`;
    li.setAttribute('role', 'option');
    li.textContent = t;
    li.addEventListener('mousedown', e => {
      e.preventDefault();
      addFormTag(t);
      $('dTags').value = '';
      hideTagSuggestions();
      renderTagBadges();
    });
    return li;
  }));
  list.hidden = !tagSuggestions.length;
  $('dTags').setAttribute('aria-expanded', String(!list.hidden));
  highlightTagSuggestion(-1);
}

/* ---------- item dialog: form and tags ---------- */

function setForm(v) {
  $('fName').value = v.name || '';
  setCatValue(v.catId || '');
  setColor(v.color || '');
  const all = v.tags || [];
  dlgSeasons = all.filter(isSeason);
  formTags = all.filter(t => !isSeason(t)).map(normTag);
  $('dTags').value = '';
  renderTagBadges();
  hideTagSuggestions();
  buildDialogSeasons();
}

function showNotice(msg = '') {
  const el = $('fNotice');
  el.textContent = msg;
  el.hidden = !msg;
}

function setBusy(busy, msg = '') {
  const st = $('fStatus');
  st.replaceChildren();
  if (msg) {
    const sp = document.createElement('span');
    sp.className = 'spin';
    sp.setAttribute('aria-hidden', 'true');
    st.append(sp, ' ', msg);
  }
  st.hidden = !msg;
  $('btnSave').disabled = busy;
  $('form').querySelectorAll('input, select').forEach(el => el.disabled = busy);
}

/* ---------- item dialog: open and photos ---------- */

function openEditor(it) {
  current = { ...it };
  $('dlgTitle').dataset.i18n = 'editTitle';
  $('dlgTitle').textContent = T('editTitle');
  { const u = urlFor(it); if (u) $('pvCut').src = u; else $('pvCut').removeAttribute('src'); }
  $('fHint').textContent = '';
  showNotice('');
  $('btnDelete').hidden = false;
  setForm(current);
  setBusy(false);
  $('dlg').showModal();
}

async function startNew(file) {
  const draft = { id: null, name: '', catId: '', color: '', tags: [], fav: false };
  current = draft;
  $('dlgTitle').dataset.i18n = 'newTitle';
  $('dlgTitle').textContent = T('newTitle');
  $('pvCut').removeAttribute('src');
  $('fHint').textContent = '';
  showNotice('');
  $('btnDelete').hidden = true;
  setForm(draft);
  setBusy(true);
  showPhotoBusy(true);
  $('dlg').showModal();

  let cut = false;
  let blob;
  let s = null;
  try {
    showPhotoBusy(true, 'processing');
    ({ blob, cut } = await removeBg(file));
    if (current !== draft) return;
    if (!cut) showNotice(T('bgSkipped'));
    draft.blob = blob;
    $('pvCut').src = URL.createObjectURL(blob);

    // the photo is ready but the model is still thinking — say so
    showPhotoBusy(true, 'detecting');
    draft.color = await dominantColor(blob);
    s = await suggestCategory(blob, LEAVES);
  } finally {
    showPhotoBusy(false);
  }
  if (current !== draft) return;
  if (s?.id) {
    draft.catId = s.id;
    draft.name = cname(leafOf(s.id));
    $('fHint').textContent = T('suggested', { n: leafPath(s.id), p: Math.round(s.score * 100) });
  } else {
    $('fHint').textContent = T('manual');
  }
  setForm(draft);
  setBusy(false);
}

let busySince = 0;
function showPhotoBusy(on, key = 'processing') {
  const wrap = document.querySelector('.pv-wrap');
  if (on) {
    busySince = Date.now();
    $('pvBusyText').textContent = T(key);
    $('pvBusy').hidden = false;
    wrap.classList.add('busy');
    return;
  }
  // A cut-out that finishes in 80 ms would otherwise flash by unnoticed.
  const wait = Math.max(0, 500 - (Date.now() - busySince));
  setTimeout(() => {
    $('pvBusy').hidden = true;
    wrap.classList.remove('busy');
  }, wait);
}

async function replacePhoto(f, target) {
  toast(T('photoGot'));
  showPhotoBusy(true);
  setBusy(true);
  try {
    const { blob, cut } = await removeBg(f);
    if (!cut) showNotice(T('bgSkipped'));
    if (current !== target) return;
    target.blob = blob;
    target.imgChanged = true;
    $('pvCut').src = URL.createObjectURL(blob);
  } catch (err) {
    toast(T('addError') + err.message, 'error');
  } finally {
    showPhotoBusy(false);
    setBusy(false);
  }
}

/* ---------- drive wiring ---------- */

function paintShellLabels() {
  const shell = window.PortalShell;
  if (!shell) return;
  shell.setLabels({
    signIn: T('driveIn'), signedIn: T('syncNow'), signOut: T('driveOut'),
    menu: T('allApps'), theme: T('themeTitle'), language: T('langLabel'),
  });
}

// The portal header shows one button: sign in, or sync when already inside.
function syncDriveButton() {
  const shell = window.PortalShell;
  if (!shell) return;
  paintShellLabels();
  shell.setSignedIn(drive.signedIn());
}

async function pushToDrive(item) {
  let imgName = null;
  try {
    imgName = await drive.pushItem(item);
  } catch (e) {
    // запись уже локально и новее индекса — drive сам повторит её через sync()
    toast(T('syncFail') + (e?.message || ''), 'error');
    return;
  }
  if (!imgName || imgName === item.imgName) return;
  item.imgName = imgName;
  const i = items.findIndex(x => x.id === item.id);
  if (i >= 0) items[i] = { ...items[i], imgName };
}

// Перечитываем всё из хранилища: и после кнопки, и после тихого подтягивания
// изменений с другой машины (см. onSynced ниже).
async function reloadFromStore() {
  items = (await DB.all()).filter(isItem).map(asItem);
  for (const it of items) dropUrl(it.id);
  savedOutfits = await drive.loadOutfits().catch(() => savedOutfits);
  buildFilters();
  renderOutfit();
  render();
}

async function syncFromDrive() {
  syncNotice.set(true);
  try {
    const res = await drive.pull();
    await reloadFromStore();
    return res;
  } finally {
    syncNotice.set(false);
  }
}

const drive = createDrive({
  appId: APP.id,
  t: T,
  toast,
  db: DB,
  getStore: () => DB.ready(),
  onChange: status => { syncDriveButton(); syncNotice.set(!!status?.busy); },
  onSynced: () => reloadFromStore(),
  onSignedIn: async () => {
    toast(T('driveInDone'), 'ok');
    try {
      const res = await syncFromDrive();
      if (res) toast(syncSummary(res, T), 'ok');
    } catch (e) {
      toast(T('syncFail') + (e?.message || ''), 'error');
    }
  },
  dropUrl,
});

// The sign-in hint is shown once and only while the user is signed out.
function syncStamp(ts) {
  const d = new Date(ts);
  const fmt = new Intl.DateTimeFormat(getLang(), {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
  return fmt.format(d);
}

async function welcomeNote() {
  try {
    const ts = await drive.lastSync();
    return `${ts ? T('lastSync', { when: syncStamp(ts) }) : T('neverSynced')} ${T('syncHint')}`;
  } catch {
    return T('syncHint');
  }
}

// Окно одно на весь портал (/shared/ui.js) — здесь только слова гардероба.
async function maybeShowWelcome() {
  if (drive.signedIn()) return;
  const go = await welcomeDialog({
    title: T('welcomeTitle'),
    text: T('welcomeText'),
    note: await welcomeNote(),
    confirmText: T('welcomeIn'),
    cancelText: T('welcomeLater'),
  });
  if (go) drive.signIn();
}

/* ---------- DOM handlers ---------- */

document.addEventListener('portal:lang', e => { if (e.detail?.lang) setLang(e.detail.lang); });
document.addEventListener('portal:theme', syncThemeColor);

$('btnClearFilters').onclick = () => setFilter({ colors: [], tags: [], worn: 'all' });
$('btnFav').onclick = () => setFilter({ fav: !filters.fav });
$('btnOutfit').onclick = () => showSavedView(!showSaved);
$('btnFilters').onclick = () => {
  const open = document.body.classList.toggle('fx-open');
  $('btnFilters').setAttribute('aria-expanded', String(open));
};
$('outfitClose').onclick = () => { if (editorPop) closeEditorPop(); else closeOutfitPop(); };
$('btnNewOutfit').onclick = () => startEditOutfit(null);
$('btnSelectOutfits').onclick = () => {
  outfitSelect = !outfitSelect;
  selOutfits.clear();
  renderSaved();
};
$('btnSelAll').onclick = () => {
  const list = savedOutfits.filter(outfitMatches);
  const all = list.length > 0 && list.every(o => selOutfits.has(o.id));
  selOutfits.clear();
  if (!all) for (const o of list) selOutfits.add(o.id);
  renderSaved();
};
$('btnSelDelete').onclick = async () => {
  const n = selOutfits.size;
  if (!n) return;
  if (!(await ask(T('confirmDeleteOutfits', { n }), { danger: true }))) return;
  savedOutfits = savedOutfits.filter(o => !selOutfits.has(o.id));
  selOutfits.clear();
  outfitSelect = false;
  saveOutfits();
  buildFilters();
  render();
  toast(T('outfitsDeleted', { n }), 'ok');
};
$('scrim').onclick = () => closeEditorPop();
$('pickDone').onclick = () => $('pickDlg').close();
$('pickCloseX').onclick = () => $('pickDlg').close();
$('pickSearch').addEventListener('input', e => { pickQ = e.target.value; renderPicker(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && editorPop && !$('pickDlg').open) closeEditorPop();
});
$('outfitToggle').onclick = () => {
  if (editorPop) return;
  const open = $('outfit').classList.toggle('open');
  $('outfitToggle').setAttribute('aria-expanded', String(open));
  document.documentElement.classList.toggle('pop-lock', open);
};
$('btnSaveOutfit').onclick = () => saveEditor();
$('btnClearOutfit').onclick = () => {
  for (const s of SLOTS) outfit[s] = [];
  renderOutfit();
  render();
};
catInput().addEventListener('input', () => {
  $('fCat').value = '';
  updateCatClear();
  openCat(catInput().value);
});
catInput().addEventListener('focus', () => { if (catInput().value === '') openCat(''); });
catInput().addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); if (catUl().hidden) openCat(catInput().value); moveCat(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveCat(-1); }
  else if (e.key === 'Enter' && !catUl().hidden && catActive >= 0) {
    e.preventDefault();
    const li = catUl().querySelectorAll('li[data-id]')[catActive];
    if (li) pickCat(li.dataset.id);
  }
  else if (e.key === 'Escape') { closeCat(); }
});
catInput().addEventListener('blur', () => {
  setTimeout(() => { closeCat(); setCatValue($('fCat').value); }, 150);
});
$('catClear').addEventListener('mousedown', e => e.preventDefault());
$('catClear').addEventListener('click', () => {
  setCatValue('');
  openCat('');
  catInput().focus();
});
$('catToggle').addEventListener('mousedown', e => e.preventDefault());
$('catToggle').addEventListener('click', () => {
  if (catUl().hidden) { catInput().focus(); openCat(''); }
  else closeCat();
});
$('form').onsubmit = async e => {
  e.preventDefault();
  if (!current) return;
  if (!$('fCat').value) {
    $('fCatSearch').focus();
    toast(T('chooseCat'), 'error');
    return;
  }
  const old = itemById(current.id);
  const blob = current.blob || old?.blob;
  if (!blob) return;
  commitTagInput();
  const item = {
    id: current.id || (crypto.randomUUID?.() ?? String(Date.now())),
    name: $('fName').value.trim(),
    catId: $('fCat').value,
    color: $('fColor').value,
    tags: [...dlgSeasons, ...formTags],
    blob,
    createdAt: current.createdAt || Date.now(),
    fav: old ? !!old.fav : !!current.fav,
    imgName: current.imgChanged ? undefined : old?.imgName,
  };
  await DB.put(item);
  const i = items.findIndex(x => x.id === item.id);
  dropUrl(item.id);
  if (i >= 0) items[i] = item; else items.push(item);
  current = null;
  $('dlg').close();
  buildFilters();
  renderOutfit();
  render();
  toast(T('saved'), 'ok');
};
$('btnDelete').onclick = async () => {
  if (!current?.id || !(await ask(T('confirmDelete'), { danger: true }))) return;
  await DB.del(current.id);
  items = items.filter(x => x.id !== current.id);
  dropUrl(current.id);
  current = null;
  $('dlg').close();
  buildFilters();
  renderOutfit();
  render();
  toast(T('deleted'));
};
$('btnReplace').onclick = () => {
  const target = current;
  if (!target) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => {
    const f = input.files && input.files[0];
    if (f) replacePhoto(f, target);
  };
  input.click();
};
$('btnCancel').onclick = () => $('dlg').close();
$('dlg').addEventListener('close', () => { current = null; });
$('btnAdd').onclick = () => $('fileInput').click();
$('fileInput').onchange = e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) { toast(T('photoNone')); return; }
  toast(T('photoGot'));
  startNew(f).catch(err => toast(T('addError') + err.message, 'error'));
};
$('search').oninput = e => setFilter({ q: e.target.value });
const isExpired = e => /expired|auth/i.test(e?.message || e?.code || '');

// Same handler for the header button: signing out and back in is not needed to
// refresh the list, one tap on "sync" is enough.
document.addEventListener('portal:signin', async () => {
  if (!drive.signedIn()) return drive.signIn();
  try {
    const res = await syncFromDrive();
    if (res) toast(syncSummary(res, T), 'ok');
  } catch (e) {
    if (isExpired(e)) {
      // the token lives one hour; renew it on the spot — the click is the gesture
      // browsers require, and signIn() syncs again when it succeeds
      try { await drive.signIn(); } catch (err) { toast(T('syncFail') + (err?.message || ''), 'error'); }
      return;
    }
    toast(T('syncFail') + (e?.message || ''), 'error');
  }
});
document.addEventListener('portal:signout', () => {
  drive.signOut();
  toast(T('driveOutDone'), 'ok');
});

$('dTags').addEventListener('input', showTagSuggestions);
$('dTags').addEventListener('blur', () => { commitTagInput(); });
$('dTags').addEventListener('keydown', e => {
  const input = $('dTags');
  const open = !$('tagSuggest').hidden;
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault();
    if (open && tagSuggestIndex >= 0) {
      addFormTag(tagSuggestions[tagSuggestIndex]);
      input.value = '';
      hideTagSuggestions();
      renderTagBadges();
    } else {
      commitTagInput();
      renderTagBadges();
    }
  } else if (e.key === 'ArrowDown' && open) {
    e.preventDefault();
    highlightTagSuggestion((tagSuggestIndex + 1) % tagSuggestions.length);
  } else if (e.key === 'ArrowUp' && open) {
    e.preventDefault();
    highlightTagSuggestion((tagSuggestIndex - 1 + tagSuggestions.length) % tagSuggestions.length);
  } else if (e.key === 'Escape' && open) {
    e.preventDefault();
    hideTagSuggestions();
  } else if (e.key === 'Backspace' && !input.value && formTags.length) {
    formTags = formTags.slice(0, -1);
    renderTagBadges();
  }
});

/* ---------- boot ---------- */

// Шапка портала: назад ко всем приложениям, название, вход в Google, тема.
function mountShell() {
  const shell = window.PortalShell;
  if (!shell) { setTimeout(mountShell, 40); return; }
  shell.mount({
    appId: APP.id,
    title: T('appName'),
    showSignIn: true,
    showTheme: true,
    langs: ['en', 'de', 'ru'],
    lang: getLang(),
  });
  syncDriveButton();
}
mountShell();

syncThemeColor();
applyStaticTexts();
applyLangChrome();
syncDriveButton();
buildCategoryIndex();
syncOutfitPanel();
buildFilters();
render();
renderOutfit();
void maybeShowWelcome();
const LEGACY_CATS = { outer:'outer_other', shoes:'shoes_other', sleep:'sleep_other', swim:'swim_other' };
// Образы лежат в том же хранилище, поэтому и читаются вместе с вещами.
const asItem = rec => ({ ...rec, catId: LEGACY_CATS[rec.catId] || rec.catId, tags: (rec.tags || []).map(t => (isSeason(t) ? t : normTag(t))) });
const isItem = rec => !rec.deleted && rec.type !== 'outfit';

DB.all()
  .then(async all => {
    items = all.filter(isItem).map(asItem);
    savedOutfits = await drive.loadOutfits().catch(() => []);
    const draft = readDraft();
    if (draft) {
      for (const s of SLOTS) {
        const ids = Array.isArray(draft.outfit?.[s]) ? draft.outfit[s].filter(id => items.some(it => it.id === id)) : [];
        outfit[s] = ids;
      }
      if (Array.isArray(draft.seasons)) outfitSeasons = draft.seasons;
    }
    buildFilters();
    renderOutfit();
    render();
    void quietResume();
  })
  .catch(err => { console.error(err); toast(T('dbError')); });

/* Возврат в Google без окна и тихое подтягивание изменений: ноутбук должен
   показывать то, что уже сделано на телефоне, не дожидаясь нажатия кнопки. */
async function quietResume() {
  try {
    if (!(await drive.resume())) return;
    await drive.pull();
  } catch (err) {
    console.warn('[wardrobe] quiet resume skipped', err);
  }
}
