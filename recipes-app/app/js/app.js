// Recipes by day — a portal app: 620 seasonal recipes planned day by day.
// Storage is local-first; Drive sync and the shared IndexedDB land in the next
// step. Everything visual comes from /shared/theme.css tokens, the accent per
// season is the only thing this app overrides.

const APP = { id: 'recipes-app', title: 'Recipes by day', accent: '#b5532d' };

import { t, getLang, setLang as setLangData } from './i18n.js?v=11';
import {
  ICON_HEART, ICON_CART, ICON_SHARE, ICON_TRASH,
  ICON_DICE, ICON_PERSON, ICON_GRID, SEASON_ICON,
} from './icons.js?v=11';
import { loadMenu, loadSeason, loadAllSeasons } from './data.js?v=11';

// Один крестик на все поиски: и в верхнем поле, и в подборе по продуктам.
const ICON_CLEAR =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
import { createStore } from '/shared/store.js';
import { createAuth } from '/shared/auth.js';
import { createDrive } from '/shared/drive.js';
import { toast, confirmDialog, welcomeDialog, createSyncNotice } from '/shared/ui.js';
import { describeError, syncSummary } from '/shared/errors.js';

// What the menu is made of: four seasons, five meals a day, seven tabs.
const SEASON_KEYS = ['spring', 'summer', 'autumn', 'winter'];
const MEAL_KEYS = ['breakfast', 'lunch', 'dessert', 'dinner', 'drink'];
const CATEGORY_KEYS = ['all', 'breakfast', 'lunch', 'dessert', 'dinner', 'drink', 'fav'];

const LANGS = ['en', 'de', 'ru'];
let LANG = getLang();

// Data lives in four season files and arrives in two steps: the current season
// first (so the day paints), the other three in the background.
let RECIPES = {};
let MENU = null;
let ALL_READY = false;

// Names of seasons, meals and days in the current language
const seasonName = k => t('season_' + k);
const mealName = k => t('meal_' + k);
const dayWord = n => `${t('day')} ${n}`;
const catName = k => (['breakfast', 'lunch', 'dessert', 'dinner'].includes(k) ? mealName(k) : t('cat_' + k));

const NOW = new Date();
function seasonByDate(d) {
  const m = d.getMonth();
  if (m === 11 || m <= 1) return "winter";
  if (m <= 4) return "spring";
  if (m <= 7) return "summer";
  return "autumn";
}
const TODAY = { season: seasonByDate(NOW), day: NOW.getDate() };
let state = { view: "day", season: TODAY.season, day: TODAY.day };

// Portal storage: IndexedDB from /shared/store.js, one record per choice.
// A favourite added on the phone and one added on the laptop can never
// overwrite each other — sync merges record by record, and a record that is
// switched off becomes a tombstone so the removal travels too.
let store = null;
let auth = null;
let drive = null;

const FAV_ID = rid => `fav-${rid}`;
const SHOP_ID = rid => `shop-${rid}`;
const DONE_ID = key => `done-${hash32(key)}`;   // ASCII id: it becomes a file name in Drive

function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

let FAV = new Set();
let SHOP = new Set();
const CHECKED = new Set();   // отмеченные ингредиенты
let DONE = new Set();        // купленные продукты
let PORTIONS = 2;            // рецепты рассчитаны на 2 порции
let PICK_RID = null;
let searchQuery = "";
let category = "all";
let drinkFilter = "all";     // горячие / холодные / алкогольные
let pantryText = "";         // продукты, которые есть дома
let CATALOG = null;

// One write at a time: a burst of taps must not race the same record file.
let chain = Promise.resolve();

function queue(task) {
  chain = chain.then(task).catch(err => console.warn('[recipes]', err));
  return chain;
}

function syncFailed(err) {
  toast(describeError(err, t), { type: 'error' });
}

function saveRecord(record) {
  if (!store) return Promise.resolve(null);      // no IndexedDB: работать можно, помнить — нет
  return queue(async () => {
    const saved = await store.save(record);   // правка существующей записи двигает updatedAt
    if (auth?.getToken()) await drive.push(saved).catch(syncFailed);
    return saved;
  });
}

function dropRecord(id) {
  if (!store) return Promise.resolve(null);
  return queue(async () => {
    const tomb = await store.del(id);
    if (auth?.getToken()) await drive.remove(id, tomb.updatedAt).catch(syncFailed);
    return tomb;
  });
}

// Everything the app remembers, read back from the local store.
async function hydrate() {
  const items = await store.live();
  FAV = new Set(items.filter(x => x.type === 'fav').map(x => x.rid));
  SHOP = new Set(items.filter(x => x.type === 'shop').map(x => x.rid));
  DONE = new Set(items.filter(x => x.type === 'done').map(x => x.key));
  const pref = items.find(x => x.type === 'pref' && x.key === 'portions');
  if (pref?.value) PORTIONS = pref.value;
}

