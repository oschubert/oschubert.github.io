// Lets the smoke test import an app the way the browser does: "/shared/…"
// means the repo's shared folder, not the filesystem root.
//
//   node --import ./tools/register-loader.mjs tools/smoke.mjs
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('/shared/') || specifier.startsWith('/apps/')) {
    return nextResolve(pathToFileURL(join(ROOT, specifier)).href, context);
  }
  return nextResolve(specifier, context);
}
