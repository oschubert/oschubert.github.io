// Description page for one app — the same page for every project, only the
// texts, icon and GIFs differ. Markup stays in <app>/index.html, this file
// wires translations, the GIF gallery and the footer year.
//
//   import { initProjectPage } from '/shared/project.js';
//   initProjectPage({ dict, media: [{ src: 'img/01.gif', cap: 'shot1' }], shots: ['shot1'] });
//
// A GIF that does not exist yet is never requested: while `media` is empty the
// gallery renders placeholders, so no broken tiles and no 404s in the console.

import { createI18n } from '/shared/i18n.js';

export function initProjectPage({ dict, media = [], shots = [], fallback = 'en', titleKey = '' } = {}) {
  const i18n = createI18n({ dict, fallback });
  const box = document.getElementById('gallery');

  function renderGallery() {
    if (!box) return;
    box.innerHTML = '';
    const total = Math.max(media.length, shots.length);
    for (let i = 0; i < total; i += 1) {
      const item = media[i];
      const key = item?.cap || shots[i];
      const fig = document.createElement('figure');
      fig.className = 'shot';

      const caption = document.createElement('figcaption');
      caption.textContent = key ? i18n.t(key) : '';

      if (item?.src) {
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.decoding = 'async';
        img.width = 960;
        img.height = 720;
        img.alt = key ? i18n.t(key) : '';
        img.src = item.src;
        img.addEventListener('error', () => {
          fig.classList.add('is-empty');
          fig.dataset.empty = i18n.t('shot_empty');
          img.remove();
        });
        fig.append(img);
      } else {
        fig.classList.add('is-empty');
        fig.dataset.empty = i18n.t('shot_empty');
      }

      fig.append(caption);
      box.append(fig);
    }
  }

  function applyAll() {
    document.documentElement.lang = i18n.lang;
    if (titleKey) document.title = i18n.t(titleKey);
    i18n.applyStaticTexts();
    renderGallery();
  }

  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-lang]');
    if (btn) i18n.setLang(btn.dataset.lang);
  });

  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  i18n.onChange(applyAll);
  applyAll();
  return i18n;
}