const app = document.getElementById("app");
const seasonNav = document.getElementById("seasons");

// ===== Расписание: какие блюда на день =====
function dayItems(season, day) {
  const menu = MENU?.[season];
  if (!menu) return [];
  return MEAL_KEYS.map(meal => ({ rid: menu[meal][day - 1], season })).filter(it => it.rid);
}

// Каталог: все рецепты и дни, на которых они встречаются
function buildCatalog() {
  if (CATALOG) return CATALOG;
  const items = {};
  for (const rid of Object.keys(RECIPES)) items[rid] = { rid, season: RECIPES[rid].season, places: [] };
  for (const sk of SEASON_KEYS) {
    for (let d = 1; d <= 31; d++) {
      for (const it of dayItems(sk, d)) items[it.rid].places.push({ season: sk, day: d });
    }
  }
  CATALOG = Object.values(items);
  return CATALOG;
}

// Текст рецепта на текущем языке
function L(rid) { return RECIPES[rid][LANG] || RECIPES[rid].ru; }

// ===== Вспомогательные функции =====
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function norm(s) { return String(s).toLowerCase().replace(/ё/g, "е"); }

function highlight(text, q) {
  const i = norm(text).indexOf(q);
  if (!q || i < 0) return esc(text);
  return esc(text.slice(0, i)) + "<mark>" + esc(text.slice(i, i + q.length)) + "</mark>" + esc(text.slice(i + q.length));
}

function labelHtml(item) {
  const r = RECIPES[item.rid];
  const icon = item.season ? `<span class="season-ico">${SEASON_ICON[item.season]}</span>` : "";
  const tags = (r.tags || []).map(k => t("tag_" + k)).join(", ");
  return icon + esc(mealName(r.meal) + (tags ? ` · ${tags}` : ""));
}

// Количества: «Продукт — 2 шт.» и пересчёт порций
function parseQty(s) {
  const m = s.trim().match(/^(\d+(?:[.,]\d+)?(?:\/\d+)?)\s*(.*)$/);
  if (!m) return null;
  const v = m[1].includes("/")
    ? Number(m[1].split("/")[0]) / Number(m[1].split("/")[1])
    : Number(m[1].replace(",", "."));
  return { qty: v, unit: m[2].trim() };
}
function splitIng(text) {
  const d = text.indexOf(" — ");
  if (d < 0) return null;
  const q = parseQty(text.slice(d + 3));
  if (!q) return null;
  return { name: text.slice(0, d).trim(), qty: q.qty, unit: q.unit };
}
function fmt(n) {
  const r = Math.round(n * 10) / 10;
  return String(r).replace(".", ",");
}
function scaleIngredient(text) {
  if (PORTIONS === 2) return text;
  const p = splitIng(text);
  if (!p) return text;
  return `${p.name} — ${fmt(p.qty * PORTIONS / 2)}${p.unit ? " " + p.unit : ""}`;
}

// Список покупок: одинаковые продукты складываются
function shopRows() {
  const rows = new Map();
  const extra = new Set();
  for (const rid of SHOP) {
    for (const ing of L(rid).ingredients) {
      const p = splitIng(ing);
      if (!p) { extra.add(ing.trim()); continue; }
      const key = `${p.name.toLowerCase()}|${p.unit.toLowerCase()}`;
      const r = rows.get(key) || { key, name: p.name, unit: p.unit, qty: 0 };
      r.qty += p.qty;
      rows.set(key, r);
    }
  }
  return {
    rows: [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, LANG)),
    extra: [...extra].sort((a, b) => a.localeCompare(b, LANG))
  };
}

function shopText() {
  const { rows, extra } = shopRows();
  const lines = [t("shopTitle")];
  rows.forEach(r => lines.push(`- ${r.name}: ${fmt(r.qty * PORTIONS / 2)}${r.unit ? " " + r.unit : ""}`));
  extra.forEach(x => lines.push(`- ${x}`));
  return lines.join("\n");
}

function dayText() {
  const lines = [`${t("day")} ${state.day} · ${seasonName(state.season)}`];
  dayItems(state.season, state.day).forEach(i => lines.push(`${mealName(RECIPES[i.rid].meal)}: ${L(i.rid).name}`));
  return lines.join("\n");
}

async function shareOrCopy(btn, title, text) {
  const original = btn.innerHTML;
  try {
    if (navigator.share) { await navigator.share({ title, text }); return; }
  } catch (e) { return; }
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = t("copied");
  } catch (e) {
    btn.textContent = t("failed");
  }
  setTimeout(() => { btn.innerHTML = original; }, 1600);
}

