// Cycle — календарь цикла на общем слое портала.
//
//   index: записи в /shared/store.js (IndexedDB), синк в Drive по кнопке,
//   языки и тема из общей шапки, уведомления и плашка — из /shared/ui.js.
//
// Порядок файла: константы и состояние -> хранилище -> отрисовка -> диалоги ->
// синхронизация -> шапка -> старт.

import { t, getLang, setLang, applyStaticTexts, onLangChange } from './i18n.js?v=4';
import {
  buildPlan, cycleDayInfo, averagePeriodDays, tipKind,
  dateKey, parseKey, isDateKey, clampInt, monthGrid,
} from './logic.js?v=2';
import { createStore } from '/shared/store.js';
import { createAuth } from '/shared/auth.js';
import { createDrive } from '/shared/drive.js';
import { toast, confirmDialog, welcomeDialog, createSyncNotice } from '/shared/ui.js';
import { describeError, syncSummary } from '/shared/errors.js';

const APP = { id: 'cycle-app', title: 'Цикл', accent: '#b0335e' };

const TAGS = ['cramps', 'headache', 'fatigue', 'bloating', 'mood', 'backache', 'nausea'];

// Ключи словаря плоские, поэтому соответствия держим таблицами: так видно, какие
// подписи есть у каждого состояния дня и у каждой метки.
const KIND_LABEL = {
  period: 'label_period', pred: 'label_pred', ov: 'label_ov', fert: 'label_fert', preg: 'label_preg',
};
const KIND_TIP = { period: 'tip_period', ov: 'tip_ov', fert: 'tip_fert', pms: 'tip_pms', preg: 'tip_preg' };
const TAG_KEY = {
  cramps: 'x_tag_cramps', headache: 'x_tag_headache', fatigue: 'x_tag_fatigue', bloating: 'x_tag_bloating',
  mood: 'x_tag_mood', backache: 'x_tag_backache', nausea: 'x_tag_nausea',
};
const TODAY = new Date();
const TODAY_KEY = dateKey(TODAY);

/* ---------- состояние ---------- */

const state = {
  periods: new Set(),          // 'YYYY-MM-DD'
  marks: {},                   // key -> { tags, sex, note }
  pregnancy: null,             // { start, end } | null
  settings: { cycleLength: 28, periodLength: 5 },
};

let plan = null;
let view = 'month';
let cursor = new Date(TODAY.getFullYear(), TODAY.getMonth(), 1);
let draft = null;               // день, который открыт в диалоге
let store = null;
let auth = null;
let drive = null;

const $ = sel => document.querySelector(sel);
const app = $('#app');
const cal = $('#cal');

/* ---------- хранилище ---------- */

const periodId = key => `period-${key}`;
const markId = key => `mark-${key}`;
const PREG_ID = 'pregnancy';
const SETTINGS_ID = 'settings';

// Действие человека пишется через save(): часы записи должны двигаться, иначе
// вторая машина считает правку старой.
async function saveRecord(record) {
  if (!store) return;
  const saved = await store.save(record);
  if (auth?.getToken()) await drive.push(saved).catch(err => toast(describeError(err, t), { type: 'error' }));
}

async function dropRecord(id) {
  if (!store) return;
  const tomb = await store.del(id);
  if (auth?.getToken()) await drive.remove(id, tomb.updatedAt).catch(err => toast(describeError(err, t), { type: 'error' }));
}

async function hydrate() {
  if (!store) return;
  state.periods = new Set();
  state.marks = {};
  state.pregnancy = null;
  state.settings = { cycleLength: 28, periodLength: 5 };
  for (const rec of await store.live()) {
    if (rec.type === 'period' && isDateKey(rec.date)) state.periods.add(rec.date);
    else if (rec.type === 'mark' && isDateKey(rec.date)) {
      state.marks[rec.date] = {
        tags: Array.isArray(rec.tags) ? rec.tags.filter(x => TAGS.includes(x)) : [],
        sex: !!rec.sex,
        note: typeof rec.note === 'string' ? rec.note : '',
      };
    } else if (rec.type === 'pregnancy' && isDateKey(rec.start)) {
      state.pregnancy = { start: rec.start, end: isDateKey(rec.end) ? rec.end : null };
    } else if (rec.type === 'settings') {
      state.settings = {
        cycleLength: clampInt(rec.cycleLength, 15, 60, 28),
        periodLength: clampInt(rec.periodLength, 1, 15, 5),
      };
    }
  }
}

/* ---------- отрисовка ---------- */

