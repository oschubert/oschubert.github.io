// Registers portal-loader.mjs so `/shared/…` imports resolve like in the browser.
// Used only by the checks: node --import ./tools/register-loader.mjs tools/smoke.mjs
import { register } from 'node:module';

register(new URL('./portal-loader.mjs', import.meta.url));