// ===== Подбор по продуктам =====
function pantryStem(tok) { return tok.slice(0, Math.max(3, tok.length - 2)); }

function pantrySuggest(pool, text) {
  const toks = [...new Set(norm(text).split(/[\s,;]+/).filter(Boolean))];
  if (!toks.length) return [];
  const stems = toks.map(pantryStem);
  const out = [];
  for (const c of pool) {
    const items = L(c.rid).ingredients.map(x => x.split(" — ")[0]);
    const names = items.map(x => norm(x));
    const score = stems.filter(st => names.some(n => n.includes(st))).length;
    if (!score) continue;
    const missing = items.filter((orig, i) => {
      const n = names[i];
      if (/соль|перец|salz|pfeffer/.test(n)) return false;   // соль и перец обычно есть дома
      return !stems.some(st => n.includes(st));
    });
    out.push({ c, score, missing });
  }
  return out.sort((a, b) => b.score - a.score || a.missing.length - b.missing.length);
}

function pantryResults() {
  const res = pantrySuggest(poolFor(category), pantryText);
  if (!res.length) return `<p class="subtitle">${t("pantryNone")}</p>`;
  return `<p class="subtitle">${t("pantryFound", { n: res.length })}</p>` + res.map(r =>
    `<p class="pantry-note">${r.missing.length ? `${t("pantryMissing")}: ${r.missing.map(esc).join(", ")}` : t("pantryAll")}</p>` + card(r.c)
  ).join("");
}

// ===== Вывод =====
function placeChips(item) {
  return item.places.map(p => {
    const d = dayWord(p.day);
    return `<button class="chip icon-chip" data-go-season="${p.season}" data-go-day="${p.day}" aria-label="${seasonName(p.season)}, ${d}" title="${seasonName(p.season)}, ${d}"><span class="season-ico">${SEASON_ICON[p.season]}</span><span>${d}</span></button>`;
  }).join("");
}

// Одна карточка рецепта: используется в дне, поиске, «Все» и подборке
function card(item, q = "") {
  const rid = item.rid;
  const r = L(rid);
  const isFav = FAV.has(rid);
  const inList = SHOP.has(rid);
  const photo = `<img class="meal-photo" src="photos/${RECIPES[rid].season}/${rid}.webp" width="800" height="800" alt="" loading="lazy" decoding="async">`;
  return `
    <article class="meal" data-theme="${item.season || ""}">
      <div class="meal-img" role="img" aria-label="${esc(r.name)}">
        ${photo}
        <span class="meal-label">${labelHtml(item)}</span>
      </div>
      <div class="meal-body">
        <div class="card-head">
          <h3>${highlight(r.name, q)}</h3>
          <div class="card-actions">
            <button class="icon-btn fav" data-fav="${rid}" aria-pressed="${isFav}" aria-label="${t("fav")}" title="${t("fav")}">${ICON_HEART}</button>
            <button class="icon-btn shop-add" data-shop="${rid}" aria-pressed="${inList}" aria-label="${t("shopAdd")}" title="${t("shopAdd")}">${ICON_CART(inList)}</button>
          </div>
        </div>
        <h4>${t("ingredientsH", { n: PORTIONS })}</h4>
        <ul>${r.ingredients.map((x, i) => {
          const key = `${rid}|${i}`;
          const on = CHECKED.has(key);
          return `<li class="${on ? "done" : ""}"><label><input type="checkbox" data-check="${key}" ${on ? "checked" : ""}> <span>${highlight(scaleIngredient(x), q)}</span></label></li>`;
        }).join("")}</ul>
        <h4>${t("howTo")}</h4>
        <p>${esc(r.steps)}</p>
        ${item.places ? `<h4>${t("where")}</h4><div>${placeChips(item)}</div>` : ""}
      </div>
    </article>`;
}

function renderSeasonNav() {
  const seasons = SEASON_KEYS.map(key =>
    `<button class="season-btn" data-season="${key}" aria-current="${state.view === "day" && key === state.season}">${SEASON_ICON[key]}<span>${seasonName(key)}</span></button>`
  ).join("");
  const all = `<button class="season-btn" data-view="all" aria-current="${state.view === "all" && category !== "fav"}">${ICON_GRID}<span>${t("allTab")}</span></button>`;
  // Избранное — рядом с сезонами, а не среди завтраков и обедов.
  const fav = `<button class="season-btn season-btn--fav" data-cat="fav" aria-pressed="${state.view === "all" && category === "fav"}">${ICON_HEART}<span>${t("cat_fav")}</span></button>`;
  seasonNav.innerHTML = seasons + all + fav;
}

