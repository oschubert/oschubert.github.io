// Shared top bar for every app: back to the portal, app title, sign-in, theme.
// No dependencies and no ES module on purpose, so any page can use it:
//   <script src="/shared/shell.js" defer></script>
//   <script>window.addEventListener('DOMContentLoaded', () => PortalShell.mount({
//     appId: 'wardrobe-app', title: 'Wardrobe'
//   }));</script>
//
// The bar owns structure and behaviour only: no colours, no font, no accent.
// Everything visual comes from theme.css, every word from the app through
// setLabels(), so the header speaks the same language as the page.
//
// The bar is UI only. The sign-in button dispatches a `portal:signin` event and
// the app decides what to do with auth.js — shell.js never touches the token.
// Same for languages: the bar draws the switcher, the app owns the words. A click
// dispatches `portal:lang` with { lang }; the app calls setLang() to paint it.
(function () {
  // Link back to the launcher reads as "all apps": four rounded cells.
  const ICON_APPS =
    '<svg class="p-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<rect x="3.2" y="3.2" width="7.2" height="7.2" rx="2"/>'
    + '<rect x="13.6" y="3.2" width="7.2" height="7.2" rx="2"/>'
    + '<rect x="3.2" y="13.6" width="7.2" height="7.2" rx="2"/>'
    + '<rect x="13.6" y="13.6" width="7.2" height="7.2" rx="2"/></svg>';
  // Google «G» on the sign-in button: it reads as "sign in with Google" without
  // words, and it is the same glyph the welcome dialog uses.
  const ICON_GOOGLE =
    '<svg class="p-icon" viewBox="0 0 24 24" aria-hidden="true">'
    + '<path fill="currentColor" d="M21.35 11.1H12v2.98h5.35c-.23 1.4-1.6 4.1-5.35 4.1-3.22 0-5.85-2.67-5.85-5.95S8.78 6.28 12 6.28c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.7 3.73 14.6 2.8 12 2.8 6.92 2.8 2.8 6.92 2.8 12S6.92 21.2 12 21.2c5.27 0 8.77-3.7 8.77-8.92 0-.6-.07-1.06-.15-1.18z"/></svg>';
  const ICON_MOON =
    '<svg class="p-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  const ICON_SUN =
    '<svg class="p-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">'
    + '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';

  const ICON_LOGOUT =
    '<svg class="p-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M15 17l5-5-5-5"/><path d="M20 12H9"/><path d="M12 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6"/></svg>';

  const THEME_KEY = 'portal-theme';

  // Current state of the auth area. The app drives it through the
  // `portal:auth` event or PortalShell.setSignedIn(), so the header never shows
  // "sign in" while the app is already syncing.
  const LANGS = ['en', 'de', 'ru'];

  let headerEl = null;
  let signedIn = false;
  let lang = LANGS[0];
  let words = {
    signIn: 'Sign in', signedIn: 'Synced', signOut: 'Sign out',
    menu: 'All apps', theme: 'Theme', language: 'Language',
  };

  function paintAuth() {
    if (!headerEl) return;
    const btn = headerEl.querySelector('#pSignIn');
    if (btn) {
      btn.setAttribute('aria-pressed', String(signedIn));
      const span = btn.querySelector('span');
      if (span) span.textContent = signedIn ? words.signedIn : words.signIn;
      btn.setAttribute('aria-label', signedIn ? words.signedIn : words.signIn);
    }
    const brand = headerEl.querySelector('.p-shell__brand');
    if (brand) brand.setAttribute('aria-label', words.menu);
    const themeBtn = headerEl.querySelector('#pTheme');
    if (themeBtn) {
      themeBtn.setAttribute('aria-label', words.theme);
      themeBtn.title = words.theme;
    }
    const out = headerEl.querySelector('#pSignOut');
    if (out) {
      out.hidden = !signedIn;
      out.setAttribute('aria-label', words.signOut);
      out.title = words.signOut;
    }
  }

  function paintLang() {
    if (!headerEl) return;
    headerEl.querySelectorAll('[data-lang]').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
    });
    const group = headerEl.querySelector('.p-shell__lang');
    if (group) group.setAttribute('aria-label', words.language);
  }

  function currentTheme() {
    const stored = (() => { try { return localStorage.getItem(THEME_KEY); } catch (e) { return null; } })();
    if (stored) return stored;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
  }

  function mount({
    appId, title, signedIn: signedInArg = false, showTheme = true, showSignIn = true,
    labels, langs = LANGS, lang: langArg,
  }) {
    applyTheme(currentTheme());

    const header = document.createElement('header');
    header.className = 'p-shell';
    header.innerHTML = [
      '<div class="p-shell__inner">',
      '<a class="p-shell__brand" href="/apps/">',
      `<span class="p-shell__apps">${ICON_APPS}</span>`,
      '</a>',
      `<h1 class="p-shell__title">${title || appId || 'App'}</h1>`,
      '<span class="p-shell__spacer"></span>',
      langs.length
        ? '<div class="p-shell__lang" role="group">'
          + langs.map(code => `<button type="button" data-lang="${code}" aria-pressed="false">${code.toUpperCase()}</button>`).join('')
          + '</div>'
        : '',
      showSignIn
        ? `<button type="button" class="p-btn" id="pSignIn" aria-pressed="${signedIn}">${ICON_GOOGLE}<span></span></button>`
          + `<button type="button" class="p-icon-btn" id="pSignOut" hidden>${ICON_LOGOUT}</button>`
        : '',
      showTheme ? `<button type="button" class="p-icon-btn" id="pTheme">${ICON_MOON}</button>` : '',
      '</div>',
    ].filter(Boolean).join('');

    // Шапка — первый элемент страницы: у части приложений своя панель над
    // <main>, и вставка «перед main» ставила шапку между ней и контентом.
    document.body.prepend(header);

    // Год в подвале: одно место на весь портал вместо скрипта в каждой странице.
    const year = document.getElementById('year');
    if (year) year.textContent = String(new Date().getFullYear());

    const themeBtn = header.querySelector('#pTheme');
    if (themeBtn) {
      const paint = () => {
        const dark = document.documentElement.dataset.theme === 'dark';
        themeBtn.innerHTML = dark ? ICON_SUN : ICON_MOON;
        themeBtn.setAttribute('aria-pressed', String(dark));
      };
      paint();
      themeBtn.addEventListener('click', () => {
        applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
        paint();
        document.dispatchEvent(new CustomEvent('portal:theme'));
      });
    }

    headerEl = header;
    signedIn = !!signedInArg;
    lang = langs.includes(langArg) ? langArg : (langs[0] || LANGS[0]);
    words = { ...words, ...(labels || {}) };
    paintAuth();
    paintLang();

    header.querySelectorAll('[data-lang]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.dispatchEvent(new CustomEvent('portal:lang', { detail: { lang: btn.dataset.lang } }));
      });
    });

    const signBtn = header.querySelector('#pSignIn');
    if (signBtn) {
      signBtn.addEventListener('click', () => {
        document.dispatchEvent(new CustomEvent('portal:signin', { detail: { appId } }));
      });
    }
    const outBtn = header.querySelector('#pSignOut');
    if (outBtn) {
      outBtn.addEventListener('click', () => {
        document.dispatchEvent(new CustomEvent('portal:signout', { detail: { appId } }));
      });
    }

    return header;
  }

  window.PortalShell = {
    mount,
    applyTheme,
    currentTheme,
    setSignedIn(next) { signedIn = !!next; paintAuth(); },
    setLabels(next) { words = { ...words, ...(next || {}) }; paintAuth(); paintLang(); },
    setLang(next) { lang = String(next || ''); paintLang(); },
  };

  document.addEventListener('portal:auth', e => {
    window.PortalShell.setSignedIn(!!e.detail?.signedIn);
  });
})();
