// Математика цикла. Ни DOM, ни хранилища — только даты и числа, поэтому файл
// цепляется тестом (tools/cycle-test.mjs) без браузера.
//
// Все даты внутри — ключи 'YYYY-MM-DD' в локальном времени: человек отмечает
// «двенадцатое», а не «момент в UTC».

export const DAY_MS = 86400000;

const pad = n => String(n).padStart(2, '0');

export const isDateKey = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export const dateKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function parseKey(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export const diffDays = (a, b) => Math.round((b - a) / DAY_MS);

/* Месячные приходят отметками за каждый день. Склеиваем подряд идущие дни в
   группы: одна группа = одни месячные. */
export function groupPeriods(keys = []) {
  const sorted = [...new Set(keys.filter(isDateKey))].sort();
  const groups = [];
  for (const key of sorted) {
    const date = parseKey(key);
    const last = groups[groups.length - 1];
    if (last && diffDays(last.end, date) === 1) {
      last.end = date;
      last.days.push(key);
    } else {
      groups.push({ start: date, end: date, days: [key] });
    }
  }
  return groups;
}

export const inPregnancy = (key, pregnancy) =>
  !!pregnancy && isDateKey(pregnancy.start) && key >= pregnancy.start
  && (!pregnancy.end || key < pregnancy.end);

/* Прогноз: средняя длина по последним шести циклам (если данных хватает),
   овуляция — за 14 дней до следующих месячных, фертильное окно — от −5 до +1.
   Во время беременности прогнозы не строятся: это было бы ложной точностью. */
export function buildPlan({ periods = [], settings = {}, pregnancy = null, cycles = 12 } = {}) {
  const cycleLength = clampInt(settings.cycleLength, 15, 60, 28);
  const periodLength = clampInt(settings.periodLength, 1, 15, 5);
  const groups = groupPeriods(periods);
  const marks = {};

  const set = (date, kind) => {
    const k = dateKey(date);
    const rank = { period: 4, pred: 3, ov: 2, fert: 1, preg: 5 };
    if (!marks[k] || rank[kind] > rank[marks[k]]) marks[k] = kind;
  };

  for (const g of groups) for (const k of g.days) marks[k] = 'period';

  if (pregnancy && isDateKey(pregnancy.start)) {
    const start = parseKey(pregnancy.start);
    const end = pregnancy.end ? parseKey(pregnancy.end) : addDays(start, 300);
    for (let d = start; d < end; d = addDays(d, 1)) set(d, 'preg');
    return {
      marks, groups, avg: cycleLength, hasData: groups.length > 0,
      nextStart: null, nextOv: null, fertileFrom: null, fertileTo: null,
      pregnant: true, pregStart: start, cycleLength, periodLength,
    };
  }

  const addOvulation = start => {
    const ov = addDays(start, -14);
    set(ov, 'ov');
    for (let f = -5; f <= 1; f++) set(addDays(ov, f), 'fert');
  };

  const starts = groups.map(g => g.start);

  // овуляция в уже прошедших циклах — чтобы год назад тоже было видно
  for (let i = 1; i < starts.length; i++) addOvulation(starts[i]);

  const lengths = [];
  for (let i = 1; i < starts.length; i++) lengths.push(diffDays(starts[i - 1], starts[i]));
  const recent = lengths.filter(l => l >= 15 && l <= 60).slice(-6);
  const avg = recent.length
    ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length)
    : cycleLength;

  let nextStart = null;
  const last = starts[starts.length - 1];
  if (last) {
    for (let k = 1; k <= cycles; k++) {
      const start = addDays(last, avg * k);
      for (let p = 0; p < periodLength; p++) set(addDays(start, p), 'pred');
      addOvulation(start);
      if (k === 1) nextStart = start;
    }
  }

  const nextOv = nextStart ? addDays(nextStart, -14) : null;
  return {
    marks, groups, avg, hasData: starts.length > 0,
    nextStart, nextOv,
    fertileFrom: nextOv ? addDays(nextOv, -5) : null,
    fertileTo: nextOv ? addDays(nextOv, 1) : null,
    pregnant: false, pregStart: null, cycleLength, periodLength,
  };
}

/* День цикла: считаем от последней отметки, по кругу средней длины.
   Отметки в будущем не считаются началом цикла — иначе «сегодня» оказывается
   до начала и кольцо пустеет. */
export function cycleDayInfo(plan, todayKey) {
  const today = parseKey(todayKey);
  const groups = (plan?.groups || []).filter(g => diffDays(g.start, today) >= 0);
  const last = groups[groups.length - 1]?.start;
  if (!last || plan.pregnant || !(plan.avg >= 15)) return { day: 0, total: plan?.avg || 0 };
  const d = diffDays(last, today) + 1;
  if (d < 1) return { day: 0, total: plan.avg };
  return { day: ((d - 1) % plan.avg) + 1, total: plan.avg };
}

export function averagePeriodDays(periods = []) {
  const lens = groupPeriods(periods).slice(-6).map(g => g.days.length);
  if (!lens.length) return null;
  return Math.round(lens.reduce((a, b) => a + b, 0) / lens.length);
}

/* Короткий совет на день. Здесь только «какой», текст выбирает словарь. */
export function tipKind(key, plan) {
  if (!plan || !isDateKey(key)) return null;
  if (plan.pregnant && plan.pregStart && key >= dateKey(plan.pregStart)) return 'preg';
  const kind = plan.marks[key];
  if (kind === 'period' || kind === 'pred') return 'period';
  if (kind === 'ov') return 'ov';
  if (kind === 'fert') return 'fert';
  if (plan.nextStart) {
    const diff = diffDays(parseKey(key), plan.nextStart);
    if (diff >= 1 && diff <= 5) return 'pms';
  }
  return null;
}

export function clampInt(value, lo, hi, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : fallback;
}

export const monthGrid = (year, month, mondayFirst = true) => {
  const offset = (new Date(year, month, 1).getDay() + (mondayFirst ? 6 : 0)) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  return { offset, count };
};
