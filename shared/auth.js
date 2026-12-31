// Google sign-in for the whole portal.
//
// One OAuth client ID, one scope (drive.file), every app on oschubertt.com.
// Add a new app = add nothing here. New *domain* = one line in Google Cloud
// (Authorized JavaScript origins).
//
//   <script src="https://accounts.google.com/gsi/client" async></script>
//   import { createAuth } from '/shared/auth.js';
//   const auth = createAuth({ onChange: () => renderButton() });
//   await auth.signIn();            // user gesture -> popup; session survives reloads
//   auth.getToken();                // current access token or null
//   auth.account();                 // { sub, email, name } of the last sign-in
//
// Access tokens live ~1 hour. They are kept in sessionStorage: same tab only,
// gone when the tab closes. That is what makes Ctrl+F5 harmless — the page
// reloads still signed in, without any Google window. We do *not* try a silent
// sign-in with prompt:'none': Chrome opens and closes a window for it, which
// looked like a glitch on every reload.
//
// The *account* is persisted in localStorage so that a second Google account on
// the same device is detected instead of silently mixing data (see drive.js:
// AccountMismatchError).

export const PORTAL_CLIENT_ID = '625194071268-jjriu70c3ojaogm22a9r7tt62mc4bv3m.apps.googleusercontent.com';
export const PORTAL_SCOPE = 'https://www.googleapis.com/auth/drive.file';

const ACCOUNT_KEY = 'portal-account';
const SESSION_KEY = 'portal-session';
const DRIVE_ABOUT = 'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,permissionId)';

export class AuthError extends Error {
  constructor(code, message) { super(message || code); this.name = 'AuthError'; this.code = code; }
}

function readAccount() {
  try { return JSON.parse(localStorage.getItem(ACCOUNT_KEY) || 'null'); } catch (e) { return null; }
}
function writeAccount(value) {
  try {
    if (value) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(value));
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch (e) {}
}

/* Токен на вкладку: перезагрузка и Ctrl+F5 больше не выкидывают из аккаунта.
   sessionStorage, а не localStorage: закрыл вкладку — токен исчез. */
function readSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v?.token || !v.expiresAt) return null;
    if (Date.now() >= v.expiresAt) { sessionStorage.removeItem(SESSION_KEY); return null; }
    return v;
  } catch (e) { return null; }
}
function writeSession(token, expiresAt) {
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, expiresAt })); } catch (e) {}
}
function dropSession() {
  try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
}

function waitForGis(timeout = 8000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    (function poll() {
      if (window.google?.accounts?.oauth2) return resolve(window.google.accounts.oauth2);
      if (Date.now() - started > timeout) return reject(new AuthError('no_gis', 'Google sign-in library did not load'));
      setTimeout(poll, 120);
    })();
  });
}

export function createAuth({ clientId = PORTAL_CLIENT_ID, scope = PORTAL_SCOPE, onChange, onError, t } = {}) {
  // Shared code must not hardcode a language: the app hands in its own t().
  const tr = (key, fallback) => {
    try {
      const v = typeof t === 'function' ? t(key) : null;
      return typeof v === 'string' && v !== key ? v : fallback;
    } catch (e) { return fallback; }
  };
  const restored = readSession();
  let token = restored?.token || null;
  let tokenExpiresAt = restored?.expiresAt || 0;
  let account = readAccount();
  let tokenClient = null;
  let pending = null;

  const notify = () => { try { onChange?.(state()); } catch (e) { console.warn(e); } };

  function state() {
    return { signedIn: !!token, account, tokenExpiresAt };
  }

  function clearToken() {
    token = null;
    tokenExpiresAt = 0;
    dropSession();
  }

  async function fetchAccount(accessToken) {
    const res = await fetch(DRIVE_ABOUT, { headers: { Authorization: 'Bearer ' + accessToken } });
    if (!res.ok) throw new AuthError('about_failed', 'Drive ' + res.status);
    const data = await res.json();
    const user = data.user || {};
    return {
      sub: user.permissionId || user.emailAddress || 'unknown',
      email: user.emailAddress || '',
      name: user.displayName || '',
    };
  }

  async function ensureClient() {
    if (tokenClient) return tokenClient;
    const oauth2 = await waitForGis();
    tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope,
      callback: () => {}, // replaced per request below
    });
    return tokenClient;
  }

  function requestToken({ prompt = '' } = {}) {
    // GIS allows one in-flight request; keep a single promise.
    if (pending) return pending;
    pending = (async () => {
      const tc = await ensureClient();
      return new Promise((resolve, reject) => {
        // If the popup is blocked the GIS callback never fires and the button
        // looks dead. Fail loudly instead of hanging forever.
        const timer = setTimeout(() => {
          reject(new AuthError('timeout', tr('authTimeout',
            'Google did not respond within 60 seconds. Check that pop-ups are allowed for this site.')));
        }, 60000);
        const done = fn => value => { clearTimeout(timer); fn(value); };

        tc.callback = done(resp => {
          if (resp.error) {
            reject(new AuthError(resp.error, resp.error_description || resp.error));
            return;
          }
          token = resp.access_token;
          // expires_in is in seconds; keep a 60s safety margin
          tokenExpiresAt = Date.now() + Math.max(0, (Number(resp.expires_in) || 3600) - 60) * 1000;
          writeSession(token, tokenExpiresAt);
          resolve(token);
        });
        tc.error_callback = done(err => {
          reject(new AuthError(err?.type || 'popup_failed',
              err?.message || tr('authPopup', 'The Google window was closed or blocked.')));
        });
        try {
          tc.requestAccessToken({ prompt });
        } catch (e) {
          reject(new AuthError('request_failed', e.message));
        }
      });
    })().finally(() => { pending = null; });
    return pending;
  }

  async function signIn() {
    try {
      const accessToken = await requestToken({ prompt: '' });
      const previous = account;
      const fresh = await fetchAccount(accessToken);
      const changed = !!(previous && previous.sub && fresh.sub && previous.sub !== fresh.sub);
      account = fresh;
      writeAccount(account);
      notify();
      return { token: accessToken, account, accountChanged: changed, previousAccount: changed ? previous : null };
    } catch (e) {
      onError?.(e);
      throw e;
    }
  }

  function signOut() {
    const t = token;
    clearToken();
    try {
      if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t, () => {});
    } catch (e) {}
    notify();
  }

  function getToken() {
    if (token && Date.now() >= tokenExpiresAt) {
      clearToken();
      notify();
    }
    return token;
  }

  function rememberAccount(next) {
    account = next;
    writeAccount(account);
    notify();
  }

  return {
    state,
    signIn,
    signOut,
    getToken,
    account: () => account,
    rememberAccount,
    invalidate: () => { clearToken(); notify(); },
    clientId,
    scope,
  };
}