function renderDayBar() {
  const bar = document.getElementById("daybar");
  bar.hidden = state.view !== "day" || searchQuery.trim() !== "";
  bar.innerHTML = Array.from({ length: 31 }, (_, i) => i + 1).map(d =>
    `<button data-day="${d}" aria-label="${dayWord(d)}" aria-current="${d === state.day}">${d}</button>`
  ).join("");
}

// Текущий день в полосе дней всегда виден (прокрутка только по горизонтали)
function scrollDayIntoView() {
  const bar = document.getElementById("daybar");
  const cur = bar && bar.querySelector('[aria-current="true"]');
  if (!cur || bar.scrollWidth <= bar.clientWidth) return;
  bar.scrollLeft = cur.offsetLeft - bar.clientWidth / 2 + cur.offsetWidth / 2;
}

function renderDayPage() {
  const day = state.day;
  const isToday = state.season === TODAY.season && day === TODAY.day;
  const items = dayItems(state.season, day);
  app.innerHTML = `
    <section class="hero">
      <div class="hero-num" aria-hidden="true">${day}</div>
      <div class="hero-text">
        <p class="eyebrow"><span class="season-ico">${SEASON_ICON[state.season]}</span>${seasonName(state.season)}${isToday ? `<span class="today">${t("todayBadge")}</span>` : ""}</p>
        <h2>${dayWord(day)}</h2>
        <p class="hero-sub">${items.map(it => esc(L(it.rid).name)).join(" · ")}</p>
      </div>
    </section>
    <div class="day-actions">
      <div class="seg" role="group" aria-label="${t("portionsAria")}">
        ${[2, 4, 6].map(n => `<button data-portions="${n}" aria-pressed="${PORTIONS === n}" aria-label="${t("portions", { n })}" title="${t("portions", { n })}">${n}<span class="person-ico">${ICON_PERSON}</span></button>`).join("")}
      </div>
      <div class="day-tools">
        <button class="chip" data-day-shop="day">${t("dayToList")}</button>
        <button class="chip icon-only" data-share="day" aria-label="${t("share")}" title="${t("share")}">${ICON_SHARE}</button>
      </div>
    </div>
    ${items.length ? items.map(it => card(it)).join("") : `<p class="empty">${t("soon")}</p>`}`;
}

function drinkMatches(c, f) {
  return f === "all" || (RECIPES[c.rid].tags || []).includes(f);
}

function poolFor(cat) {
  const all = buildCatalog();
  if (cat === "all") return all;
  if (cat === "fav") return all.filter(c => FAV.has(c.rid));
  if (cat === "drink") return all.filter(c => RECIPES[c.rid].meal === "drink" && drinkMatches(c, drinkFilter));
  return all.filter(c => RECIPES[c.rid].meal === cat);
}

function pickRandom() {
  const pool = poolFor(category);
  if (!pool.length) return;
  PICK_RID = pool[Math.floor(Math.random() * pool.length)].rid;
}

function searchResults(q, pool = buildCatalog()) {
  return pool.filter(c => LANGS.some(lang => {
    const r = RECIPES[c.rid][lang];
    if (!r) return false;
    return norm(r.name).includes(q) || (r.ingredients || []).some(x => norm(x).includes(q));
  }));
}

function renderSearch() {
  const q = norm(searchQuery.trim());
  const fav = category === "fav";
  const res = searchResults(q, fav ? poolFor("fav") : buildCatalog());
  app.innerHTML = `
    <p class="subtitle">${res.length
      ? t(fav ? "foundInFav" : "found", { n: res.length })
      : t(fav ? "notFoundInFav" : "notFound")}</p>
    ${res.map(c => card(c, q)).join("")}`;
}

// Обычный список рецептов текущей категории
function sectionsHtml(pool) {
  const groups = category === "all" ? CATEGORY_KEYS.filter(k => k !== "all" && k !== "fav") : [category];
  let sections = groups.map(g => {
    const list = pool.filter(c => g === "fav" || RECIPES[c.rid].meal === g)
      .slice().sort((a, b) => L(a.rid).name.localeCompare(L(b.rid).name, LANG));
    if (!list.length) return "";
    return `<h2 class="cat-title">${catName(g)}<span>${list.length}</span></h2>` + list.map(c => card(c)).join("");
  }).join("");
  if (category === "fav" && !pool.length) sections = `<p class="empty">${t("favEmpty")}</p>`;
  if (category === "drink" && !pool.length) sections = `<p class="empty">${t("drinkEmpty")}</p>`;
  return sections;
}

