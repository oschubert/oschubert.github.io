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

import { mountBrowser, Node2 } from './stub-browser.mjs';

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
