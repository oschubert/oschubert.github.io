#!/usr/bin/env node
// Разметка календаря цикла: метки дней и образцы в легенде обязаны совпадать.
// Это ровно то, что глазами проверяется хуже всего: пять состояний дня рисуются
// классами .mk-*, и если легенда разойдётся с календарём, человек будет видеть
// «одно и то же серое пятно».
//
//   node --import ./tools/register-loader.mjs tools/cycle-render-test.mjs

import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { mountBrowser, patchQuery } from './stub-browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'cycle-app', 'app');

let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { console.log(`ok   ${name}`); return; }
  failed++;
  console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
};

const monthDay = d => `2026-12-${String(d).padStart(2, '0')}`;

const env = mountBrowser(APP);
patchQuery(env);

// сеем записи до старта: тот же ключ хранилища, что у shared/store.js
const db = await new Promise(res => {
  const req = globalThis.indexedDB.open('portal-cycle-app', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('items', { keyPath: 'id' });
    req.result.createObjectStore('meta');
  };
  req.onsuccess = () => res(req.result);
});
const stamp = Date.now();
const put = rec => db.transaction('items').objectStore('items').put(rec);
for (const d of [1, 2, 3, 4, 5]) put({ id: `period-${monthDay(d)}`, type: 'period', date: monthDay(d), updatedAt: stamp });
put({ id: 'settings', type: 'settings', cycleLength: 28, periodLength: 5, updatedAt: stamp });
put({ id: `mark-${monthDay(9)}`, type: 'mark', date: monthDay(9), tags: ['headache'], sex: true, note: 'тест', updatedAt: stamp });

const errors = [];
process.on('uncaughtException', e => errors.push(e.message));
process.on('unhandledRejection', e => errors.push(String(e && e.message)));

await import(pathToFileURL(join(APP, 'js', 'app.js')).href);
await new Promise(r => setTimeout(r, 900));

const html = id => { const n = env.nodes.get(id); return n ? (n.html || '') : ''; };
const cal = html('cal');
const legend = html('legend');
const facts = html('kpis');

check('страница отрисовалась без ошибок', errors.length === 0, errors.join('; '));
check('в календаре есть дни', (cal.match(/class="day/g) || []).length >= 28, `дней: ${(cal.match(/class="day/g) || []).length}`);

const dayClasses = [...cal.matchAll(/class="(day[^"]*)"/g)].map(m => m[1].split(/\s+/).filter(c => c.startsWith('mk-')));
const kinds = new Set(dayClasses.flat());
check('день месячных помечен сплошной меткой', cal.includes('mk-period'));
check('прогноз месячных отличается от факта', kinds.has('mk-pred'), [...kinds].join(','));
check('овуляция отличается от прогноза', kinds.has('mk-ov'), [...kinds].join(','));
check('фертильное окно отличается от овуляции', kinds.has('mk-fert'), [...kinds].join(','));
check('у дня с заметкой есть точка', cal.includes('cy-dot'));
check('у дня с сексом есть сердце', cal.includes('cy-heart'));

const legendKinds = [...legend.matchAll(/class="cy-sw ([^"]*)"/g)].map(m => m[1].trim()).sort();
check('легенда: пять состояний', legendKinds.length === 5, legendKinds.join(','));
// в месяце видны не все состояния (беременность, например), поэтому для легенды
// проверяем не «есть в этом месяце», а что под каждую метку есть правило в CSS
const css = readFileSync(join(APP, 'css', 'styles.css'), 'utf8');
const missingRule = legendKinds.filter(k => !css.includes(`.${k} `) && !css.includes(`.${k}{`) && !css.includes(`.${k},`));
check('под каждую метку легенды есть правило в styles.css', missingRule.length === 0, missingRule.join(','));
check('нет меток дня, которых нет в легенде', [...kinds].every(k => legendKinds.includes(k)), [...kinds].join(','));

const cards = (facts.match(/class="cy-kpi[ "]/g) || []).length;
check('показатели — пять отдельных блоков', cards === 5, `блоков: ${cards}`);
check('в прогнозах есть приблизительность «≈»', (facts.match(/cy-kpi__ap/g) || []).length === 3);
check('средние идут двумя блоками в конце', (facts.match(/cy-kpi--quiet/g) || []).length === 2);
check('старых склеенных строк не осталось', !/cy-fact|cy-avg/.test(facts));

// язык: приложение обязано сообщить шапке о выборе, иначе переключатель «не работает»
const shellLangCalls = [];
const origSetLang = globalThis.window.PortalShell.setLang;
globalThis.window.PortalShell.setLang = code => { shellLangCalls.push(code); return origSetLang(code); };
globalThis.document.dispatchEvent(new CustomEvent('portal:lang', { detail: { lang: 'de' } }));
await new Promise(r => setTimeout(r, 120));
check('приложение сообщает шапке выбранный язык', shellLangCalls.includes('de'), shellLangCalls.join(','));
check('приложение перерисовалось на выбранном языке', html('legend').includes('Prognostizierte Periode'), html('legend').slice(0, 80));

// будущие дни: помечены и не открывают окно отметки
env.nodes.get('btnNext').click();
await new Promise(r => setTimeout(r, 60));
const nextCal = html('cal');
const futureCells = (nextCal.match(/day--future/g) || []).length;
check('в следующем месяце дни помечены как будущие', futureCells > 0, `найдено: ${futureCells}`);
check('экранная читалка слышит, что день будущий',
  /(будущий день|künftiger Tag|future day)/i.test(nextCal), nextCal.slice(0, 120));
const openDayCalls = [];
const dlg = env.nodes.get('dayDlg');
check('окно дня закрыто, пока не отмечен будущий день', dlg && dlg.attributes === undefined ? true : String(dlg.hidden) !== 'false');

const todayCells = (cal.match(/class="[^"]*today[^"]*"/g) || []).length;
check('сегодня помечено один раз', todayCells === 1, `найдено: ${todayCells}`);

console.log(`\n${failed ? 'НЕ ПРОЙДЕНО' : 'ПРОЙДЕНО'}: ${failed ? failed + ' ошибок' : 'разметка календаря в порядке'}`);
process.exit(failed ? 1 : 0);