const fmtLong = key => parseKey(key).toLocaleDateString(getLang() === 'ru' ? 'ru-RU' : getLang() === 'de' ? 'de-DE' : 'en-US', { day: 'numeric', month: 'long' });
const fmtShort = key => parseKey(key).toLocaleDateString(getLang() === 'ru' ? 'ru-RU' : getLang() === 'de' ? 'de-DE' : 'en-US', { day: 'numeric', month: 'short' });
const fmtDate = date => date ? fmtLong(dateKey(date)) : '—';

// Диапазон одной строкой: «14–19 янв.» в одном месяце, иначе «28 дек. – 3 янв.».
function fmtRange(from, to) {
  if (!from || !to) return '—';
  const a = fmtShort(dateKey(from));
  const b = fmtShort(dateKey(to));
  const sameMonth = from.getMonth() === to.getMonth() && from.getFullYear() === to.getFullYear();
  return sameMonth ? `${from.getDate()}–${b}` : `${a} – ${b}`;
}

function dayButton(date) {
  const key = dateKey(date);
  const kind = plan.marks[key];
  const info = state.marks[key] || {};
  const hasNote = !!(info.note || (info.tags && info.tags.length));
  const classes = ['day'];
  if (kind) classes.push('mk-' + kind);
  if (key === TODAY_KEY) classes.push('today');
  if (isFuture(key)) classes.push('day--future');
  const parts = [fmtLong(key)];
  if (kind) parts.push(t(KIND_LABEL[kind]));
  if (info.sex) parts.push(t('x_sex'));
  if (hasNote) parts.push(t('hasNote'));
  if (isFuture(key)) parts.push(t('futureHint'));
  const label = parts.join(', ');
  const heart = info.sex ? '<i class="cy-heart" aria-hidden="true">♥</i>' : '';
  const dot = hasNote ? '<i class="cy-dot" aria-hidden="true"></i>' : '';
  return `<button type="button" class="${classes.join(' ')}" data-day="${key}" aria-label="${label}" title="${label}">${date.getDate()}${heart}${dot}</button>`;
}

function monthGridHtml(year, month, mini = false) {
  const { offset, count } = monthGrid(year, month);
  let html = '';
  for (let i = 0; i < offset; i++) html += '<div class="day day--empty"></div>';
  for (let d = 1; d <= count; d++) html += dayButton(new Date(year, month, d));
  return `<div class="cy-grid${mini ? ' cy-grid--mini' : ''}">${html}</div>`;
}

function kpiCard(label, value, opts = {}) {
  const cls = `cy-kpi${opts.wide ? ' cy-kpi--wide' : ''}${opts.quiet ? ' cy-kpi--quiet' : ''}`;
  const title = opts.title ? ` title="${opts.title}${opts.approx ? ' — ' + t('approx') : ''}"` : '';
  const mark = opts.approx && value !== '—' ? '<span class="cy-kpi__ap" aria-hidden="true">≈</span>' : '';
  return `<div class="${cls}"${title}>`
    + `<div class="cy-kpi__l">${label}</div>`
    + `<div class="cy-kpi__v">${mark}${value}</div></div>`;
}

function renderKpis() {
  const days = t('days');
  const none = t('noData');
  const avgP = averagePeriodDays([...state.periods]);

  if (plan.pregnant) {
    $('#kpis').innerHTML = kpiCard(t('stat_preg'), fmtLong(dateKey(plan.pregStart)), { wide: true })
      + kpiCard(t('stat_avg'), none, { quiet: true })
      + kpiCard(t('stat_avgP'), avgP ? `${avgP} ${days}` : none, { quiet: true });
    return;
  }

  $('#kpis').innerHTML = [
    kpiCard(t('fact_next'), plan.nextStart ? fmtShort(dateKey(plan.nextStart)) : '—',
      { approx: true, title: t('fact_next_full') }),
    kpiCard(t('fact_ov'), plan.nextOv ? fmtShort(dateKey(plan.nextOv)) : '—',
      { approx: true, title: t('fact_ov_full') }),
    kpiCard(t('fact_fert'), plan.fertileFrom ? fmtRange(plan.fertileFrom, plan.fertileTo) : '—',
      { approx: true, title: t('fact_fert_full') }),
    kpiCard(t('stat_avg'), plan.hasData ? `${plan.avg} ${days}` : none,
      { quiet: true, title: t('avgTitle') }),
    kpiCard(t('stat_avgP'), avgP ? `${avgP} ${days}` : none, { quiet: true }),
  ].join('');
}

