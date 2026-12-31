// Launcher: renders /apps.json into a plain typographic grid.
// No icons, no decoration — the same card language as the landing page.
(function () {
  const KEY = 'portal-lang';
  const LANGS = ['en', 'de', 'ru'];
  const FB = 'en';

  const UI = {
    en: {
      kicker: 'My personal',
      lede: 'Small apps for everyday life. Pick one — nothing to install, your data stays in your own Google Drive.',
      about: 'About me',
      nav_impressum: 'Impressum',
      nav_datenschutz: 'Datenschutz',
      footer_legal: 'Legal',
      empty: 'Could not load the app list. If you opened this file directly, serve it over http:// — absolute paths do not work from file://',
      soon: 'soon',
    },
    de: {
      kicker: 'Mein persönliches',
      lede: 'Kleine Apps für den Alltag. Such dir eine aus — nichts zu installieren, deine Daten bleiben in deinem eigenen Google Drive.',
      about: 'Über mich',
      nav_impressum: 'Impressum',
      nav_datenschutz: 'Datenschutz',
      footer_legal: 'Rechtliches',
      empty: 'Die App-Liste konnte nicht geladen werden. Wenn du die Datei direkt geöffnet hast: über http:// ausliefern — absolute Pfade funktionieren unter file:// nicht',
      soon: 'bald',
    },
    ru: {
      kicker: 'Моё личное',
      lede: 'Маленькие приложения на каждый день. Выбери любое — ничего устанавливать не нужно, данные остаются в твоём Google Drive.',
      about: 'Обо мне',
      nav_impressum: 'Impressum',
      nav_datenschutz: 'Datenschutz',
      footer_legal: 'Правовая информация',
      empty: 'Не удалось загрузить список приложений. Если ты открыла файл напрямую — нужен http://, абсолютные пути из file:// не работают',
      soon: 'скоро',
    },
  };

  let lang = FB;
  try {
    const stored = localStorage.getItem(KEY);
    if (LANGS.includes(stored)) lang = stored;
  } catch (e) {}


  /* Line glyphs for the phone layout — the desktop tiles stay typographic. */
  const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    hanger:   svg('<path d="M12 7.6a2 2 0 1 0-2-2"/><path d="M12 7.6v1.7L3.9 14a1.3 1.3 0 0 0 .7 2.4h14.8a1.3 1.3 0 0 0 .7-2.4L12 9.3z"/>'),
    pot:      svg('<path d="M5 9.5h14v6a3.5 3.5 0 0 1-3.5 3.5h-7A3.5 3.5 0 0 1 5 15.5z"/><path d="M3 9.5h18"/><path d="M9.5 6.2c0-.9.9-1.1.9-2"/><path d="M13.8 6.2c0-.9.9-1.1.9-2"/>'),
    /* Та же шапка повара, что в фавиконе и иконке приложения. */
    chef:     svg('<path d="M6 13.9A4 4 0 0 1 7.4 6.2a5 5 0 0 1 9.2 0A4 4 0 0 1 18 13.9V21H6z"/><path d="M6 17.2h12"/>'),
    moon:     svg('<path d="M20.2 14.6A8.3 8.3 0 0 1 9.4 3.8 8.4 8.4 0 1 0 20.2 14.6z"/>'),
    leaf:     svg('<path d="M4.5 19.5c0-8.5 5.8-13.5 15-13.5 0 9.4-5.6 13.5-13 13.5z"/><path d="M4.5 19.5c3.6-5.6 7.5-8 11.5-9"/>'),
    calendar: svg('<rect x="3.6" y="5.2" width="16.8" height="15.2" rx="3"/><path d="M8.2 3.2v4M15.8 3.2v4M3.6 10.2h16.8"/>'),
    flower:   svg('<circle cx="12" cy="8.2" r="1.9"/><circle cx="8.2" cy="12" r="1.9"/><circle cx="15.8" cy="12" r="1.9"/><circle cx="12" cy="15.8" r="1.9"/><path d="M12 17.7v3.1"/>'),
    note:     svg('<circle cx="7.8" cy="17.2" r="2.4"/><path d="M10.2 17.2V5.4l8.2-1.6v9.2"/><circle cx="16" cy="14.4" r="2.4"/>'),
    book:     svg('<path d="M4.4 5.6A2.6 2.6 0 0 1 7 3h13v14.4H7A2.6 2.6 0 0 0 4.4 20z"/><path d="M4.4 20A2.6 2.6 0 0 1 7 17.4h13V21H7a2.6 2.6 0 0 1-2.6-2.6z"/>'),
    play:     svg('<circle cx="12" cy="12" r="8.6"/><path d="M10.3 8.6l5.4 3.4-5.4 3.4z"/>'),
  };

  const pick = obj => (obj == null ? '' : typeof obj === 'string' ? obj : obj[lang] ?? obj[FB] ?? Object.values(obj)[0] ?? '');

  function applyStatic() {
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const value = UI[lang][el.dataset.i18n];
      if (value) el.textContent = value;
    });
    document.querySelectorAll('[data-i18n-attr]').forEach(el => {
      el.dataset.i18nAttr.split(',').forEach(pair => {
        const parts = pair.split(':');
        if (parts.length === 2) el.setAttribute(parts[0].trim(), UI[lang][parts[1].trim()] || '');
      });
    });
    document.querySelectorAll('[data-lang]').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
    });
  }

  function render(apps) {
    const grid = document.getElementById('grid');
    grid.innerHTML = '';
    for (const app of apps) {
      const soon = app.status === 'soon';
      const external = !!app.external;
      const el = document.createElement(soon ? 'div' : 'a');
      el.className = 'app' + (soon ? ' is-soon' : '');

      if (!soon) {
        el.href = app.path;
        if (external) {
          el.target = '_blank';
          el.rel = 'noopener';
        }
      } else {
        el.setAttribute('aria-disabled', 'true');
      }

      const title = pick(app.title);
      const parts = [pick(app.kind), title, soon ? UI[lang].soon : ''].filter(Boolean);
      el.setAttribute('aria-label', parts.join(' — '));

      el.innerHTML = [
        `<span class="ico">${ICONS[app.icon] || ''}</span>`,
        `<span class="k">${pick(app.kind)}</span>`,
        `<span class="t">${title}</span>`,
        `<span class="desc">${pick(app.desc)}</span>`,
        `<span class="go">${soon ? UI[lang].soon : pick(app.cta) + ' \u2192'}</span>`,
      ].join('');

      const li = document.createElement('li');
      li.appendChild(el);
      grid.appendChild(li);
    }
  }

  function setLang(next) {
    if (!LANGS.includes(next) || next === lang) return;
    lang = next;
    try { localStorage.setItem(KEY, next); } catch (e) {}
    applyStatic();
    load();
  }

  async function load() {
    const empty = document.getElementById('empty');
    try {
      const res = await fetch('/apps.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      const list = Array.isArray(data) ? data : data.apps || [];
      // the launcher lists launchable apps only; songs, books and the
      // YouTube channel stay on the landing page
      render(list.filter(a => a.inLauncher !== false));
      empty.hidden = true;
    } catch (e) {
      empty.hidden = false;
    }
  }

  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-lang]');
    if (btn) setLang(btn.dataset.lang);
  });

  const year = document.getElementById('year');
  if (year) year.textContent = new Date().getFullYear();

  applyStatic();
  load();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
})();
