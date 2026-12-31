// Service worker for the portal shell. Deliberately small:
// - navigations: network first, fall back to the cached launcher when offline
// - static assets: stale-while-revalidate
// - never caches Drive API calls or non-GET requests
const VERSION = 'cu-v53';
const SHELL = [
  '/apps/',
  '/apps/launcher.css',
  '/apps/launcher.js',
  '/apps.json',
  '/shared/theme.css',
  '/shared/shell.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/shared/brand.css',
  '/icons/favicon-32.png',
  '/icons/apple-touch-icon-180.png',
  '/shared/fonts/Manrope-VariableFont_wght.ttf',
  /* apps: the page shell only — их данные и картинки кэшируются по запросу,
     иначе первый install тянул бы 32 МБ фотографий */
  '/wardrobe-app/app/',
  '/recipes-app/',
  '/recipes-app/app/',
  '/recipes-app/manifest.webmanifest',
  '/cycle-app/',
  '/cycle-app/app/',
  '/cycle-app/manifest.webmanifest',
  /* иконки, которые лаунчер показывает на телефоне */
  '/wardrobe-app/icons/icon-192.png',
  '/recipes-app/icons/icon-192.png',
  '/cycle-app/icons/icon-192.png',
  '/wardrobe-app/icons/glyph.png',
  '/recipes-app/icons/glyph.png',
  '/cycle-app/icons/glyph.png',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(VERSION).then(c => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then(hit => hit || caches.match('/apps/')))
    );
    return;
  }

  // Shared modules are imported without a version query, so serve them network
  // first: a cached copy would otherwise run the old sync engine once per load.
  if (url.pathname.startsWith('/shared/') && !url.pathname.startsWith('/shared/fonts/')) {
    e.respondWith(
      fetch(req)
        .then(res => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(VERSION).then(c => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(hit => {
      const network = fetch(req)
        .then(res => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(VERSION).then(c => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || network;
    })
  );
});