function renderRing() {
  const { day, total } = cycleDayInfo(plan, TODAY_KEY);
  const frac = day && total ? Math.min(day / total, 1) * 100 : 0;
  const kind = plan.marks[TODAY_KEY];
  const phase = kind ? t(KIND_LABEL[kind]) : '';
  $('#cycRing').innerHTML = `
    <div class="cy-ring" role="img" aria-label="${t('stat_cycDay')}: ${day || '—'}" style="--p:${frac.toFixed(1)}">
      <div class="cy-ring__in"><b>${day || '—'}</b>${day ? `<span>/ ${total}</span>` : ''}</div>
    </div>
    <div class="cy-ring__info">
      <strong>${t('stat_cycDay')}</strong>
      <span>${day ? (phase || '—') : t('noData')}</span>
    </div>`;
}

function renderTip() {
  const kind = tipKind(TODAY_KEY, plan);
  $('#tipTitle').textContent = t('tipTitle');
  $('#tipText').textContent = kind ? t(KIND_TIP[kind]) : t('tip_calm');
}

function renderCalendar() {
  const months = t('months');
  if (view === 'month') {
    const y = cursor.getFullYear();
    const m = cursor.getMonth();
    $('#title').textContent = `${months[m]} ${y}`;
    cal.className = '';
    cal.innerHTML = `<div class="cy-grid cy-grid--wd">${t('wd').map(w => `<div class="cy-wd">${w}</div>`).join('')}</div>`
      + monthGridHtml(y, m);
  } else {
    const y = cursor.getFullYear();
    $('#title').textContent = String(y);
    cal.className = 'cy-year';
    cal.innerHTML = months.map((name, i) => `
      <div class="cy-mini">
        <h3>${name}</h3>
        <div class="cy-grid cy-grid--mini cy-grid--wd">${t('wd').map(w => `<span class="cy-wd">${w.slice(0, 2)}</span>`).join('')}</div>
        ${monthGridHtml(y, i, true)}
      </div>`).join('');
  }
  $('#legend').innerHTML = ['period', 'pred', 'ov', 'fert', 'preg']
    .map(k => `<span class="cy-legend__i"><i class="cy-sw mk-${k}" aria-hidden="true"></i>${t(KIND_LABEL[k])}</span>`)
    .join('');
  $('#calNote').textContent = t('calNote');
  cal.setAttribute('aria-label', t('calendarAria'));
}

function render() {
  plan = buildPlan({
    periods: [...state.periods],
    settings: state.settings,
    pregnancy: state.pregnancy,
  });
  renderKpis();
  renderRing();
  renderTip();
  renderCalendar();
}

/* ---------- диалог дня ---------- */

const dayDlg = $('#dayDlg');
let draftTags = new Set();
let draftSex = false;

function isFuture(key) {
  return key > TODAY_KEY;
}

function openDay(key) {
  if (isFuture(key)) { toast(t('futureLock'), { type: 'error' }); return; }
  const info = state.marks[key] || {};
  draft = { key, period: state.periods.has(key), preg: isPregnantKey(key) };
  draftTags = new Set(info.tags || []);
  draftSex = !!info.sex;
  $('#dayTitle').textContent = fmtLong(key);
  const kind = tipKind(key, plan);
  const tip = kind ? t(KIND_TIP[kind]) : '';
  $('#dayTip').textContent = tip;
  $('#dayTip').hidden = !tip;
  $('#dPeriod').checked = draft.period;
  $('#dPreg').checked = draft.preg;
  $('#dNote').value = info.note || '';
  renderChips();
  dayDlg.showModal();
  $('#dPeriod').focus();
}

const isPregnantKey = key => !!state.pregnancy && key >= state.pregnancy.start
  && (!state.pregnancy.end || key < state.pregnancy.end);

function renderChips() {
  $('#dChips').innerHTML = TAGS
    .map(tag => `<button type="button" class="cy-chip" data-tag="${tag}" aria-pressed="${draftTags.has(tag)}">${t(TAG_KEY[tag])}</button>`)
    .join('')
    + `<button type="button" class="cy-chip cy-chip--sex" data-sex="1" aria-pressed="${draftSex}">♥ ${t('x_sex')}</button>`;
}

function closeDay() {
  if (dayDlg.open) dayDlg.close();
  draft = null;
}

