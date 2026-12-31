// Every icon is one inline SVG line set: no icon font, no sprite request.
// Thickness 1.8, size 17 — same proportions as the portal.

// ===== Иконки: одна линия, толщина 1.8 =====
const SVG = body => `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const ICON_HEART = SVG('<path d="M12 21s-7.5-4.6-9.5-9.1C1.1 8.6 2.6 5 6 5c2.1 0 3.4 1.2 4.1 2.3L12 9l1.9-1.7C14.6 6.2 15.9 5 18 5c3.4 0 4.9 3.6 3.5 6.9C19.5 16.4 12 21 12 21z"/>');
export const ICON_CART = on => SVG(`<path d="M6 2.5 3.5 6v13.5a1.8 1.8 0 0 0 1.8 1.8h13.4a1.8 1.8 0 0 0 1.8-1.8V6L18 2.5z"/><path d="M3.5 6h17"/><path d="M15 10a3 3 0 0 1-6 0"/>${on ? '<path d="m9.4 15.2 1.9 1.9 3.4-3.6"/>' : ''}`);
export const ICON_SHARE = SVG('<circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="m8.4 13.2 7.2 4.1M15.6 6.7 8.4 10.8"/>');
export const ICON_TRASH = SVG('<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>');
export const ICON_SUN = SVG('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.3M12 19.2v2.3M4.7 4.7l1.6 1.6M17.7 17.7l1.6 1.6M2.5 12h2.3M19.2 12h2.3M4.7 19.3l1.6-1.6M17.7 6.3l1.6-1.6"/>');
export const ICON_MOON = SVG('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>');
export const ICON_DICE = SVG('<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><circle cx="8.5" cy="8.5" r="0.6" fill="currentColor"/><circle cx="12" cy="12" r="0.6" fill="currentColor"/><circle cx="15.5" cy="15.5" r="0.6" fill="currentColor"/>');
export const ICON_PERSON = SVG('<circle cx="12" cy="7.5" r="3.5"/><path d="M5 20.5c0-3.9 3.1-6.5 7-6.5s7 2.6 7 6.5"/>');
export const ICON_GRID = SVG('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>');
export const SEASON_ICON = {
  spring: SVG('<path d="M12 21v-8"/><path d="M12 13c0-3.5-2.2-5.8-6.5-6 .2 3.7 2.4 6 6.5 6z"/><path d="M12 11.5c0-3.2 2-5.5 6.5-5.7-.2 3.5-2.3 5.7-6.5 5.7z"/>'),
  summer: ICON_SUN,
  autumn: SVG('<path d="M5 19c0-8 5-13 14-14 0 9-5 14-14 14z"/><path d="M5 19l7-7"/>'),
  winter: SVG('<path d="M12 2.5v19M3.6 7.2l16.8 9.6M3.6 16.8l16.8-9.6"/><path d="M9.5 4l2.5 2 2.5-2M9.5 20l2.5-2 2.5 2"/>')
};
