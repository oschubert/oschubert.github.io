#!/usr/bin/env node
// Математика календаря цикла — без браузера.
//
//   node --import ./tools/register-loader.mjs tools/cycle-test.mjs
//
// Проверяем то, что человек увидит как «прогноз»: средний цикл, следующие
// месячные, овуляция, фертильное окно, день цикла и поведение при беременности.

import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const L = await import(pathToFileURL(join(ROOT, 'cycle-app', 'app', 'js', 'logic.js')).href);

const fail = [];
let passed = 0;
const ok = (n, c, d = '') => { passed++; if (!c) fail.push(n + (d ? ' — ' + d : '')); };
const k = s => s;

// 1. ключи дат: локальное время, без сдвигов
const d = new Date(2026, 0, 1);
ok('ключ даты и обратно', L.dateKey(L.parseKey('2026-01-01')) === '2026-01-01');
ok('переход через год', L.dateKey(L.addDays(d, 365)) === '2027-01-01', L.dateKey(L.addDays(d, 365)));
ok('разница дней', L.diffDays(L.parseKey('2026-03-01'), L.parseKey('2026-03-11')) === 10);

// 2. группы месячных: подряд идущие дни склеиваются, разрыв — новые
const groups = L.groupPeriods(['2026-01-01', '2026-01-03', '2026-01-02', '2026-02-01']);
ok('две группы месячных', groups.length === 2, JSON.stringify(groups.map(g => g.days)));
ok('в первой группе три дня', groups[0].days.length === 3, JSON.stringify(groups[0].days));

// 3. средний цикл по последним циклам
const periods = ['2026-01-01', '2026-01-29', '2026-02-26', '2026-03-27'];   // 28, 28, 29
const plan = L.buildPlan({ periods, settings: { cycleLength: 30, periodLength: 4 } });
ok('средний цикл считается по данным', plan.avg === 28, String(plan.avg));

// 4. следующие месячные — от последней отметки
ok('следующие месячные от последней группы', L.dateKey(plan.nextStart) === '2026-04-24', L.dateKey(plan.nextStart));
ok('месячные помечены прогнозом', plan.marks['2026-04-24'] === 'pred', plan.marks['2026-04-24']);
ok('длина месячных из настроек', plan.marks['2026-04-27'] === 'pred' && !plan.marks['2026-04-28'],
  JSON.stringify(Object.keys(plan.marks).filter(x => x.startsWith('2026-04-2'))));

// 5. овуляция за 14 дней, фертильное окно −5…+1
ok('овуляция за 14 дней до месячных', L.dateKey(plan.nextOv) === '2026-04-10', L.dateKey(plan.nextOv));
ok('фертильное окно начинается за 5 дней', L.dateKey(plan.fertileFrom) === '2026-04-05', L.dateKey(plan.fertileFrom));
ok('фертильное окно кончается через день после овуляции', L.dateKey(plan.fertileTo) === '2026-04-11', L.dateKey(plan.fertileTo));
ok('день овуляции помечен', plan.marks['2026-04-10'] === 'ov');
ok('день фертильного окна помечен', plan.marks['2026-04-07'] === 'fert');

// 6. день цикла по кругу
const info = L.cycleDayInfo(plan, '2026-03-30');
ok('день цикла считается от последней отметки', info.day === 4, JSON.stringify(info));
ok('день цикла не перескакивает длину', L.cycleDayInfo(plan, '2026-05-30').day <= plan.avg);

// 7. беременность отменяет прогнозы
const preg = L.buildPlan({ periods, settings: { cycleLength: 28, periodLength: 5 }, pregnancy: { start: '2026-04-01', end: null } });
ok('при беременности прогноза месячных нет', preg.nextStart === null && preg.nextOv === null);
ok('дни беременности помечены', preg.marks['2026-04-02'] === 'preg' && preg.marks['2026-06-01'] === 'preg');
ok('день цикла при беременности не считается', L.cycleDayInfo(preg, '2026-05-01').day === 0);

// 8. пустые данные не ломают прогноз
const empty = L.buildPlan({ periods: [], settings: {} });
ok('без отметок прогноза нет', empty.nextStart === null && empty.hasData === false);
ok('настройки по умолчанию подставляются', empty.avg === 28, String(empty.avg));

// 9. совет на день
ok('на отмеченном дне — совет про месячные', L.tipKind('2026-03-27', plan) === 'period');
ok('на дне овуляции — свой совет', L.tipKind('2026-04-10', plan) === 'ov');
ok('за пару дней до месячных — ПМС', L.tipKind('2026-04-21', plan) === 'pms', String(L.tipKind('2026-04-21', plan)));
ok('в обычный день совета нет', L.tipKind('2026-03-05', plan) === null, String(L.tipKind('2026-03-05', plan)));

// 10. отметка в будущем не сбивает день цикла
const futurePlan = L.buildPlan({
  periods: ['2026-03-03', '2026-03-04', '2026-03-05', '2026-04-05'],
  settings: { cycleLength: 28, periodLength: 5 },
});
const todayInfo = L.cycleDayInfo(futurePlan, '2026-03-30');
ok('будущая отметка не обнуляет день цикла', todayInfo.day > 0, String(todayInfo.day));
ok('день цикла считается от прошлой отметки', todayInfo.day === 28, String(todayInfo.day));

// 11. настройки чистятся от мусора
ok('длина цикла ограничена', L.clampInt(5, 15, 60, 28) === 28 && L.clampInt(45, 15, 60, 28) === 45);

if (fail.length) { console.log('✗ ' + fail.join('\n✗ ')); process.exit(1); }
console.log(`· математика цикла: ${passed} проверок пройдено, 0 ошибок`);