async function saveDay() {
  if (!draft) return;
  const key = draft.key;
  const period = $('#dPeriod').checked;
  const preg = $('#dPreg').checked;
  const note = $('#dNote').value.trim().slice(0, 500);
  const sex = draftSex;

  if (period !== state.periods.has(key)) {
    if (period) {
      state.periods.add(key);
      await saveRecord({ id: periodId(key), type: 'period', date: key });
      toast(t('markedOn'));
    } else {
      state.periods.delete(key);
      await dropRecord(periodId(key));
      toast(t('unmarked'));
    }
  }

  const wasPregnant = isPregnantKey(key);
  if (preg && !wasPregnant) {
    state.pregnancy = { start: key, end: null };
    await saveRecord({ id: PREG_ID, type: 'pregnancy', start: key, end: null });
    toast(t('pregSet'));
  } else if (!preg && wasPregnant && state.pregnancy) {
    if (state.pregnancy.start === key) {
      state.pregnancy = null;
      await dropRecord(PREG_ID);
    } else {
      state.pregnancy = { ...state.pregnancy, end: key };
      await saveRecord({ id: PREG_ID, type: 'pregnancy', start: state.pregnancy.start, end: key });
    }
    toast(t('pregCleared'));
  }

  const tags = [...draftTags];
  if (tags.length || sex || note) {
    state.marks[key] = { tags, sex, note };
    await saveRecord({ id: markId(key), type: 'mark', date: key, tags, sex, note });
    toast(t('marksSaved'));
  } else if (state.marks[key]) {
    delete state.marks[key];
    await dropRecord(markId(key));
  }

  closeDay();
  render();
}

/* ---------- настройки ---------- */

const setDlg = $('#setDlg');

function openSettings() {
  $('#cycleLength').value = state.settings.cycleLength;
  $('#periodLength').value = state.settings.periodLength;
  $('#setNote1').textContent = t('setNote1');
  $('#setNote2').textContent = t('setNote2');
  setDlg.showModal();
  $('#cycleLength').focus();
}

async function saveSettings() {
  const cycleLength = clampInt($('#cycleLength').value, 15, 60, state.settings.cycleLength);
  const periodLength = clampInt($('#periodLength').value, 1, 15, state.settings.periodLength);
  state.settings = { cycleLength, periodLength };
  await saveRecord({ id: SETTINGS_ID, type: 'settings', ...state.settings });
  toast(t('settingsSaved'));
  render();
}

async function clearAll() {
  const ok = await confirmDialog({
    title: t('confirmClearTitle'),
    message: t('confirmClearBody'),
    confirmText: t('confirmClearYes'),
    cancelText: t('cancel'),
    danger: true,
  });
  if (!ok) return;
  const ids = [
    ...[...state.periods].map(periodId),
    ...Object.keys(state.marks).map(markId),
    ...(state.pregnancy ? [PREG_ID] : []),
  ];
  state.periods.clear();
  state.marks = {};
  state.pregnancy = null;
  render();
  toast(t('cleared'));
  for (const id of ids) await dropRecord(id);
}

/* ---------- синхронизация ---------- */

let syncBox = null;
const notice = () => (syncBox ??= createSyncNotice({}));
const syncNotice = {
  set(busy) {
    const n = notice();
    n.label(t('syncing'));
    n.set(busy);
  },
};

function paintAuth() {
  const shell = window.PortalShell;
  if (!shell) return;
  shell.setLabels({
    signIn: t('driveIn'), signedIn: t('driveSync'), signOut: t('driveOut'),
    menu: t('allApps'), theme: t('themeTitle'), language: t('langAria'),
  });
  shell.setSignedIn(!!auth?.getToken());
}

async function startSync() {
  if (!store || !auth || !drive) {
    toast(t('storageOff'), { type: 'error' });
    return;
  }
  try {
    let justSignedIn = false;
    if (!auth.getToken()) {
      const res = await auth.signIn();
      justSignedIn = true;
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
    if (justSignedIn) toast(t('driveInDone'));
    const res = await drive.sync();
    await hydrate();
    render();
    toast(syncSummary(res, t));
  } catch (err) {
    if (err?.name === 'AuthExpiredError') auth.invalidate();
    paintAuth();
    toast(describeError(err, t), { type: 'error' });
  }
}

function signOut() {
  auth?.signOut();
  paintAuth();
  toast(t('signedOut'));
}

const syncStamp = ts => new Intl.DateTimeFormat(getLang() === 'ru' ? 'ru-RU' : getLang() === 'de' ? 'de-DE' : 'en-US', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(ts));

async function welcomeNote() {
  try {
    const ts = await store?.lastSync?.();
    return ts ? t('lastSync', { when: syncStamp(ts) }) : t('neverSynced');
  } catch { return t('neverSynced'); }
}

async function maybeShowWelcome() {
  if (auth?.getToken()) return;
  const go = await welcomeDialog({
    title: t('welcomeTitle'),
    text: t('welcomeText'),
    note: await welcomeNote(),
    confirmText: t('welcomeIn'),
    cancelText: t('welcomeLater'),
  });
  if (go) void startSync();
}

/* ---------- шапка, тема ---------- */

function syncThemeColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  meta.content = document.documentElement.dataset.theme === 'dark' ? '#0d0d0d' : '#f4f4f2';
}