function renderAll() {
  const pool = poolFor(category);

  // Избранное — это личный список, а не раздел каталога: фильтры категорий и
  // подбор по продуктам здесь только мешают. Только сердечки и есть.
  if (category === "fav") {
    app.innerHTML = `
      <h2 class="page-title">${t("cat_fav")}</h2>
      <p class="subtitle">${t("favSub")}</p>
      ${sectionsHtml(pool)}`;
    return;
  }

  const filters = `<div class="filters" role="group" aria-label="${t("allRecipes")}">${CATEGORY_KEYS.filter(k => k !== "fav").map(k =>
    `<button class="chip" data-cat="${k}" aria-pressed="${k === category}"><span>${catName(k)}</span></button>`).join("")}
    <button class="chip icon-chip" data-random="1">${ICON_DICE}<span>${t("random")}</span></button></div>`;
  const drinkFilters = category === "drink" ? `<div class="filters sub" role="group" aria-label="${t("cat_drink")}">${
    ["all", "hot", "cold", "alc"].map(f =>
      `<button class="chip" data-dfilter="${f}" aria-pressed="${drinkFilter === f}">${t("df_" + f)}</button>`).join("")}</div>` : "";
  const pantry = `<div class="pantry"><input id="pantry" type="search" value="${esc(pantryText)}" placeholder="${t("pantryPlaceholder")}" aria-label="${t("pantryLabel")}"><button type="button" class="search-clear" id="pantry-clear" ${pantryText.trim() ? "" : "hidden"} aria-label="${t("searchClear")}" title="${t("searchClear")}">${ICON_CLEAR}</button></div>`;
  const pick = PICK_RID ? buildCatalog().find(c => c.rid === PICK_RID) : null;
  const pickHtml = pick ? `<h2 class="cat-title">${t("pickTitle")}</h2>${card(pick)}` : "";
  app.innerHTML = `
    <h2 class="page-title">${t("allRecipes")}</h2>
    <p class="subtitle">${t("allSub")}</p>
    ${filters}
    ${drinkFilters}
    ${pantry}
    ${pickHtml}
    <div id="pantry-results">${pantryText.trim() ? pantryResults() : sectionsHtml(pool)}</div>`;
}

