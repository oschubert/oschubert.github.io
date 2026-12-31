// Template app — каркас приложения портала.
// Скопировать папку, переименовать, поправить APP и словари. Всё остальное —
// работа общего слоя: хранилище, вход, Drive, шапка, тосты, диалоги, ошибки.
//
// Читать вместе с docs/CONTRACT.md: аудит проверяет ровно эти правила.

// Identity of the app: the folder name, the Drive folder and the launcher tile.
const APP = { id: 'template-app', title: 'Template app', accent: '#4f6fd8' };

import { t, getLang, setLang, applyStaticTexts, onLangChange } from './i18n.js';
import { createStore } from '/shared/store.js';
import { createAuth } from '/shared/auth.js';
import { createDrive } from '/shared/drive.js';
import { toast, confirmDialog, welcomeDialog, createSyncNotice } from '/shared/ui.js';
import { describeError, syncSummary } from '/shared/errors.js';

const $ = id => document.getElementById(id);

let store = null;
let auth = null;
let drive = null;
let items = [];

/* ---------- шапка ---------- */

function paintShell() {
  const shell = window.PortalShell;
  if (!shell) return;
  shell.setLabels({
    signIn: t('driveIn'), signedIn: t('driveSync'), signOut: t('driveOut'),
    menu: t('allApps'), theme: t('themeTitle'), language: t('langLabel'),
  });
  shell.setSignedIn(!!auth?.getToken());
  shell.setLang(getLang());
}

function mountShell() {
  const shell = window.PortalShell;
  if (!shell) { setTimeout(mountShell, 40); return; }     // shell.js грузится как defer
  shell.mount({
    appId: APP.id, title: APP.title, showSignIn: true,
    langs: ['en', 'de', 'ru'], lang: getLang(),      // переключатель языка живёт в шапке
  });
  paintShell();
}

// Язык приходит из общей шапки: она рисует EN/DE/RU, приложение отвечает.
// Перерисовку после смены языка делает onLangChange в boot().
document.addEventListener('portal:lang', e => {
  if (e.detail?.lang) setLang(e.detail.lang);
});

/* ---------- данные ---------- */

// Одна запись — это объект с id и updatedAt. Удаление — надгробие,
// иначе запись вернётся с другого устройства при следующем синке.
function newRecord(text) {
  const now = Date.now();
  return { id: `it-${now}-${Math.random().toString(36).slice(2, 7)}`, text, updatedAt: now };
}

async function load() {
  items = (await store.live()).sort((a, b) => b.updatedAt - a.updatedAt);
  render();
}

function render() {
  const list = $('list');
  $('empty').hidden = items.length > 0;
  list.replaceChildren(...items.map(item => {
    const li = document.createElement('li');
    li.className = 'item';
    const text = document.createElement('span');
    text.className = 'item__text';
    text.textContent = item.text;
    const del = document.createElement('button');
    del.className = 'item__del';
    del.type = 'button';
    del.textContent = '×';
    del.setAttribute('aria-label', `${t('remove')}: ${item.text}`);
    del.addEventListener('click', () => remove(item));
    li.append(text, del);
    return li;
  }));
}

let syncBox = null;
const notice = () => (syncBox ??= createSyncNotice({}));
const syncNotice = {
  set(busy) {
    const n = notice();
    n.label(t('syncing'));
    n.set(busy);
  },
};

async function syncQuietly(task) {
  if (!auth?.getToken()) return;                 // без входа всё остаётся локальным
  try {
    await task();
  } catch (err) {
    if (err?.name === 'AuthExpiredError') { auth.invalidate(); paintShell(); }
    toast(describeError(err, t), { type: 'error' });
  }
}

async function add(text) {
  const record = newRecord(text);
  await store.save(record);      // новая запись или правка — часы двигаются
  items = [record, ...items];
  render();
  // каждое изменение состояния подтверждаем словами: молчаливая кнопка
  // выглядит как «не нажалось»
  toast(t('added'));
  await syncQuietly(() => drive.push(record));
}

async function remove(item) {
  const ok = await confirmDialog({
    message: t('removeAsk'),
    confirmText: t('yes'),
    cancelText: t('no'),
  });
  if (!ok) return;
  const tomb = { id: item.id, deleted: true, updatedAt: Date.now() };
  await store.put(tomb);
  items = items.filter(x => x.id !== item.id);
  render();
  toast(t('removed'));
  await syncQuietly(() => drive.remove(item.id, tomb.updatedAt));
}

/* ---------- вход и синк ---------- */

async function signIn() {
  try {
    const res = await auth.signIn();
    if (res?.account?.sub) await store.setAccountId(res.account.sub);
    paintShell();
    toast(t('driveInDone'));
    await runSync();
  } catch (err) {
    toast(describeError(err, t), { type: 'error' });
  }
}

async function runSync() {
  try {
    const res = await drive.sync();
    await load();
    toast(syncSummary(res, t));
  } catch (err) {
    if (err?.name === 'AuthExpiredError') auth.invalidate();
    paintShell();
    toast(describeError(err, t), { type: 'error' });
  }
}

function signOut() {
  auth.signOut();
  paintShell();
  toast(t('signedOut'));
}

/* ---------- старт ---------- */

async function boot() {
  store = await createStore({ appId: APP.id }).init();
  auth = createAuth({ onChange: paintShell, t });
  drive = createDrive({
    appId: APP.id, getToken: auth.getToken, store, t, toast,
    // одна плашка «Синхронизация…» на весь портал: она живёт в /shared/ui.js,
    // приложение только сообщает, что обмен с Drive идёт
    onChange: status => syncNotice.set(!!status?.busy),
  });

  // шапка ничего не знает про токен: она только сообщает о нажатии
  document.addEventListener('portal:signin', signIn);
  document.addEventListener('portal:signout', signOut);
  onLangChange(() => { applyStaticTexts(); paintShell(); render(); });

  $('form').addEventListener('submit', async e => {
    e.preventDefault();
    const field = $('field');
    const text = field.value.trim();
    if (!text) return;
    field.value = '';
    await add(text);
  });

  await load();
  mountShell();
  applyStaticTexts();
  void maybeWelcome();
}

/* Окно «сохраните свои данные» — общее (/shared/ui.js), приложение даёт только
   слова. Показывается в каждый заход, пока нет входа; «Позже» просто закрывает. */
async function maybeWelcome() {
  if (auth?.getToken()) return;
  let note = t('neverSynced');
  try {
    const ts = await store.lastSync?.();
    if (ts) note = t('lastSync', { when: new Date(ts).toLocaleString() });
  } catch (e) {}
  const go = await welcomeDialog({
    title: t('welcomeTitle'),
    text: t('welcomeText'),
    note,
    confirmText: t('welcomeIn'),
    cancelText: t('welcomeLater'),
  });
  if (go) await signIn();
}

boot().catch(err => {
  console.error(err);
  toast(describeError(err, t), { type: 'error' });
});