function mountShell() {
  const shell = window.PortalShell;
  if (!shell) { setTimeout(mountShell, 40); return; }   // shell.js мог ещё не дойти
  shell.mount({
    appId: APP.id,
    title: t('appName'),
    showSignIn: true,
    showTheme: true,
    langs: ['en', 'de', 'ru'],
    lang: getLang(),
  });
  paintAuth();
}

document.addEventListener('portal:lang', e => {
  if (!e.detail?.lang) return;
  setLang(e.detail.lang);
});
document.addEventListener('portal:theme', syncThemeColor);
document.addEventListener('portal:signin', () => { void startSync(); });
document.addEventListener('portal:signout', signOut);

onLangChange(() => {
  applyStaticTexts();
  paintAuth();
  window.PortalShell?.setLang?.(getLang());   // шапка перекрашивает выбранный язык
  render();
});

/* ---------- события ---------- */

cal.addEventListener('click', e => {
  const btn = e.target.closest('button.day');
  if (!btn || !btn.dataset.day) return;
  openDay(btn.dataset.day);
});

$('#btnPrev').addEventListener('click', () => {
  cursor = view === 'month'
    ? new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1)
    : new Date(cursor.getFullYear() - 1, cursor.getMonth(), 1);
  render();
});
$('#btnNext').addEventListener('click', () => {
  cursor = view === 'month'
    ? new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
    : new Date(cursor.getFullYear() + 1, cursor.getMonth(), 1);
  render();
});
$('#btnToday').addEventListener('click', () => {
  cursor = new Date(TODAY.getFullYear(), TODAY.getMonth(), 1);
  view = 'month';
  paintView();
  render();
});

function paintView() {
  document.querySelectorAll('[data-view]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.view === view));
  });
}
document.querySelectorAll('[data-view]').forEach(b => {
  b.addEventListener('click', () => { view = b.dataset.view; paintView(); render(); });
});

$('#dChips').addEventListener('click', e => {
  const chip = e.target.closest('.cy-chip');
  if (!chip || !draft) return;
  if (chip.dataset.sex) {
    draftSex = !draftSex;
  } else {
    const tag = chip.dataset.tag;
    if (draftTags.has(tag)) draftTags.delete(tag); else draftTags.add(tag);
  }
  renderChips();
});

$('#btnDSave').addEventListener('click', () => { void saveDay(); });
$('#btnDCancel').addEventListener('click', closeDay);
dayDlg.addEventListener('click', e => { if (e.target === dayDlg) closeDay(); });

$('#btnSettings').addEventListener('click', openSettings);
$('#btnSetSave').addEventListener('click', () => { void saveSettings(); });
$('#btnSetClose').addEventListener('click', () => setDlg.close());
$('#btnClear').addEventListener('click', () => { void clearAll(); });
setDlg.addEventListener('click', e => { if (e.target === setDlg) setDlg.close(); });

document.addEventListener('keydown', e => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (dayDlg.open || setDlg.open) return;
  if (e.target.closest('input, textarea')) return;
  e.preventDefault();
  (e.key === 'ArrowLeft' ? $('#btnPrev') : $('#btnNext')).click();
});

/* ---------- старт ---------- */

async function boot() {
  mountShell();
  applyStaticTexts();
  syncThemeColor();
  paintView();

  try {
    store = await createStore({ appId: APP.id }).init();
    auth = createAuth({ onChange: paintAuth, t });
    drive = createDrive({
      appId: APP.id, getToken: auth.getToken, store, t, toast,
      onChange: status => { paintAuth(); syncNotice.set(!!status?.busy); },
    });
    await hydrate();
  } catch (err) {
    console.error('[cycle] storage is not available', err);
    toast(t('storageOff'), { type: 'error' });
  }

  render();
  void maybeShowWelcome();
  $('#year').textContent = String(TODAY.getFullYear());
}

boot();