function renderShop() {
  const { rows, extra } = shopRows();
  const recipes = [...SHOP].filter(rid => RECIPES[rid]);
  app.innerHTML = `
    <h2 class="page-title">${t("shopTitle")}</h2>
    <p class="subtitle">${SHOP.size ? t("shopCount", { n: SHOP.size }) : t("shopEmpty")}</p>
    ${SHOP.size ? `<div class="shop-actions">
      <button class="chip icon-only" data-share="shop" aria-label="${t("share")}" title="${t("share")}">${ICON_SHARE}</button>
      <button class="chip icon-chip" data-shop-clear="1">${ICON_TRASH}<span>${t("clearList")}</span></button>
    </div>` : ""}
    ${recipes.length ? `<h4 class="block-title">${t("recipesH")}</h4>
    <div class="shop-cards">${recipes.map(rid => `<div class="shop-card" data-theme="${RECIPES[rid].season || ""}">
      <div class="shop-card-text">
        <span class="shop-card-name">${esc(L(rid).name)}</span>
        <span class="muted">${labelHtml({ rid, season: RECIPES[rid].season })}</span>
      </div>
      <button class="icon-btn remove" data-shop="${rid}" aria-label="${t("shopRemove")}" title="${t("shopRemove")}">${ICON_TRASH}</button>
    </div>`).join("")}</div>` : ""}
    ${rows.length ? `<h4 class="block-title">${t("productsH")}</h4>
    <ul class="plain">${rows.map(r => `<li><label class="buy ${DONE.has(r.key) ? "done" : ""}">
      <input type="checkbox" data-buy="${esc(r.key)}" ${DONE.has(r.key) ? "checked" : ""}>
      <span>${esc(r.name)}</span>
      <span class="qty">${fmt(r.qty * PORTIONS / 2)}${r.unit ? " " + esc(r.unit) : ""}</span></label></li>`).join("")}</ul>` : ""}
    ${extra.length ? `<h4 class="block-title">${t("extraH")}</h4>
    <ul class="plain">${extra.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}`;
}

function updateCount() {
  const c = document.getElementById("shopcount");
  c.textContent = SHOP.size;
  c.hidden = SHOP.size === 0;
}

// Статические тексты шапки и подписи для доступности
function applyStatic() {
  document.documentElement.lang = LANG;
  document.title = `${t("logo")} · Creative Universe`;
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-aria]").forEach(el => el.setAttribute("aria-label", t(el.dataset.i18nAria)));
  document.querySelectorAll("[data-i18n-title]").forEach(el => el.setAttribute("title", t(el.dataset.i18nTitle)));
  const search = document.getElementById("search");
  search.setAttribute("placeholder", t("search"));
  search.setAttribute("aria-label", t("searchAria"));
  const clearBtn = document.getElementById("search-clear");
  clearBtn.innerHTML = ICON_CLEAR;
  clearBtn.setAttribute("aria-label", t("searchClear"));
  clearBtn.title = t("searchClear");
  const pantryClear = document.getElementById("pantry-clear");
  if (pantryClear) {
    pantryClear.innerHTML = ICON_CLEAR;
    pantryClear.setAttribute("aria-label", t("searchClear"));
    pantryClear.title = t("searchClear");
  }
  seasonNav.setAttribute("aria-label", t("seasonsAria"));
  document.getElementById("daybar").setAttribute("aria-label", t("daysAria"));
  window.PortalShell?.setLang?.(LANG);
  document.getElementById("cartbtn").innerHTML = ICON_CART(false) + '<span class="badge" id="shopcount" hidden>0</span>';
  paintAuth();
}

// Цвет системной панели браузера/телефона: шапка ставит [data-theme], приложение
// подхватывает его и на старте, и после нажатия на кнопку темы в шапке.
function syncThemeColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  meta.content = dark ? '#0d0d0d' : '#f4f4f2';
}

function render(keep) {
  const field = document.getElementById("search");
  if (field) {
    const ph = category === "fav" ? t("searchInFav") : t("search");
    field.setAttribute("placeholder", ph);
  }
  document.body.dataset.season = (state.view === "all" || state.view === "shop" || searchQuery.trim()) ? "neutral" : state.season;
  renderSeasonNav();
  renderDayBar();
  scrollDayIntoView();
  updateCount();
  if (!ALL_READY && (searchQuery.trim() || state.view === "all")) {
    app.innerHTML = `<p class="empty">${t("loading")}</p>`;
    if (!keep) window.scrollTo(0, 0);
    return;
  }
  if (searchQuery.trim()) renderSearch();
  else if (state.view === "shop") renderShop();
  else if (state.view === "all") renderAll();
  else renderDayPage();
  if (!keep) window.scrollTo(0, 0);
}

function clearSearch() {
  searchQuery = "";
  document.getElementById("search").value = "";
  document.getElementById("search-clear").hidden = true;
}

// ===== Обработка нажатий =====
// Запасное фото, если фото рецепта не загрузилось (замена inline-обработчику onerror)
document.addEventListener("error", e => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.classList.contains("meal-photo") && !img.dataset.fallback) {
    img.dataset.fallback = "1";
    img.src = "photos/default.webp";
  }
}, true);

document.addEventListener("click", e => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const d = btn.dataset;

  if (btn.id === "search-clear") {
    clearSearch();
    render();
    document.getElementById("search").focus();
    return;
  }

  if (btn.id === "pantry-clear") {
    pantryText = "";
    const field = document.getElementById("pantry");
    if (field) { field.value = ""; field.focus(); }
    btn.hidden = true;
    const box = document.getElementById("pantry-results");
    if (box) box.innerHTML = sectionsHtml(poolFor(category));
    return;
  }

  if (d.today) {
    clearSearch();
    category = "all";
    state = { view: "day", season: TODAY.season, day: TODAY.day };
    render();
    return;
  }


  if (d.fav) {
    const rid = d.fav;
    if (FAV.has(rid)) {
      FAV.delete(rid);
      dropRecord(FAV_ID(rid));
    } else {
      FAV.add(rid);
      saveRecord({ id: FAV_ID(rid), type: "fav", rid });
    }
    toast(t(FAV.has(rid) ? "favAdded" : "favRemoved"));
    if (state.view === "all" && category === "fav") { render(true); return; }
    document.querySelectorAll(`[data-fav="${rid}"]`).forEach(b => b.setAttribute("aria-pressed", String(FAV.has(rid))));
    return;
  }

  if (d.shop) {
    const rid = d.shop;
    if (SHOP.has(rid)) {
      SHOP.delete(rid);
      dropRecord(SHOP_ID(rid));
    } else {
      SHOP.add(rid);
      saveRecord({ id: SHOP_ID(rid), type: "shop", rid });
    }
    toast(t(SHOP.has(rid) ? "shopAdded" : "shopRemoved"));
    if (state.view === "shop") { render(true); return; }
    document.querySelectorAll(`[data-shop="${rid}"]`).forEach(b => {
      const on = SHOP.has(rid);
      b.setAttribute("aria-pressed", String(on));
      b.innerHTML = ICON_CART(on);
    });
    updateCount();
    return;
  }

  if (d.portions) {
    PORTIONS = Number(d.portions);
    saveRecord({ id: "pref-portions", type: "pref", key: "portions", value: PORTIONS });
    render(true);
    return;
  }

  if (d.dayShop) {
    let n = 0;
    for (const it of dayItems(state.season, state.day)) {
      if (SHOP.has(it.rid)) continue;
      SHOP.add(it.rid);
      saveRecord({ id: SHOP_ID(it.rid), type: "shop", rid: it.rid });
      n += 1;
    }
    updateCount();
    btn.textContent = t("added");
    if (n) toast(t("dayShopDone", { n }));
    return;
  }

  if (d.share) {
    if (d.share === "shop") shareOrCopy(btn, t("shopTitle"), shopText());
    else shareOrCopy(btn, t("dayShare", { n: state.day, s: seasonName(state.season) }), dayText());
    return;
  }

  if (d.shopClear) {
    for (const rid of [...SHOP]) dropRecord(SHOP_ID(rid));
    for (const row of shopRows().rows) dropRecord(DONE_ID(row.key));
    SHOP.clear(); DONE.clear();
    render(true);
    toast(t("listCleared"));
    return;
  }

  if (d.random) { pickRandom(); render(true); return; }

  if (d.dfilter) { drinkFilter = d.dfilter; PICK_RID = null; render(); return; }

  // Категория — тоггл: повторное нажатие на активную возвращает «Все».
  if (d.cat) {
    category = category === d.cat && d.cat !== "all" ? "all" : d.cat;
    drinkFilter = "all";
    PICK_RID = null;
    if (state.view !== "all" || searchQuery.trim()) { clearSearch(); state.view = "all"; }
    render();
    return;
  }

  if (d.goDay) {
    clearSearch();
    state = { view: "day", season: d.goSeason, day: Number(d.goDay) };
    render();
    return;
  }

  if (d.view) {
    clearSearch();
    state.view = d.view;
    if (d.view === "all") { category = "all"; drinkFilter = "all"; }
    render();
    return;
  }

  if (d.season) {
    clearSearch();
    category = "all";
    drinkFilter = "all";
    // Текущий сезон открывается на сегодняшнем дне, остальные — с 1 дня
    state = { view: "day", season: d.season, day: d.season === TODAY.season ? TODAY.day : 1 };
    render();
    return;
  }

  if (d.day) { clearSearch(); state.view = "day"; state.day = Number(d.day); render(); }
});

// Галочки ингредиентов и купленные продукты
document.addEventListener("change", e => {
  const el = e.target;
  if (el.matches("input[data-check]")) {
    if (el.checked) CHECKED.add(el.dataset.check); else CHECKED.delete(el.dataset.check);
    el.closest("li").classList.toggle("done", el.checked);
  }
  if (el.matches("input[data-buy]")) {
    const key = el.dataset.buy;
    if (el.checked) {
      DONE.add(key);
      saveRecord({ id: DONE_ID(key), type: "done", key });
    } else {
      DONE.delete(key);
      dropRecord(DONE_ID(key));
    }
    el.closest("label").classList.toggle("done", el.checked);
  }
});

// Поиск по названию и ингредиентам
document.getElementById("search").addEventListener("input", e => {
  searchQuery = e.target.value;
  document.getElementById("search-clear").hidden = !searchQuery;
  render();
});

// Подбор по продуктам: обновляем только результаты, чтобы поле не теряло фокус
document.addEventListener("input", e => {
  if (e.target.id !== "pantry") return;
  pantryText = e.target.value;
  const clear = document.getElementById("pantry-clear");
  if (clear) clear.hidden = !pantryText.trim();
  const box = document.getElementById("pantry-results");
  if (box) box.innerHTML = pantryText.trim() ? pantryResults() : sectionsHtml(poolFor(category));
});

// ===== Запуск =====

// Язык приходит из общей шапки: она рисует EN/DE/RU, приложение отвечает.
document.addEventListener("portal:lang", e => {
  const next = e.detail?.lang;
  if (!LANGS.includes(next) || next === LANG) return;
  LANG = next;
  setLangData(LANG);            // /shared/i18n.js запоминает выбор сам
  applyStatic();
  render(true);
});

// The portal header is shared: all apps, app title, languages, sign-in, theme.
function mountShell() {
  const shell = window.PortalShell;
  if (!shell) { setTimeout(mountShell, 40); return; }
  shell.mount({
    appId: APP.id,
    title: APP.title,
    showSignIn: true,
    langs: LANGS,
    lang: LANG,
  });
  paintAuth();
}

// The header shows one button: sign in, or sync when already signed in.
function paintAuth() {
  const shell = window.PortalShell;
  if (!shell) return;
  shell.setLabels({
    signIn: t('driveIn'), signedIn: t('driveSync'), signOut: t('driveOut'),
    menu: t('allApps'), theme: t('themeTitle'), language: t('langAria'),
  });
  shell.setSignedIn(!!auth?.getToken());
}

/* ---------- Google Drive ---------- */

// Одна плашка «Синхронизация…» на весь портал (/shared/ui.js): подпись берём из
// словаря при каждом показе — язык мог смениться.
let syncBox = null;
const notice = () => (syncBox ??= createSyncNotice({}));
const syncNotice = {
  set(busy) {
    const n = notice();
    n.label(t('syncing'));
    n.set(busy);
  },
};

async function startSync() {
  if (!store || !auth || !drive) {
    toast(t('storageOff'), { type: 'error' });
    return;
  }
  try {
    let signedIn = false;
    if (!auth.getToken()) {
      const res = await auth.signIn();
      signedIn = true;
      const me = res?.account;
      if (me?.sub) {
        const known = await store.accountId();
        if (known && known !== me.sub) {
          // Данные на этом устройстве были под другим аккаунтом: не смешиваем молча.
          const ok = await confirmDialog({
            title: t('accTitle'),
            message: t('accMismatch', { email: me.email || me.sub }),
            confirmText: t('accUpload'),
            cancelText: t('cancel'),
          });
          if (!ok) { auth.signOut(); paintAuth(); return; }
        }
        await store.setAccountId(me.sub);
      }
    }
    paintAuth();
    if (signedIn) toast(t('driveInDone'));
    const res = await drive.sync();
    await hydrate();
    CATALOG = null;
    render(true);
    toast(syncSummary(res, t));
  } catch (err) {
    if (err?.name === 'AuthExpiredError') auth.invalidate();
    paintAuth();
    syncFailed(err);
  }
}

function signOut() {
  auth?.signOut();
  paintAuth();
  toast(t('signedOut'));
}

document.addEventListener('portal:signin', () => { void startSync(); });
document.addEventListener('portal:signout', signOut);

/* Тихий возврат в Google на старте: браузер помнит согласие, окно не
   открывается. Без него вкладка на ноутбуке остаётся без токена и просто не
   узнаёт, что телефон уже что-то изменил. */
async function quietResume() {
  try {
    if (!auth?.getToken() && !(await auth?.trySilentSignIn?.())) return;
    paintAuth();
    await drive.sync();
  } catch (err) {
    console.warn('[recipes] quiet resume skipped', err);
  }
}

/* ---------- «сохраните свои данные» ---------- */

const syncStamp = ts => new Intl.DateTimeFormat(LANG, {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(ts));

async function welcomeNote() {
  try {
    const ts = await store?.lastSync?.();
    return ts ? t('lastSync', { when: syncStamp(ts) }) : t('neverSynced');
  } catch (e) {
    return '';
  }
}

// Подсказка про вход: показывается в каждый заход, пока человек не вошёл в Google.
// «Позже» просто закрывает окно — подсказка вернётся, это и есть напоминание.
async function maybeShowWelcome() {
  if (!store || auth?.getToken()) return;
  const go = await welcomeDialog({
    title: t('welcomeTitle'),
    text: t('welcomeText'),
    note: await welcomeNote(),
    confirmText: t('welcomeIn'),
    cancelText: t('welcomeLater'),
  });
  if (go) void startSync();
}
document.addEventListener('portal:theme', syncThemeColor);

async function boot() {
  mountShell();
  applyStatic();
  syncThemeColor();
  app.innerHTML = `<p class="empty">${t("loading")}</p>`;

  try {
    store = await createStore({ appId: APP.id }).init();
    auth = createAuth({ onChange: paintAuth, t });
    drive = createDrive({
      appId: APP.id, getToken: auth.getToken, store, t, toast,
      onChange: status => syncNotice.set(!!status?.busy),
      // другая машина что-то изменила — перечитываем и перерисовываем
      onSynced: async () => { await hydrate(); CATALOG = null; render(true); },
    });
    await hydrate();
  } catch (err) {
    console.error('[recipes] storage is not available', err);
  }

  void quietResume();

  try {
    MENU = await loadMenu();
    Object.assign(RECIPES, await loadSeason(state.season));
    render();
    Object.assign(RECIPES, await loadAllSeasons());
    ALL_READY = true;
    CATALOG = null;
    render(true);
  } catch (err) {
    console.error(err);
    app.innerHTML = `<p class="empty">${t("failed")}</p>`;
  }

  // Подсказка про вход — после первой отрисовки: окно не висит над пустым экраном.
  void maybeShowWelcome();
}

boot();
