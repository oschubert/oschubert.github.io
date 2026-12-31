#!/usr/bin/env node
// Contract check for the portal. No dependencies, no build step:
//
//   node tools/audit.mjs              # все приложения
//   node tools/audit.mjs recipes-app  # одно
//
// Exit code 1 if a rule fails; warnings do not fail the run.
// The rules are written down in docs/CONTRACT.md.

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.slice(2).filter(a => !a.startsWith('-'));

const fail = [];
const warn = [];
const F = (app, msg) => fail.push(`[${app}] ${msg}`);
const W = (app, msg) => warn.push(`[${app}] ${msg}`);

const read = p => readFileSync(p, 'utf8');
const has = p => existsSync(p);
const list = p => (has(p) ? readdirSync(p) : []);
// Эвристики не должны реагировать на примеры в комментариях.
const code = s => s
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  .replace(/<!--[\s\S]*?-->/g, '');

function walk(dir, out = []) {
  for (const name of list(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function dictKeys(source, lang) {
  const m = source.match(new RegExp(`\\n  ${lang}: \\{([\\s\\S]*?)\\n  \\},?\\n`));
  if (!m) return null;
  // ключи могут стоять по нескольку в строке, поэтому смотрим и на «, ключ:»
  const keys = new Set();
  for (const x of m[1].matchAll(/(?:^|[\n{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g)) keys.add(x[1]);
  return keys;
}

// ------------------------------------------------------------- общий слой
async function sharedKeysAskedByPortal() {
  const keys = new Set();
  for (const f of list(join(ROOT, 'shared'))) {
    if (!f.endsWith('.js')) continue;
    for (const m of read(join(ROOT, 'shared', f)).matchAll(/\btr\('([A-Za-z0-9_]+)'/g)) keys.add(m[1]);
  }
  try {
    const err = await import(join(ROOT, 'shared', 'errors.js'));
    for (const k of err.SYNC_ERROR_KEYS) keys.add(k);
    keys.add('syncDone');                 // syncSummary()
  } catch (e) { /* errors.js отсутствует — это уже ошибка выше */ }
  return keys;
}

function auditShared() {
  const app = 'shared';
  const need = ['auth.js', 'drive.js', 'store.js', 'i18n.js', 'shell.js', 'ui.js', 'errors.js', 'theme.css'];
  const missing = need.filter(f => !has(join(ROOT, 'shared', f)));
  if (missing.length) F(app, `нет обязательных файлов: ${missing.join(', ')}`);

  const theme = read(join(ROOT, 'shared', 'theme.css'));
  for (const token of ['--p-bg', '--p-text', '--p-accent', '--p-font']) {
    if (!theme.includes(token + ':')) F(app, `theme.css не объявляет ${token}`);
  }
  if (!/prefers-reduced-motion/.test(theme)) F(app, 'theme.css не учитывает prefers-reduced-motion');

  const shell = read(join(ROOT, 'shared', 'shell.js'));
  if (/setProperty\(\s*'--p-accent'/.test(shell)) {
    F(app, 'shell.js задаёт акцент — цвета принадлежат theme.css и CSS приложения');
  }
  if (!/prefers-color-scheme/.test(shell)) W(app, 'shell.js не берёт системную тему по умолчанию');

  for (const f of list(join(ROOT, 'shared'))) {
    if (!f.endsWith('.js')) continue;
    const s = code(read(join(ROOT, 'shared', f)));
    if (/[\u0400-\u04FF]{3,}/.test(s)) F(app, `${f} содержит русский текст — переводы живут в словарях приложений`);
    if (/#[0-9a-fA-F]{3,6}\b/.test(s)) W(app, `${f} содержит hex-цвет — палитра только в theme.css`);
  }

  const secret = /client_secret|api[_-]?key\s*[:=]\s*['"][^'"]{10,}/i;
  for (const f of walk(join(ROOT, 'shared'))) {
    if (secret.test(read(f))) F(app, `${relative(ROOT, f)} похоже на секрет`);
  }
}

// ----------------------------------------------------------- одно приложение
async function auditApp(spec, asked) {
  const id = spec.id;
  const planned = spec.status !== 'live';
  const dir = join(ROOT, id);
  const showcase = join(dir, 'index.html');
  const appDir = join(dir, 'app');
  const appPage = join(appDir, 'index.html');

  if (!has(dir)) {
    if (planned || /^https?:/.test(spec.path || '')) return;   // ещё не начато или внешняя ссылка
    F(id, 'папки нет, а приложение указано в apps.json');
    return;
  }
  if (!planned && spec.path !== `/${id}/app/`) F(id, `path должен быть /${id}/app/, сейчас ${spec.path}`);
  if (!planned && spec.project !== `/${id}/`) F(id, `project должен быть /${id}/, сейчас ${spec.project}`);
  if (!/^#[0-9a-fA-F]{6}$/.test(spec.accent || '')) F(id, 'accent в apps.json должен быть #rrggbb');

  // витрина
  if (!has(showcase) && !planned) F(id, 'нет страницы-витрины index.html');
  if (has(showcase)) {
    const s = read(showcase);
    if (!s.includes('/shared/project.css')) F(id, 'витрина не подключает /shared/project.css');
    if (s.includes('shared/project.js') && !has(join(dir, 'js', 'project-data.js'))) {
      F(id, 'витрина без js/project-data.js');
    }
  }

  if (!has(appPage)) {
    if (!planned) F(id, 'нет app/index.html');
    return;
  }
  const page = read(appPage);
  if (!page.includes('/shared/theme.css')) F(id, 'app/index.html не подключает /shared/theme.css');
  if (!page.includes('/shared/shell.js')) F(id, 'app/index.html не подключает /shared/shell.js');
  if (/<header[\s>]/.test(page)) F(id, 'своя шапка: её рисует /shared/shell.js');
  if (/id="confirmDlg"|class="confirm"/.test(page)) {
    F(id, 'свой диалог подтверждения: используйте confirmDialog из /shared/ui.js');
  }
  // подвал одинаковый во всех приложениях: иначе он «своими руками» расходится
  const footer = page.match(/<footer[\s\S]*?<\/footer>/);
  if (!footer) {
    W(id, 'нет общего подвала (footer.site-foot)');
  } else {
    const f = footer[0];
    if (!/class="site-foot"/.test(f)) F(id, 'подвал без класса site-foot');
    if (!/class="[^"]*site-foot-in/.test(f)) F(id, 'в подвале нет .site-foot-in');
    if (!/id="year"/.test(f)) F(id, 'в подвале нет <span id="year"> — год ставит /shared/shell.js');
    if (/class="wrap site-foot-in"/.test(f)) W(id, 'подвал с .wrap: ширину задаёт .site-foot-in');
    for (const href of ['/impressum.html', '/datenschutz.html']) {
      if (!f.includes(href)) F(id, `в подвале нет ссылки ${href}`);
    }
    if (!/data-i18n="nav_impressum"/.test(f) || !/data-i18n="nav_datenschutz"/.test(f)) {
      F(id, 'ссылки подвала без data-i18n — подписи не переводятся');
    }
  }
  if (!/aria-live/.test(page) && !/aria-live/.test(read(join(ROOT, 'shared', 'ui.js')))) {
    W(id, 'нет aria-live для сообщений');
  }

  const local = [...page.matchAll(/(?:src|href)="((?!https?:|\/\/|#|mailto:|\/)[^"]+)"/g)].map(m => m[1]);
  const noVer = local.filter(u => /\.(js|css)$/.test(u.split('?')[0]) && !u.includes('?v='));
  if (noVer.length) F(id, `ссылки без ?v=: ${noVer.join(', ')}`);

  // приложение
  const appJs = join(appDir, 'js', 'app.js');
  if (!has(appJs)) {
    F(id, 'нет app/js/app.js');
    return;
  }
  const js = read(appJs);
  const appBlock = js.match(/const APP = \{([\s\S]*?)\};/);
  if (!appBlock) {
    F(id, 'в app.js нет const APP = { id, title, accent }');
  } else {
    const body = appBlock[1];
    const idLine = body.match(/\bid:\s*'([^']+)'/);
    if (!idLine) F(id, 'в APP нет id');
    else if (idLine[1] !== id) F(id, `APP.id = '${idLine[1]}', а папка ${id} — они обязаны совпадать`);
    if (!/\btitle:\s*'/.test(body)) F(id, 'в APP нет title');
    const acc = body.match(/\baccent:\s*'(#[0-9a-fA-F]{6})'/);
    if (!acc) F(id, 'в APP нет accent вида #rrggbb');
    else if (spec.accent && acc[1].toLowerCase() !== String(spec.accent).toLowerCase()) {
      F(id, `APP.accent ${acc[1]} не совпадает с apps.json (${spec.accent})`);
    }
  }

  const jsFiles = list(join(appDir, 'js')).filter(f => f.endsWith('.js'));
  const all = jsFiles.map(f => read(join(appDir, 'js', f))).join('\n');
  const allCode = code(all);

  for (const [what, re] of [['store.js', /\/shared\/store\.js/], ['i18n.js', /\/shared\/i18n\.js/]]) {
    if (!re.test(all)) F(id, `приложение не использует /shared/${what}`);
  }
  if (!/PortalShell\.mount|shell\.mount/.test(all + page)) W(id, 'шапка не монтируется через PortalShell.mount');
  if (/function\s+(requestToken|refreshToken|driveRequest|ensureFile)\s*\(/.test(allCode)) {
    F(id, 'своя авторизация или Drive — это работа /shared/auth.js и /shared/drive.js');
  }
  const dbUsers = jsFiles.filter(f => /indexedDB\.open/.test(read(join(appDir, 'js', f))));
  const badDb = dbUsers.filter(f => f !== 'db.js');
  if (badDb.length) F(id, `прямая работа с IndexedDB в ${badDb.join(', ')} — только через /shared/store.js`);
  if (/fetch\(['"]https:\/\/www\.googleapis\.com/.test(allCode)) F(id, 'запросы к Google API в обход /shared/drive.js');
  if (!/\/shared\/errors\.js/.test(all) && /sync|drive/i.test(allCode)) {
    W(id, 'ошибки синка показываются без /shared/errors.js');
  }

  const positional = [...allCode.matchAll(/(?:\b|[^a-zA-Z0-9_.])[tT]\(\s*'([a-zA-Z0-9_]+)'\s*,\s*(?!\s*\{)/g)].map(m => m[1]);
  if (positional.length) F(id, `t('ключ', …) с позиционными аргументами: ${[...new Set(positional)].join(', ')}`);

  // стили
  const cssDir = join(appDir, 'css');
  const cssFiles = list(cssDir).filter(f => f.endsWith('.css'));
  if (!cssFiles.length) F(id, 'нет app/css/styles.css');
  else if (!cssFiles.includes('styles.css')) W(id, `файл стилей называется ${cssFiles.join(', ')} — во всех приложениях это styles.css`);
  const css = cssFiles.map(f => read(join(cssDir, f))).join('\n');
  if (/@font-face/.test(css)) F(id, 'свой @font-face — шрифт задаёт /shared/theme.css');
  if (/--p-bg\s*:|--p-text\s*:|--p-font\s*:/.test(css)) F(id, 'переопределение токенов темы; допустим только --p-accent');
  const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  if (hex.length > 40) W(id, `${hex.length} hex-цветов — остальное должно идти через токены`);

  const classes = new Set();
  for (const m of page.matchAll(/class="([^"]+)"/g)) m[1].split(/\s+/).forEach(c => c && classes.add(c));
  const sharedCss = list(join(ROOT, 'shared')).filter(f => f.endsWith('.css'))
    .map(f => read(join(ROOT, 'shared', f))).join('\n');
  const orphans = [...classes].filter(c =>
    !css.includes('.' + c) && !sharedCss.includes('.' + c) && !all.includes(c));
  if (orphans.length) W(id, `классы без стилей и без кода: ${orphans.join(', ')}`);

  const noAlt = [...page.matchAll(/<img\b[^>]*>/g)].map(m => m[0]).filter(t => !/\balt=/.test(t));
  if (noAlt.length) F(id, `${noAlt.length} <img> без alt`);

  // словари
  const i18nPath = join(appDir, 'js', 'i18n.js');
  if (!has(i18nPath)) {
    F(id, 'нет app/js/i18n.js');
    return;
  }
  const dict = read(i18nPath);
  const keySets = {};
  for (const lang of ['en', 'de', 'ru']) {
    const set = dictKeys(dict, lang);
    if (!set) F(id, `в словаре нет языка ${lang}`);
    else keySets[lang] = set;
  }
  const langs = Object.keys(keySets);
  if (langs.length === 3) {
    const union = new Set(langs.flatMap(l => [...keySets[l]]));
    const common = langs.reduce((a, l) => new Set([...a].filter(k => keySets[l].has(k))), union);
    const missing = [...union].filter(k => !common.has(k));
    if (missing.length) F(id, `ключи есть не во всех языках: ${missing.join(', ')}`);
  }
  const en = keySets.en || new Set();

  // ключи прямо из разметки: опечатка в data-i18n иначе показывает имя ключа
  const pageKeys = new Set();
  for (const m of page.matchAll(/data-i18n(?:-ph|-aria|-title)?="([A-Za-z0-9_]+)"/g)) pageKeys.add(m[1]);
  for (const m of page.matchAll(/data-i18n-attr="([^"]+)"/g)) {
    for (const pair of m[1].split(',')) {
      const [, key] = pair.split(':');
      if (key && key.trim()) pageKeys.add(key.trim());
    }
  }
  const missingInDict = [...pageKeys].filter(k => !en.has(k));
  if (missingInDict.length) F(id, `ключи из разметки отсутствуют в словаре: ${missingInDict.join(', ')}`);
  const lacking = [...asked].filter(k => !en.has(k));
  if (lacking.length) F(id, `нет ключей, которые запрашивает общий слой: ${lacking.join(', ')}`);

  const blob = [page, ...jsFiles.filter(f => f !== 'i18n.js').map(f => read(join(appDir, 'js', f)))].join('\n');
  const prefixes = [...blob.matchAll(/['"]([a-zA-Z0-9_]+_)['"]\s*\+/g)].map(m => m[1]);
  const unused = [...en].filter(k => !blob.includes(`'${k}'`) && !blob.includes(`"${k}"`)
    && !blob.includes(`:${k}`)                       // data-i18n-attr="aria-label:ключ"
    && !asked.has(k) && !prefixes.some(p => k.startsWith(p)));
  if (unused.length) W(id, `переводы без использования: ${unused.join(', ')}`);

  // ссылки
  const broken = [];
  const checkFile = (fromDir, file) => {
    for (const m of read(file).matchAll(/(?:src|href)="([^"]+)"/g)) {
      const u = m[1];
      if (/^(https?:|\/\/|#|mailto:|data:)/.test(u)) continue;
      const target = u.startsWith('/') ? join(ROOT, u) : join(fromDir, u);
      if (!existsSync(target.split('?')[0].split('#')[0])) broken.push(`${relative(ROOT, file)} → ${u}`);
    }
  };
  checkFile(appDir, appPage);
  if (has(showcase)) checkFile(dir, showcase);
  if (broken.length) F(id, `битые ссылки: ${broken.join(', ')}`);
}

// ---------------------------------------------------------------- реестр и sw
function auditRegistry(specs) {
  const app = 'apps.json';
  const ids = new Set();
  const accents = new Map();
  specs.forEach((spec, i) => {
    if (!spec.id) F(app, `запись #${i + 1} без id`);
    if (spec.id && ids.has(spec.id)) F(app, `id повторяется: ${spec.id}`);
    ids.add(spec.id);
    if (!spec.title) F(app, `${spec.id}: нет title`);
    if (spec.status && !['live', 'soon', 'draft'].includes(spec.status)) F(app, `${spec.id}: статус ${spec.status}`);
    if (spec.accent) {
      const key = spec.accent.toLowerCase();
      if (accents.has(key)) W(app, `${spec.id}: акцент как у ${accents.get(key)}`);
      accents.set(key, spec.id);
    }
  });
}

function auditServiceWorker(specs) {
  const app = 'sw.js';
  const p = join(ROOT, 'sw.js');
  if (!has(p)) return F(app, 'нет sw.js');
  const s = read(p);
  const ver = s.match(/const VERSION = '([^']+)'/);
  if (!ver) F(app, 'нет const VERSION');
  else if (!/^cu-v\d+$/.test(ver[1])) F(app, `странная версия кэша: ${ver[1]}`);
  const live = specs.filter(x => x.status === 'live' && x.path && x.path.startsWith('/'));
  const missing = live.filter(x => !s.includes(x.path) && !s.includes(x.id));
  if (missing.length) W(app, `в офлайн-кэш не попали: ${missing.map(x => x.id).join(', ')}`);
}

// ------------------------------------------------------------------------- run
const registry = JSON.parse(read(join(ROOT, 'apps.json')));
const specs = (Array.isArray(registry) ? registry : registry.apps).filter(s => s.id);
const chosen = only.length ? specs.filter(s => only.includes(s.id)) : specs;
const asked = await sharedKeysAskedByPortal();

auditShared();
for (const spec of chosen) await auditApp(spec, asked);
if (!only.length) {
  auditRegistry(specs);
  auditServiceWorker(specs);
}

const show = (title, arr, mark) => {
  if (!arr.length) return;
  console.log(`\n${mark} ${title}`);
  for (const line of arr) console.log('   ' + line);
};
show('ошибки — контракт нарушен', fail, '✗');
show('предупреждения', warn, '!');

console.log(`\n${fail.length ? 'ПРОВЕРКА НЕ ПРОЙДЕНА' : 'ПРОВЕРКА ПРОЙДЕНА'}: `
  + `${chosen.length} прил., ${fail.length} ошибок, ${warn.length} предупреждений.`);
process.exit(fail.length ? 1 : 0);
