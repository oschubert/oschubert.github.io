// Sync errors → one sentence a person can act on.
//
// The Drive engine throws typed errors (AuthExpiredError, DriveError,
// AccountMismatchError) with English technical messages. Showing those to the
// user means a German or Russian screen suddenly speaks English, so every app
// asks this module instead and only has to translate seven short keys.
//
//   import { describeError } from '/shared/errors.js';
//   toast(describeError(err, t), { type: 'error' });
//
// If the app's dictionary lacks the key, the English fallback below is used —
// a missing translation never shows the raw error text.

const FALLBACK = {
  syncOffline: 'No connection. Your changes stay on this device.',
  syncAuth: 'Google sign-in expired. Sign in again.',
  syncQuota: 'Drive refused the upload: the account is out of space.',
  syncNotFound: 'That file is no longer in Drive.',
  syncRate: 'Google is limiting requests. Try again in a minute.',
  syncMismatch: 'This Drive belongs to a different Google account.',
  syncFailed: 'Sync failed. Your changes stay on this device.',
};

export const SYNC_ERROR_KEYS = Object.keys(FALLBACK);

// Order matters: an auth problem also looks like a network failure, and a quota
// problem also mentions Drive, so the specific codes are tested first.
const RULES = [
  ['syncAuth', /auth_expired|access_denied|invalid_grant|unauthor|popup_failed|no_gis|timeout/],
  ['syncQuota', /quota|storage ?full|insufficientstorage/],
  ['syncNotFound', /404|not ?found|no_root|file_not_found/],
  ['syncRate', /429|rate|too ?many/],
  ['syncMismatch', /mismatch|another account|account_mismatch/],
  ['syncOffline', /offline|network|failed to fetch|err_internet|load failed/],
];

function translate(key, t, fallback) {
  if (typeof t !== 'function') return fallback;
  try {
    const s = t(key);
    return typeof s === 'string' && s && s !== key ? s : fallback;
  } catch (e) {
    return fallback;                 // a broken dictionary must not break the toast
  }
}

export function describeError(err, t) {
  const code = String(err?.code ?? err?.status ?? '');
  const text = String(err?.message ?? err ?? '');
  const probe = `${code} ${text}`.toLowerCase();

  const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
  let key = 'syncFailed';
  if (offlineNow) {
    key = 'syncOffline';
  } else {
    const hit = RULES.find(([, re]) => re.test(probe));
    if (hit) [key] = hit;
  }
  return translate(key, t, FALLBACK[key]);
}

// Progress text after a pull/push, so apps do not format it themselves.
export function syncSummary({ pulled = 0, pushed = 0 } = {}, t) {
  const vars = { pulled, pushed };
  if (typeof t === 'function') {
    try {
      const s = t('syncDone', vars);
      if (typeof s === 'string' && s && s !== 'syncDone') return s;
    } catch (e) { /* fall through to English */ }
  }
  return `Synced: ${pulled} in, ${pushed} out`;
}
