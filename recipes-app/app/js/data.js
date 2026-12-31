// Recipe content, split by season: four JSON files of ~260 KB instead of one
// 1.4 MB script that blocks parsing. The current season loads first so the day
// page can paint, the other three follow in the background.
//
// The files are older than any user data — they never change per user, so they
// are simply fetched and kept in memory (the service worker caches the URLs).

const BASE = new URL('../data/', import.meta.url);
const cache = new Map();

function load(name) {
  if (!cache.has(name)) {
    cache.set(name, fetch(new URL(name, BASE)).then(res => {
      if (!res.ok) throw new Error(`${name}: ${res.status}`);
      return res.json();
    }));
  }
  return cache.get(name);
}

export const SEASON_KEYS = ['spring', 'summer', 'autumn', 'winter'];

export const loadMenu = () => load('menu.json');
export const loadSeason = season => load(`season-${season}.json`);

export async function loadAllSeasons() {
  const parts = await Promise.all(SEASON_KEYS.map(s => loadSeason(s)));
  return Object.assign({}, ...parts);
}
