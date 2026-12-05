// Хранение на устройстве: настройки, избранное, заметки, скрытые места, кэш.

const NS = 'kp:';
function read(name, fallback) {
  try {
    const raw = localStorage.getItem(NS + name);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}
function write(name, value) {
  try { localStorage.setItem(NS + name, JSON.stringify(value)); return true; } catch { return false; }
}

export const DEFAULT_SETTINGS = {
  key: '',
  demo: false,
  travel: 'both', // both | walk
  stations: true, // искать и у соседних станций метро
  maxMin: 20,
  cat: 'restaurant',
  minRating: 0,
  prices: [], // 1..4
  openOnArrival: true,
  sort: 'balance', // balance | time | rating
};

export const settings = Object.assign({}, DEFAULT_SETTINGS, read('settings', {}));
export function saveSettings(patch) {
  Object.assign(settings, patch);
  write('settings', settings);
}

// saved[id] = { snap, fav, note, dishes:[{t, fav}], hidden, savedAt, updatedAt }
export const saved = read('saved', {});
export function persistSaved() { write('saved', saved); }

/** Компактный снимок места, чтобы избранное работало без запросов */
export function snapshot(p) {
  return {
    id: p.id,
    displayName: p.displayName,
    primaryType: p.primaryType,
    primaryTypeDisplayName: p.primaryTypeDisplayName,
    types: p.types,
    location: p.location,
    rating: p.rating,
    userRatingCount: p.userRatingCount,
    priceLevel: p.priceLevel,
    priceRange: p.priceRange,
    regularOpeningHours: p.regularOpeningHours ? { periods: p.regularOpeningHours.periods, weekdayDescriptions: p.regularOpeningHours.weekdayDescriptions } : undefined,
    utcOffsetMinutes: p.utcOffsetMinutes,
    shortFormattedAddress: p.shortFormattedAddress || p.formattedAddress,
    googleMapsUri: p.googleMapsUri,
    nationalPhoneNumber: p.nationalPhoneNumber,
    websiteUri: p.websiteUri,
    demo: p.demo,
  };
}

export function entry(id) { return saved[id]; }
export function upsert(p, patch) {
  const now = Date.now();
  const cur = saved[p.id] || { fav: false, note: '', dishes: [], hidden: false, savedAt: now };
  saved[p.id] = Object.assign(cur, patch, { snap: snapshot(p.snap ? p.snap : p), updatedAt: now });
  const e = saved[p.id];
  if (!e.fav && !e.note && !e.dishes.length && !e.hidden) delete saved[p.id];
  persistSaved();
  return saved[p.id];
}
export const isKept = (e) => e && (e.fav || e.note || e.dishes?.length) && !e.hidden;

// Последние места «где я»
export const recents = read('recents', []);
export function addRecent(loc) {
  const i = recents.findIndex((r) => Math.abs(r.lat - loc.lat) < 1e-4 && Math.abs(r.lng - loc.lng) < 1e-4);
  if (i >= 0) recents.splice(i, 1);
  recents.unshift({ lat: loc.lat, lng: loc.lng, label: loc.label, sub: loc.sub || '' });
  recents.length = Math.min(recents.length, 8);
  write('recents', recents);
}
export const lastOrigin = () => read('origin', null);
export const saveOrigin = (o) => write('origin', { ...o, at: Date.now() });

// Кэш с временем жизни
export function cacheGet(k) {
  const c = read('c:' + k, null);
  if (!c || c.exp < Date.now()) return null;
  return c.v;
}
export function cacheSet(k, v, ttlMs) {
  if (!write('c:' + k, { v, exp: Date.now() + ttlMs })) {
    clearCache(); // переполнение — чистим и пробуем ещё раз
    write('c:' + k, { v, exp: Date.now() + ttlMs });
  }
}
export function clearCache() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(NS + 'c:')).forEach((k) => localStorage.removeItem(k));
  } catch { /* нет доступа */ }
}

export function exportData() {
  return JSON.stringify({ app: 'kuda-poest', version: 1, exportedAt: new Date().toISOString(), saved, recents }, null, 2);
}
export function importData(text) {
  const data = JSON.parse(text);
  if (!data || typeof data.saved !== 'object') throw new Error('Это не файл копии «Куда поесть»');
  let n = 0;
  for (const [id, e] of Object.entries(data.saved)) {
    if (!e?.snap) continue;
    const cur = saved[id];
    if (!cur || (e.updatedAt || 0) > (cur.updatedAt || 0)) { saved[id] = e; n++; }
  }
  persistSaved();
  if (Array.isArray(data.recents)) for (const r of data.recents.slice().reverse()) addRecent(r);
  return n;
}
