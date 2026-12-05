import {
  CATS, catById, classify, placeName, priceLevelNum, PRICE_WORD, priceRangeText, distanceM, estimateMinutes,
  pickBest, bayesRating, balanceScore, verdict, departureMs, clock, plural, fmtCount, fmtDist, fmtShort,
} from './logic.js?v=5';
import { createGoogleApi, explainError, checkKey, ApiError } from './google.js?v=5';
import { createDemoApi, DEMO_CENTER } from './demo.js?v=5';
import * as store from './store.js?v=5';

const { settings, saved } = store;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = (id, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const ll = (p) => ({ lat: p.location.latitude, lng: p.location.longitude });
const fin = Number.isFinite;

const TYPE_RU = {
  restaurant: 'Ресторан', fast_food_restaurant: 'Фастфуд', hamburger_restaurant: 'Бургеры', sandwich_shop: 'Сэндвичи', meal_takeaway: 'Еда навынос',
  food_court: 'Фуд-корт', deli: 'Деликатесы', cafe: 'Кафе', coffee_shop: 'Кофейня', bakery: 'Пекарня', tea_house: 'Чайная', dessert_shop: 'Десерты',
  ice_cream_shop: 'Мороженое', breakfast_restaurant: 'Завтраки', brunch_restaurant: 'Бранчи', bar: 'Бар', pub: 'Паб', wine_bar: 'Винный бар',
  pizza_restaurant: 'Пиццерия', sushi_restaurant: 'Суши', italian_restaurant: 'Итальянская кухня', japanese_restaurant: 'Японская кухня',
  chinese_restaurant: 'Китайская кухня', steak_house: 'Стейк-хаус', seafood_restaurant: 'Морепродукты', fine_dining_restaurant: 'Высокая кухня',
  turkish_restaurant: 'Турецкая кухня', middle_eastern_restaurant: 'Ближневосточная кухня', asian_restaurant: 'Азиатская кухня',
  vegan_restaurant: 'Веганская кухня', vegetarian_restaurant: 'Вегетарианская кухня', french_restaurant: 'Французская кухня',
};
const typeLabel = (p) => p.primaryTypeDisplayName?.text || TYPE_RU[p.primaryType] || '';
const PRICE_SHORT = ['', 'недорого', 'средне', 'дорого', 'очень дорого'];
const SORTS = { balance: ['Баланс', 'хороший рейтинг и недалеко'], time: ['Ближе', 'по времени в пути до двери'], rating: ['Лучше', 'по рейтингу с учётом числа отзывов'] };

// ---------- Состояние ----------
const S = {
  tab: 'search', origin: null, when: { mode: 'now' }, results: null, loading: false, phase: '', error: null,
  showFar: false, showClosed: false, seq: 0, detail: null, savedTimes: null, savedQuery: '', keyCheck: null, map: null,
  sel: null, pins: [], fitKey: null,
};

const isDemo = () => settings.demo || !settings.key;
let apiCache = null, demoApi = null;
function getApi() {
  const id = isDemo() ? 'demo' : 'g:' + settings.key;
  if (!apiCache || apiCache.id !== id) apiCache = { id, api: isDemo() ? (demoApi ||= createDemoApi()) : createGoogleApi(settings.key) };
  return apiCache.api;
}
const apiFor = (placeId) => (String(placeId).startsWith('demo-') ? (demoApi ||= createDemoApi()) : getApi());
const isKeyError = (e) => e instanceof ApiError && /KEY|BILLING|SERVICE_DISABLED|accessNotConfigured|PERMISSION/.test(e.reason || '');

// ---------- Где и когда ----------
function setOrigin(o, { save = true, run = true } = {}) {
  S.origin = o;
  S.savedTimes = null;
  if (save && o.source !== 'demo') { store.saveOrigin(o); if (o.source === 'manual') store.addRecent(o); }
  renderHeader();
  if (run) search();
}

function locate() {
  if (!('geolocation' in navigator)) return pickOrigin('На этом устройстве нет геолокации — выбери место вручную.');
  S.loading = true; S.phase = 'Определяю, где ты…'; S.error = null;
  $('#origin-label').textContent = 'Определяю, где ты…'; $('#origin-sub').textContent = '';
  renderResults();
  navigator.geolocation.getCurrentPosition(
    (pos) => setOrigin({ lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'Я здесь', sub: `точность ~${Math.round(pos.coords.accuracy)} м`, source: 'gps' }),
    (err) => {
      S.loading = false;
      const last = store.lastOrigin();
      if (last && !S.origin) { setOrigin(last, { save: false }); toast('Не удалось определить место — беру последнее'); }
      else pickOrigin(err.code === 1 ? 'Нет доступа к геолокации. Разреши его для этого сайта в настройках браузера или выбери место вручную.' : 'Не получилось определить, где ты. Выбери место вручную.');
      renderResults();
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
  );
}

function whenLabel() {
  const w = S.when;
  if (w.mode === 'in') return w.minutes >= 60 ? `Через ${w.minutes / 60} ч` : `Через ${w.minutes} мин`;
  if (w.mode === 'at') return `К ${w.at}`;
  return 'Сейчас';
}

function renderHeader() {
  const o = S.origin;
  $('#origin-label').textContent = o ? o.label : 'Где ты?';
  $('#origin-sub').textContent = o ? o.sub || '' : 'нажми, чтобы выбрать';
  $('#when-label').textContent = whenLabel();
  $('#cats').innerHTML = CATS.map((c) => `<button class="cat ${settings.cat === c.id ? 'on' : ''}" data-cat="${c.id}" title="${esc(c.hint)}">${esc(c.label)}</button>`).join('');
}

// ---------- Поиск ----------
async function getStations(a, origin) {
  const k = `st2:${a.kind}:${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}`;
  let st = store.cacheGet(k);
  if (!st) {
    st = await a.stations(origin, Math.min(4000, Math.max(1500, settings.maxMin * 160)));
    store.cacheSet(k, st, 30 * 86400e3);
  }
  // пересадочные узлы — одна точка
  const kept = [];
  for (const s of st) if (!kept.some((k2) => distanceM(ll(k2), ll(s)) < 300)) kept.push(s);
  return kept;
}

async function findPlaces(a, cat, origin) {
  const c = catById(cat);
  const walkOnly = settings.travel === 'walk';
  const radius = walkOnly ? Math.min(2000, settings.maxMin * 80) : 1000;
  // Google отдаёт не больше 20 мест за запрос, поэтому спрашиваем несколько раз:
  // самые популярные вокруг, самые близкие вокруг и у каждой соседней станции.
  // Списки мест кэшируем на сутки — время в пути и «открыто ли» всё равно считаются заново.
  const q = async (center, r, rank = 'POPULARITY') => {
    const k = `nb:${a.kind}:${cat}:${center.lat.toFixed(4)},${center.lng.toFixed(4)}:${Math.round(r)}:${rank}`;
    const hit = a.kind !== 'demo' && store.cacheGet(k);
    if (hit) return hit;
    const list = await a.nearby({ center, radius: r, include: c.include, excludePrimary: c.exclude, rank });
    if (a.kind !== 'demo') store.cacheSet(k, list, 86400e3);
    return list;
  };
  const jobs = [q(origin, radius), q(origin, radius, 'DISTANCE')];
  let stations = [];
  if (!walkOnly && settings.stations) {
    try { stations = await getStations(a, origin); } catch (e) { if (isKeyError(e)) throw e; }
    const hubs = stations.filter((s) => distanceM(origin, ll(s)) > 450).slice(0, 6);
    for (const s of hubs) jobs.push(q(ll(s), 600));
    const mine = stations.find((s) => distanceM(origin, ll(s)) <= 600);
    if (mine && S.origin === origin && origin.source === 'gps') {
      origin.sub = `рядом ст. ${mine.displayName?.text || ''}`;
      renderHeader();
    }
    stations = hubs;
  }
  const lists = await Promise.allSettled(jobs);
  if (lists.every((r) => r.status === 'rejected')) throw lists[0].reason;
  const seen = new Map();
  for (const r of lists) if (r.status === 'fulfilled') for (const p of r.value) if (!seen.has(p.id)) seen.set(p.id, p);
  const places = [...seen.values()].filter((p) => p.location && !/CLOSED/.test(p.businessStatus || '') && classify(p) === cat);
  return { places, stations };
}

async function travelTimes(a, origin, places, departMs) {
  const walkOnly = settings.travel === 'walk';
  const map = {};
  const est = places.map((p) => {
    const d = distanceM(origin, ll(p));
    const e = estimateMinutes(d);
    map[p.id] = { walk: e.walk, transit: walkOnly ? NaN : e.transit, dist: d, src: 'est' };
    return { p, d, e };
  });
  const limit = settings.maxMin * 2 + 10;
  const cand = est.filter((x) => (walkOnly ? x.e.walk : x.e.best) <= limit).sort((x, y) => x.d - y.d).slice(0, 100);
  let err = null;
  if (cand.length) {
    const walkC = cand.filter((x) => x.d <= 3000);
    const [w, t] = await Promise.allSettled([
      walkC.length ? a.matrix(origin, walkC.map((x) => ll(x.p)), 'WALK', departMs) : [],
      walkOnly ? [] : a.matrix(origin, cand.map((x) => ll(x.p)), 'TRANSIT', departMs),
    ]);
    if (w.status === 'fulfilled') walkC.forEach((x, i) => {
      const r = w.value[i], m = map[x.p.id];
      if (fin(r?.minutes)) { m.walk = r.minutes; m.walkM = r.meters; m.src = 'api'; }
    }); else err = w.reason;
    if (!walkOnly) {
      if (t.status === 'fulfilled') cand.forEach((x, i) => {
        const m = map[x.p.id];
        m.transit = fin(t.value[i]?.minutes) ? t.value[i].minutes : NaN;
        m.src = 'api';
      }); else err = t.reason;
    }
  }
  for (const id in map) {
    const m = map[id];
    const b = pickBest(m.walk, walkOnly ? NaN : m.transit);
    m.best = b.best; m.mode = b.mode;
  }
  return { map, err };
}

function itemOf(p, t, departMs) {
  const arr = departMs + (t && fin(t.best) ? t.best : 0) * 60000;
  const cat = classify(p);
  return { p, t: t || { best: NaN }, st: verdict(p, departMs, arr, cat === 'other' ? settings.cat : cat), arrive: arr };
}
function revive(data) {
  const departMs = departureMs(S.when);
  const items = data.places.map((p) => itemOf(p, data.times[p.id], departMs));
  return { ...data, departMs, items };
}

async function search(force = false) {
  if (!S.origin) return;
  const seq = ++S.seq;
  const departMs = departureMs(S.when);
  const key = [isDemo() ? 'demo' : 'g', settings.cat, S.origin.lat.toFixed(3), S.origin.lng.toFixed(3), settings.travel, settings.stations ? 1 : 0, settings.maxMin, Math.round(departMs / 600000)].join('|');
  S.showFar = false; S.showClosed = false; S.error = null;
  const cached = !force && store.cacheGet('r:' + key);
  if (cached) { S.results = revive(cached); S.loading = false; renderResults(); return; }
  S.loading = true; S.phase = 'Ищу места рядом и у соседних станций…'; renderResults();
  if (S.tab === 'map') renderMap();
  try {
    const a = getApi();
    const { places, stations } = await findPlaces(a, settings.cat, S.origin);
    if (seq !== S.seq) return;
    S.phase = `Нашёл ${places.length} ${plural(places.length, 'место', 'места', 'мест')}. Считаю реальное время в пути…`; renderResults();
    const tt = await travelTimes(a, S.origin, places, departMs);
    if (seq !== S.seq) return;
    const data = { key, places, times: tt.map, routesErr: tt.err ? explainError(tt.err) : null, stations: stations.map((s) => s.displayName?.text).filter(Boolean) };
    if (!tt.err) store.cacheSet('r:' + key, data, 10 * 60000);
    S.results = revive(data);
  } catch (e) {
    if (seq !== S.seq) return;
    S.error = { msg: explainError(e), key: isKeyError(e) };
    console.error(e);
  } finally {
    if (seq === S.seq) { S.loading = false; renderResults(); if (S.tab === 'map') renderMap(); }
  }
}

// ---------- Фильтры ----------
const sorters = {
  time: (a, b) => a.t.best - b.t.best || bayesRating(b.p) - bayesRating(a.p),
  rating: (a, b) => bayesRating(b.p) - bayesRating(a.p),
  balance: (a, b) => balanceScore(b.p, b.t.best) - balanceScore(a.p, a.t.best),
};
function filtered() {
  const all = (S.results?.items || []).filter((x) => !saved[x.p.id]?.hidden);
  let list = all.filter((x) => (!settings.minRating || (x.p.rating || 0) >= settings.minRating)
    && (!settings.prices.length || !priceLevelNum(x.p) || settings.prices.includes(priceLevelNum(x.p))));
  const bad = (x) => x.st.color === 'red' || x.st.color === 'grey';
  const inTime = (x) => x.t.best <= settings.maxMin;
  const red = settings.openOnArrival ? list.filter((x) => x.st.color === 'red' && inTime(x)).sort(sorters.time) : [];
  const closed = settings.openOnArrival ? list.filter((x) => x.st.color === 'grey' && inTime(x)).sort(sorters.time) : [];
  if (settings.openOnArrival) list = list.filter((x) => !bad(x));
  const sort = sorters[settings.sort] || sorters.balance;
  const near = list.filter(inTime).sort(sort);
  const far = list.filter((x) => !inTime(x)).sort(sorters.time);
  return { near, far, red, closed, total: all.length };
}

function renderFilters() {
  const pr = settings.prices.length ? settings.prices.slice().sort().map((l) => PRICE_SHORT[l]).join(', ') : 'Любая цена';
  $('#filters').innerHTML = `
    <button class="chip on" data-act="f-time">${icon('clock')}до ${settings.maxMin} мин</button>
    <button class="chip ${settings.prices.length ? 'on' : ''}" data-act="f-price">${esc(pr)}</button>
    <button class="chip ${settings.minRating ? 'on' : ''}" data-act="f-rating">${icon('star')}${settings.minRating ? settings.minRating.toFixed(1).replace('.', ',') + '+' : 'Любой рейтинг'}</button>
    <button class="chip ${settings.openOnArrival ? 'on' : ''}" data-act="f-open">Открыто к приходу</button>
    <button class="chip" data-act="f-sort">Сначала: ${SORTS[settings.sort]?.[0].toLowerCase() || 'баланс'}</button>
    <button class="chip" data-act="refresh" aria-label="Обновить">${icon('refresh')}</button>`;
}

// ---------- Карточки ----------
function priceHtml(p) {
  const r = priceRangeText(p);
  if (r) return `<span class="price">${esc(r)}</span>`;
  const l = priceLevelNum(p);
  return l ? `<span class="price">${PRICE_WORD[l]}</span>` : '';
}
function ratingHtml(p) {
  if (!p.rating) return '<span>нет оценок</span>';
  return `<span class="rt">${icon('star')}${p.rating.toFixed(1).replace('.', ',')}</span><span>${fmtCount(p.userRatingCount)}&nbsp;${plural(p.userRatingCount || 0, 'отзыв', 'отзыва', 'отзывов')}</span>`;
}
function timeBlock(t) {
  if (!t || !fin(t.best)) return `<div class="tb none"><span class="n">—</span><span class="u">мин</span></div>`;
  const cls = t.src === 'est' ? 'est' : t.mode === 'WALK' ? 'walk' : '';
  const n = Math.max(1, Math.round(t.best));
  return `<div class="tb ${cls}" title="${t.src === 'est' ? 'примерно, по расстоянию' : 'по данным Google'}"><span class="n">${t.src === 'est' ? '≈' : ''}${n}</span><span class="u">${icon(t.mode === 'WALK' ? 'walk' : 'metro')}мин</span></div>`;
}
function mineHtml(id) {
  const e = saved[id];
  if (!e) return '';
  const favs = e.dishes.filter((d) => d.fav).map((d) => d.t);
  const txt = favs.length ? favs.join(', ') : e.dishes.length ? e.dishes.map((d) => d.t).join(', ') : e.note;
  return txt ? `<div class="mine">${icon('heart-f')}<span>${esc(txt.length > 80 ? txt.slice(0, 78) + '…' : txt)}</span></div>` : '';
}
function cardHtml(x) {
  const { p, t, st } = x;
  const fav = saved[p.id]?.fav;
  const arrive = fin(t?.best) ? `<span class="mute"> · будешь в ${clock(x.arrive)}</span>` : '';
  const type = typeLabel(p);
  return `<article class="card" data-open="${esc(p.id)}" tabindex="0" aria-label="${esc(placeName(p))}">
    ${timeBlock(t)}
    <div class="body">
      <div class="name">${esc(placeName(p))}</div>
      <div class="meta">${type ? `<span>${esc(type)}</span>` : ''}${ratingHtml(p)}${priceHtml(p)}</div>
      <div class="st ${st.color}"><span>${esc(st.text)}${arrive}</span></div>
      ${mineHtml(p.id)}
    </div>
    <button class="fav ${fav ? 'on' : ''}" data-fav="${esc(p.id)}" aria-label="${fav ? 'Убрать из избранного' : 'В избранное'}" aria-pressed="${!!fav}">${icon(fav ? 'heart-f' : 'heart')}</button>
  </article>`;
}

function bannerHtml() {
  const out = [];
  if (isDemo()) out.push(`<div class="banner demo"><div><b>Демо:</b> район и заведения вымышленные.</div><button class="btn" data-tab="settings">Подключить настоящие</button></div>`);
  if (S.results?.routesErr && !S.loading) out.push(`<div class="banner err"><div><b>Время примерное (≈), по расстоянию.</b> ${esc(S.results.routesErr)}</div></div>`);
  return out.join('');
}

function stateHtml(title, text, btn = '') {
  return `<div class="state"><b>${esc(title)}</b>${esc(text)}${btn ? `<div style="margin-top:16px">${btn}</div>` : ''}</div>`;
}

function renderResults() {
  $('#banner').innerHTML = bannerHtml();
  const box = $('#results');
  if (S.loading) {
    box.innerHTML = `<div class="progress"><i></i></div><p class="mute small">${esc(S.phase)}</p>${'<div class="skel"></div>'.repeat(4)}`;
    return;
  }
  if (S.error) {
    box.innerHTML = `<div class="banner err"><div><b>Не получилось найти места.</b> ${esc(S.error.msg)}<br>
      <button class="btn" data-act="retry">Повторить</button> ${S.error.key ? '<button class="btn" data-tab="settings">Настройки ключа</button>' : ''}</div></div>`;
    return;
  }
  if (!S.origin) {
    box.innerHTML = stateHtml('Где ты?', 'Разреши доступ к геолокации или выбери место вручную — например, станцию метро.', '<button class="btn main" data-act="pick-origin">Выбрать место</button>');
    return;
  }
  if (!S.results) { box.innerHTML = ''; return; }
  const { near, far, red, closed, total } = filtered();
  const c = catById(settings.cat);
  const parts = [];
  const st = S.results.stations || [];
  const via = st.length ? ` · искал рядом и у ст. ${st.slice(0, 2).join(', ')}${st.length > 2 ? ` и ещё ${st.length - 2}` : ''}` : '';
  parts.push(`<p class="mute small">${near.length ? `${near.length} ${plural(near.length, 'место', 'места', 'мест')} в пределах ${settings.maxMin} мин` : ''}${via}</p>`);
  if (!near.length) {
    parts.push(stateHtml(total ? 'В пределах ' + settings.maxMin + ' мин ничего не подходит' : 'Рядом ничего не нашлось',
      total ? 'Ослабь фильтры, увеличь время или посмотри, что чуть дальше.' : 'Попробуй другой формат или увеличь время в пути.',
      `<button class="btn" data-act="f-time">Изменить время</button>`));
  } else parts.push(`<div class="list">${near.map(cardHtml).join('')}</div>`);
  if (far.length) {
    parts.push(S.showFar
      ? `<p class="sec-title">Дальше ${settings.maxMin} мин</p><div class="list">${far.slice(0, 30).map(cardHtml).join('')}</div>`
      : `<button class="btn wide more" data-act="show-far">Ещё ${far.length} ${plural(far.length, 'место', 'места', 'мест')} дальше ${settings.maxMin} мин</button>`);
  }
  const hiddenBad = red.length + closed.length;
  if (hiddenBad) {
    parts.push(S.showClosed
      ? (red.length ? `<p class="sec-title">Не успеешь поесть — закроются раньше</p><div class="list">${red.map(cardHtml).join('')}</div>` : '')
        + (closed.length ? `<p class="sec-title">Закрыто</p><div class="list">${closed.map(cardHtml).join('')}</div>` : '')
      : `<button class="btn wide more" data-act="show-closed">${red.length ? `${red.length} — не успеешь` : ''}${red.length && closed.length ? ', ' : ''}${closed.length ? `${closed.length} закрыто` : ''} — показать</button>`);
  }
  box.innerHTML = parts.join('');
}

// ---------- Нижний лист ----------
let sheetOpen = false;
function openSheet(html, full = false) {
  const sh = $('#sheet');
  sh.innerHTML = html;
  sh.classList.toggle('full', full);
  $('#sheet-wrap').hidden = false;
  document.body.style.overflow = 'hidden';
  if (!sheetOpen) { history.pushState({ sheet: true }, ''); sheetOpen = true; }
  sh.scrollTop = 0;
}
function closeSheet(fromPop = false) {
  if (!sheetOpen) return;
  sheetOpen = false;
  S.detail = null;
  $('#sheet-wrap').hidden = true;
  document.body.style.overflow = '';
  if (!fromPop && history.state?.sheet) history.back();
}
window.addEventListener('popstate', () => { if (sheetOpen) closeSheet(true); });
const head = (title) => `<div class="sheet-head"><h2>${esc(title)}</h2><button class="x" data-act="close-sheet" aria-label="Закрыть">${icon('x')}</button></div>`;

function pickOrigin(note = '') {
  const rec = store.recents.map((r, i) => `<button class="opt" data-recent="${i}">${icon('pin')}<span class="t"><b>${esc(r.label)}</b><small>${esc(r.sub || '')}</small></span></button>`).join('');
  openSheet(`${head('Где ты?')}
    ${note ? `<div class="banner"><div>${esc(note)}</div></div>` : ''}
    <button class="btn main wide" data-act="gps">${icon('gps')}Определить по геолокации</button>
    <p class="mute small" style="margin:14px 0 6px">или найди станцию метро, адрес, место:</p>
    <input type="search" id="origin-q" placeholder="${isDemo() ? 'Например: Ткацкая' : 'Например: метро Площадь Революции'}" autocomplete="off" enterkeyhint="search">
    <div id="origin-res"></div>
    ${rec ? `<p class="sec-title">Недавние</p>${rec}` : ''}
    ${isDemo() ? '<p class="mute small">В демо-режиме можно выбрать только вымышленные станции.</p>' : ''}`);
  const inp = $('#origin-q');
  let timer;
  inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => findOrigin(inp.value), 450); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); findOrigin(inp.value); } });
  if (isDemo()) findOrigin('');
}
let originHits = [];
async function findOrigin(q) {
  const box = $('#origin-res');
  if (!box) return;
  if (!q.trim() && !isDemo()) { box.innerHTML = ''; return; }
  box.innerHTML = '<p class="mute small">Ищу…</p>';
  try {
    originHits = await getApi().textSearch(q, S.origin);
    box.innerHTML = originHits.length ? originHits.map((p, i) => `<button class="opt" data-hit="${i}">${icon('pin')}<span class="t"><b>${esc(placeName(p))}</b><small>${esc(p.shortFormattedAddress || p.formattedAddress || '')}</small></span></button>`).join('') : '<p class="mute small">Ничего не нашлось</p>';
  } catch (e) { box.innerHTML = `<p class="small" style="color:var(--bad)">${esc(explainError(e))}</p>`; }
}

function pickWhen() {
  const w = S.when;
  const o = (mode, minutes, label) => `<button class="opt ${w.mode === mode && (mode !== 'in' || w.minutes === minutes) ? 'on' : ''}" data-when="${mode}" data-min="${minutes || 0}"><span class="t"><b>${label}</b></span></button>`;
  const def = new Date(Date.now() + 60 * 60000);
  const defAt = w.at || `${String(def.getHours()).padStart(2, '0')}:00`;
  openSheet(`${head('Когда выходишь?')}
    <p class="mute small" style="margin-top:0">От этого зависит, будет ли место открыто, когда доберёшься, и расписание транспорта.</p>
    ${o('now', 0, 'Сейчас')}${o('in', 15, 'Через 15 минут')}${o('in', 30, 'Через 30 минут')}${o('in', 60, 'Через час')}
    <p class="sec-title">Ко времени</p>
    <div class="add"><input type="time" id="when-at" value="${esc(defAt)}"><button class="btn main" data-act="when-at">Готово</button></div>`);
}

function choiceSheet(title, note, opts, act) {
  openSheet(`${head(title)}${note ? `<p class="mute small" style="margin-top:0">${esc(note)}</p>` : ''}
    ${opts.map(([v, label, sub, on]) => `<button class="opt ${on ? 'on' : ''}" data-${act}="${v}"><span class="t"><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${on ? icon('star') : ''}</button>`).join('')}`);
}

function priceSheet() {
  openSheet(`${head('Цена')}
    <p class="mute small" style="margin-top:0">Можно выбрать несколько. Места без указанной цены не отсекаются.</p>
    <div id="price-opts">${priceOpts()}</div>
    <div class="row" style="margin-top:12px"><button class="btn" data-act="price-any">Любая</button><button class="btn main" data-act="close-sheet">Готово</button></div>`);
}
const priceOpts = () => [1, 2, 3, 4].map((l) => `<label class="sw"><input type="checkbox" data-price="${l}" ${settings.prices.includes(l) ? 'checked' : ''}> ${PRICE_WORD[l][0].toUpperCase() + PRICE_WORD[l].slice(1)}</label>`).join('');

// ---------- Подробно о месте ----------
async function openPlace(id) {
  const x = S.results?.items.find((i) => i.p.id === id);
  const base = x?.p || saved[id]?.snap;
  if (!base) return;
  const departMs = departureMs(S.when);
  S.detail = { id, p: base, t: x?.t || S.savedTimes?.[id] || null, full: false, route: null, routeLoading: false, err: null };
  openSheet(`<div class="sheet-head"><span style="flex:1"></span>
      <button class="fav" id="d-fav" data-fav="${esc(id)}" aria-label="В избранное"></button>
      <button class="x" data-act="close-sheet" aria-label="Закрыть">${icon('x')}</button></div>
    <div id="d-main"></div><div id="d-mine"></div><div id="d-rev"></div>`, true);
  renderDetail(); renderMine();

  const a = apiFor(id);
  const d = S.detail;
  const tasks = [];
  // подробности (кэш на сутки)
  tasks.push((async () => {
    let full = store.cacheGet('d:' + id);
    if (!full) {
      try { full = await a.details(id); if (full) store.cacheSet('d:' + id, full, 86400e3); } catch (e) { d.err = explainError(e); }
    }
    if (full) { d.p = { ...base, ...full }; if (saved[id]) store.upsert(d.p, {}); }
    d.full = true;
  })());
  // время в пути, если открыли не из поиска
  if (!d.t && S.origin) {
    tasks.push((async () => {
      const dest = [ll(base)];
      const est = estimateMinutes(distanceM(S.origin, dest[0]));
      const t = { walk: est.walk, transit: settings.travel === 'walk' ? NaN : est.transit, src: 'est' };
      try {
        const [w, tr] = await Promise.all([a.matrix(S.origin, dest, 'WALK', departMs), settings.travel === 'walk' ? [null] : a.matrix(S.origin, dest, 'TRANSIT', departMs)]);
        if (fin(w[0]?.minutes)) { t.walk = w[0].minutes; t.walkM = w[0].meters; t.src = 'api'; }
        if (tr[0]) { t.transit = tr[0].minutes; t.src = 'api'; }
      } catch { /* остаётся оценка */ }
      Object.assign(t, pickBest(t.walk, t.transit));
      d.t = t;
    })());
  }
  // подробный маршрут на транспорте
  if (S.origin && settings.travel !== 'walk') {
    d.routeLoading = true;
    tasks.push((async () => {
      try { d.route = await a.transitRoute(S.origin, ll(base), departMs); } catch (e) { d.routeErr = explainError(e); }
      d.routeLoading = false;
    })());
  }
  for (const t of tasks) t.then(() => { if (S.detail === d) renderDetail(); });
}

function mapsLink(p, mode) {
  if (p.demo) return '';
  const o = S.origin ? `&origin=${S.origin.lat},${S.origin.lng}` : '';
  return `https://www.google.com/maps/dir/?api=1${o}&destination=${encodeURIComponent(placeName(p))}&destination_place_id=${encodeURIComponent(p.id)}&travelmode=${mode === 'WALK' ? 'walking' : 'transit'}`;
}

function routeHtml(d) {
  const t = d.t;
  if (!S.origin) return '<p class="mute small">Выбери, где ты, чтобы посчитать дорогу.</p>';
  const out = [];
  if (t && fin(t.walk)) {
    const m = t.walkM || (t.dist || distanceM(S.origin, ll(d.p))) * 1.25;
    out.push(`<div class="way"><div class="way-h">${icon('walk')}Пешком<span class="m">${t.src === 'est' ? '≈' : ''}${Math.round(t.walk)} мин</span></div><div class="stops">${fmtDist(m)}</div></div>`);
  }
  if (settings.travel !== 'walk') {
    const r = d.route;
    if (r?.steps?.some((s) => s.kind === 'transit')) {
      const chain = r.steps.map((s) => s.kind === 'walk'
        ? `<span class="leg">${icon('walk')}${Math.max(1, Math.round(s.minutes))} мин</span>`
        : `<span class="leg">${icon(/SUBWAY|METRO|RAIL|TRAIN|TRAM/.test(s.vehicleType) ? 'metro' : 'route')}${s.line ? `<span class="line" style="${s.color ? `background:${esc(s.color)};color:${esc(s.textColor || '#fff')}` : ''}">${esc(s.line)}</span>` : esc(s.vehicle)} ${s.stops} ост.</span>`).join('<span class="arrow">→</span>');
      const rides = r.steps.filter((s) => s.kind === 'transit').map((s) => `${esc(s.vehicle)}${s.line ? ' ' + esc(s.line) : ''}: ${esc(s.from)} → ${esc(s.to)}${s.departAt && /T/.test(s.departAt) ? `, отправление в ${clock(Date.parse(s.departAt))}` : ''}`).join('<br>');
      out.push(`<div class="way"><div class="way-h">${icon('metro')}На транспорте<span class="m">${Math.round(r.minutes)} мин</span></div><div class="chain">${chain}</div><div class="stops">${rides}</div></div>`);
    } else if (d.routeLoading) out.push('<div class="way mute small">Считаю маршрут на транспорте…</div>');
    else if (t && fin(t.transit) && t.src === 'est') out.push(`<div class="way"><div class="way-h">${icon('metro')}На транспорте<span class="m">≈${Math.round(t.transit)} мин</span></div></div>`);
    else if (!d.routeLoading && !d.routeErr && t && fin(t.walk) && t.walk < 25) out.push(`<p class="mute small">Транспортом быстрее не выйдет — проще дойти.</p>`);
    if (d.routeErr) out.push(`<p class="small" style="color:var(--bad)">${esc(d.routeErr)}</p>`);
  }
  const link = mapsLink(d.p, t?.mode);
  if (link) out.push(`<a class="btn wide" href="${esc(link)}" target="_blank" rel="noopener">${icon('route')}Открыть маршрут в Google Maps</a>`);
  return `<div class="route">${out.join('')}</div>`;
}

function hoursHtml(p, st) {
  const desc = p.regularOpeningHours?.weekdayDescriptions;
  if (!desc?.length) return `<div class="st ${st.color}"><span>${esc(st.text)}</span></div>`;
  const off = fin(p.utcOffsetMinutes) ? p.utcOffsetMinutes : -new Date().getTimezoneOffset();
  const day = new Date(Date.now() + off * 60000).getUTCDay();
  const idx = (day + 6) % 7; // у Google список начинается с понедельника
  return `<div class="st ${st.color}"><span>${esc(st.text)}</span></div>
    <details><summary>Часы работы</summary><div class="hours">${desc.map((x, i) => `<span class="${i === idx ? 'today' : ''}">${esc(x)}</span>`).join('')}</div></details>`;
}

function actionsHtml(p) {
  const A = [];
  const btn = (href, ic, label, sub) => `<a class="btn" href="${esc(href)}" target="_blank" rel="noopener">${icon(ic)}<span>${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></a>`;
  if (p.demo) return '<p class="mute small">В демо-режиме кнопок «позвонить», «меню» и «бронь» нет — у вымышленных мест нет телефонов и сайтов.</p>';
  const phone = p.internationalPhoneNumber || p.nationalPhoneNumber;
  if (p.reservable && p.googleMapsUri) A.push(btn(p.googleMapsUri, 'cal', 'Забронировать', 'через Google Maps'));
  if (phone) A.push(btn('tel:' + phone.replace(/[^\d+]/g, ''), 'phone', p.reservable ? 'Позвонить' : 'Бронь по телефону', phone));
  if (p.websiteUri) {
    let host = '';
    try { host = new URL(p.websiteUri).hostname.replace(/^www\./, ''); } catch { /* кривой адрес */ }
    A.push(btn(p.websiteUri, 'globe', 'Сайт и меню', host));
  }
  A.push(btn(`https://www.google.com/search?q=${encodeURIComponent(`${placeName(p)} ${p.shortFormattedAddress || p.formattedAddress || ''} меню`)}`, 'menu', 'Найти меню', 'поиск в Google'));
  if (p.googleMapsUri) A.push(btn(p.googleMapsUri, 'map', 'Google Maps', 'фото, все отзывы'));
  return `<div class="actions">${A.join('')}</div>`;
}

const ATTRS = [['outdoorSeating', 'Веранда'], ['servesVegetarianFood', 'Есть вегетарианское'], ['servesCocktails', 'Коктейли'], ['servesWine', 'Вино'], ['servesBeer', 'Пиво'], ['goodForGroups', 'Для компании'], ['liveMusic', 'Живая музыка'], ['takeout', 'Навынос'], ['delivery', 'Доставка']];

function renderDetail() {
  const d = S.detail;
  if (!d) return;
  const p = d.p;
  const a = apiFor(p.id);
  const fav = saved[p.id]?.fav;
  const favBtn = $('#d-fav');
  favBtn.className = 'fav' + (fav ? ' on' : '');
  favBtn.innerHTML = icon(fav ? 'heart-f' : 'heart');
  favBtn.setAttribute('aria-pressed', String(!!fav));

  const t = d.t;
  const departMs = departureMs(S.when);
  const { st, arrive } = itemOf(p, t, departMs);
  const photos = (p.photos || []).slice(0, 8);
  const photoHtml = photos.length
    ? `<div class="photos">${photos.map((ph, i) => `<img src="${esc(a.photoUrl(ph.name, 800))}" alt="Фото ${i + 1}" loading="${i < 2 ? 'eager' : 'lazy'}" referrerpolicy="origin">`).join('')}</div>`
    : !d.full && !p.demo ? '<div class="photos"><div class="ph">Загружаю фото…</div></div>' : '';
  const range = priceRangeText(p);
  const lvl = priceLevelNum(p);
  const attrs = ATTRS.filter(([k]) => p[k]).map(([, l]) => `<span class="attr">${l}</span>`).join('');

  $('#d-main').innerHTML = `${photoHtml}
    <h2 class="d-title">${esc(placeName(p))}</h2>
    <div class="d-sub">${esc([typeLabel(p), p.shortFormattedAddress || p.formattedAddress].filter(Boolean).join(' · '))}</div>
    <div class="facts">
      <div class="fact"><b>${t && fin(t.best) ? `${t.src === 'est' ? '≈' : ''}${Math.round(t.best)} мин` : '—'}</b><span>${t?.mode === 'WALK' ? 'пешком' : t?.mode ? 'транспортом' : 'в пути'}${t && fin(t.best) ? `, будешь в ${clock(arrive)}` : ''}</span></div>
      <div class="fact"><b>${p.rating ? '★ ' + p.rating.toFixed(1).replace('.', ',') : '—'}</b><span>${fmtCount(p.userRatingCount)} ${plural(p.userRatingCount || 0, 'отзыв', 'отзыва', 'отзывов')}</span></div>
      <div class="fact"><b>${esc(range || (lvl ? PRICE_SHORT[lvl] : '—'))}</b><span>${range ? 'на человека' + (lvl ? ', ' + PRICE_SHORT[lvl] : '') : 'цена'}</span></div>
    </div>
    ${d.err ? `<div class="banner err"><div>${esc(d.err)}</div></div>` : ''}
    ${hoursHtml(p, st)}
    ${actionsHtml(p)}
    <h3>Как добраться</h3>${routeHtml(d)}
    ${attrs ? `<h3>Особенности</h3><div class="attrs">${attrs}</div>` : ''}`;

  const revs = p.reviews || [];
  const summary = p.editorialSummary?.text;
  $('#d-rev').innerHTML = `
    <h3>Отзывы${p.userRatingCount ? ` · ${fmtCount(p.userRatingCount)}` : ''}</h3>
    ${summary ? `<p>${esc(summary)}</p>` : ''}
    ${revs.length ? revs.map((r) => `<div class="rev"><div class="rev-h"><b>${esc(r.authorAttribution?.displayName || 'Гость')}</b><span class="stars" aria-label="${r.rating} из 5">${'★'.repeat(Math.round(r.rating || 0))}</span><span class="mute">${esc(r.relativePublishTimeDescription || '')}</span></div>
      <p data-act="expand">${esc(r.text?.text || r.originalText?.text || '')}</p></div>`).join('') : `<p class="mute small">${d.full ? 'Текстов отзывов нет.' : 'Загружаю отзывы…'}</p>`}
    ${p.googleMapsUri && !p.demo ? `<a class="btn wide" href="${esc(p.googleMapsUri)}" target="_blank" rel="noopener">Все отзывы в Google Maps</a>` : ''}
    <button class="btn wide" style="margin-top:20px" data-act="hide-place">${icon('eye-off')}Не показывать это место</button>
    <p class="attrib">${p.demo ? 'Демо-данные: вымышленное заведение.' : 'Данные: Google Maps.'}${photos.length ? ' Фото: ' + esc([...new Set(photos.flatMap((ph) => (ph.authorAttributions || []).map((x) => x.displayName)))].slice(0, 4).join(', ')) : ''}</p>`;
}

function renderMine() {
  const d = S.detail;
  if (!d) return;
  const e = saved[d.id];
  $('#d-mine').innerHTML = `<h3>Моё</h3>
    <div class="mybox">
      <div class="dishes" id="dish-list">${dishesHtml(e)}</div>
      <form class="add" id="dish-form"><input type="text" id="dish-in" placeholder="Любимое блюдо, например «хинкали с бараниной»" maxlength="80" enterkeyhint="done"><button class="btn main" type="submit">Добавить</button></form>
      <textarea id="note-in" placeholder="Заметка для себя: что взять, с кем ходил, какой столик лучше…" maxlength="1000">${esc(e?.note || '')}</textarea>
    </div>`;
  const note = $('#note-in');
  let tm;
  note.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { store.upsert(d.p, { note: note.value.trim() }); afterSavedChange(); }, 400); });
  $('#dish-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const inp = $('#dish-in');
    const t = inp.value.trim();
    if (!t) return;
    const cur = saved[d.id]?.dishes || [];
    if (!cur.some((x) => x.t.toLowerCase() === t.toLowerCase())) store.upsert(d.p, { dishes: [...cur, { t, fav: true }] });
    inp.value = '';
    $('#dish-list').innerHTML = dishesHtml(saved[d.id]);
    afterSavedChange();
  });
}
function dishesHtml(e) {
  const list = e?.dishes || [];
  if (!list.length) return '<span class="mute small">Запиши блюда, которые тут понравились, — они будут видны прямо в поиске.</span>';
  return list.map((x, i) => `<span class="dish ${x.fav ? 'loved' : ''}">${esc(x.t)}
    <button class="h" data-dish-fav="${i}" aria-label="${x.fav ? 'Не любимое' : 'Любимое'}">${icon(x.fav ? 'heart-f' : 'heart')}</button>
    <button data-dish-del="${i}" aria-label="Удалить">${icon('x')}</button></span>`).join('');
}
function afterSavedChange() {
  if (S.tab === 'saved') renderSaved();
  if (S.tab === 'search') renderResults();
  if (S.tab === 'map') renderPeek();
}

function toggleFav(id) {
  const x = S.results?.items.find((i) => i.p.id === id);
  const p = (S.detail?.id === id && S.detail.p) || x?.p || saved[id]?.snap;
  if (!p) return;
  const on = !saved[id]?.fav;
  store.upsert(p, { fav: on });
  toast(on ? 'Добавил в «Моё»' : 'Убрал из избранного');
  afterSavedChange();
  if (S.detail?.id === id) renderDetail();
}

// ---------- Моё (избранное) ----------
function keptList() {
  return Object.values(saved).filter(store.isKept);
}
function renderSaved() {
  const all = keptList();
  const q = S.savedQuery.trim().toLowerCase();
  const list = all.filter((e) => !q || [placeName(e.snap), e.note, ...e.dishes.map((d) => d.t), typeLabel(e.snap)].join(' ').toLowerCase().includes(q));
  const times = S.savedTimes || {};
  const departMs = departureMs(S.when);
  list.sort((a, b) => {
    const ta = times[a.snap.id]?.best, tb = times[b.snap.id]?.best;
    if (fin(ta) || fin(tb)) return (fin(ta) ? ta : 1e9) - (fin(tb) ? tb : 1e9);
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  const items = list.map((e) => itemOf(e.snap, times[e.snap.id], departMs));
  const v = $('#view-saved');
  v.innerHTML = `<h2>Моё</h2>
    <p class="mute small" style="margin-top:0">Любимые места, заметки и блюда. Хранятся на этом телефоне — сделай копию в настройках, чтобы не потерять.</p>
    ${all.length ? `<div class="add" style="margin:12px 0"><input type="search" id="saved-q" placeholder="Найти: название, блюдо, заметка" value="${esc(S.savedQuery)}">
      ${S.origin ? `<button class="btn" data-act="saved-times">${icon('refresh')}Время</button>` : ''}</div>` : ''}
    ${!all.length ? stateHtml('Пока пусто', 'Нажми на сердечко у места или запиши любимое блюдо в карточке заведения — оно появится здесь.') : ''}
    ${all.length && !list.length ? stateHtml('Ничего не нашлось', 'Попробуй другое слово.') : ''}
    <div class="list">${items.map(cardHtml).join('')}</div>
    ${S.origin && all.length && !S.savedTimes ? '<p class="mute small">Нажми «Время», чтобы посчитать дорогу до каждого места отсюда.</p>' : ''}`;
  const qi = $('#saved-q');
  if (qi) qi.addEventListener('input', () => {
    S.savedQuery = qi.value;
    const pos = qi.selectionStart;
    renderSaved();
    const n = $('#saved-q'); n.focus(); n.setSelectionRange(pos, pos);
  });
}

async function computeSavedTimes() {
  const list = keptList();
  if (!S.origin || !list.length) return;
  toast('Считаю время в пути…');
  const departMs = departureMs(S.when);
  const out = {};
  const groups = { demo: list.filter((e) => e.snap.demo), real: list.filter((e) => !e.snap.demo) };
  for (const [k, arr] of Object.entries(groups)) {
    if (!arr.length) continue;
    if (k === 'real' && isDemo()) continue;
    const a = k === 'demo' ? (demoApi ||= createDemoApi()) : getApi();
    const tt = await travelTimes(a, S.origin, arr.map((e) => e.snap), departMs).catch(() => null);
    if (tt) Object.assign(out, tt.map);
  }
  S.savedTimes = out;
  renderSaved();
}

// ---------- Настройки ----------
function renderSettings() {
  const hidden = Object.values(saved).filter((e) => e.hidden);
  const kc = S.keyCheck;
  const line = (r, name) => !r ? '' : r.ok ? `<span class="ok">✓ ${name} работает</span>` : `<span class="no">✗ ${name}:</span> ${esc(r.msg)}`;
  $('#view-settings').innerHTML = `<h2>Настройки</h2>
    <div class="card-s">
      <b>Ключ Google Maps</b>
      <p class="small mute" style="margin:0">Нужен, чтобы искать реальные заведения, цены, отзывы и время в пути. Хранится только на этом устройстве.</p>
      <input type="password" id="key-in" placeholder="AIza…" value="${esc(settings.key)}" autocomplete="off" spellcheck="false">
      <div class="row"><button class="btn main" data-act="key-save">Сохранить и проверить</button>${settings.key ? '<button class="btn" data-act="key-show">Показать</button><button class="btn" data-act="key-del">Удалить</button>' : ''}</div>
      ${kc ? `<div class="check">${kc.loading ? '<span class="mute">Проверяю…</span>' : line(kc.places, 'Places API (New)') + '<br>' + line(kc.routes, 'Routes API')}</div>` : ''}
      <details><summary>Как получить ключ (10 минут, один раз)</summary>
        <ol class="steps">
          <li>Открой <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">console.cloud.google.com</a> и создай проект (любое название).</li>
          <li>Подключи платёжный аккаунт (Billing). Google требует карту даже для бесплатного лимита; личного использования обычно хватает с запасом.</li>
          <li>В <b>APIs &amp; Services → Library</b> включи <b>Places API (New)</b> и <b>Routes API</b>.</li>
          <li>В <b>Credentials → Create credentials → API key</b> создай ключ.</li>
          <li>В настройках ключа: <b>Application restrictions → Websites</b>, добавь <code>${esc(location.origin)}/*</code>. В <b>API restrictions</b> выбери оба API.</li>
          <li>Для спокойствия поставь дневные лимиты в <b>Quotas</b> (например, 300 запросов в день).</li>
          <li>Скопируй ключ сюда и нажми «Сохранить и проверить».</li>
        </ol>
        <p class="small mute">Сколько стоит: один поиск — это 3–6 запросов к Places и 1–2 к Routes. У Google есть бесплатный месячный объём на каждый вид запросов; на пару поисков в день его хватает.</p>
      </details>
      ${settings.key ? `<label class="sw"><input type="checkbox" data-set="demo" ${settings.demo ? 'checked' : ''}> Демо-режим (вымышленные места, без запросов к Google)</label>` : ''}
    </div>

    <div class="card-s">
      <b>Как добираюсь</b>
      <label class="sw"><input type="radio" name="travel" value="both" ${settings.travel === 'both' ? 'checked' : ''}> Пешком и на транспорте</label>
      <label class="sw"><input type="radio" name="travel" value="walk" ${settings.travel === 'walk' ? 'checked' : ''}> Только пешком</label>
      <label class="sw"><input type="checkbox" data-set="stations" ${settings.stations ? 'checked' : ''} ${settings.travel === 'walk' ? 'disabled' : ''}> Искать ещё и у соседних станций метро</label>
      <p class="small mute" style="margin:0">Так в список попадает ресторан у следующей станции, до которого 8 минут на метро, а не только то, что рядом пешком.</p>
    </div>

    <div class="card-s">
      <b>Скрытые места${hidden.length ? ` · ${hidden.length}` : ''}</b>
      ${hidden.length ? hidden.map((e) => `<div class="row" style="justify-content:space-between"><span>${esc(placeName(e.snap))}</span><button class="btn" data-unhide="${esc(e.snap.id)}">Вернуть</button></div>`).join('') : '<p class="small mute" style="margin:0">Здесь появятся места, которые ты попросил не показывать.</p>'}
    </div>

    <div class="card-s">
      <b>Мои данные</b>
      <p class="small mute" style="margin:0">Избранное, заметки и блюда хранятся в браузере этого устройства. Сохрани копию файлом, чтобы перенести на другой телефон.</p>
      <div class="row">
        <button class="btn" data-act="export">Скачать копию</button>
        <button class="btn" data-act="copy-export">Скопировать</button>
        <label class="btn">Загрузить копию<input type="file" id="import-in" accept=".json,application/json" hidden></label>
      </div>
      <button class="btn" data-act="clear-cache">Очистить кэш поиска</button>
    </div>
    <p class="small mute">Данные о заведениях и маршрутах — Google Maps Platform. Карта — © участники OpenStreetMap.</p>
    <p class="small mute">Версия ${esc(window.KP_VERSION || '?')}</p>`;
  $('#import-in').addEventListener('change', async (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    try { const n = store.importData(await f.text()); toast(`Загрузил: ${n} ${plural(n, 'место', 'места', 'мест')}`); renderSettings(); }
    catch (e) { toast('Не получилось: ' + e.message); }
  });
}

async function saveKey() {
  const v = $('#key-in').value.trim();
  store.saveSettings({ key: v, demo: v ? settings.demo : false });
  store.clearCache();
  S.results = null;
  if (!v) { S.keyCheck = null; renderSettings(); startDemo(); return; }
  S.keyCheck = { loading: true }; renderSettings();
  const r = await checkKey(v, S.origin && S.origin.source !== 'demo' ? S.origin : null);
  S.keyCheck = r; renderSettings();
  if (r.places.ok) {
    store.saveSettings({ demo: false });
    toast(r.routes.ok ? 'Ключ работает. Ищу настоящие места!' : 'Поиск работает, но время будет примерным — включи Routes API');
    S.origin = null;
    renderHeader();
    switchTab('search');
    startReal();
  }
}

function startReal() {
  const last = store.lastOrigin();
  if (last && Date.now() - last.at < 20 * 60000) setOrigin(last, { save: false });
  else locate();
}

// ---------- Карта (Leaflet + тайлы OpenStreetMap, загружается при первом открытии) ----------
let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (leafletP) return leafletP;
  // Стили карты должны загрузиться раньше, чем она создаётся, иначе слои разъезжаются
  const load = (el, what) => new Promise((res, rej) => {
    el.onload = res;
    el.onerror = () => rej(new Error(`Не загрузилась библиотека карты (${what}). Проверь интернет или отключи блокировку в браузере для этого сайта.`));
    document.head.append(el);
  });
  const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css' });
  const js = Object.assign(document.createElement('script'), { src: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js' });
  leafletP = Promise.all([load(css, 'стили'), load(js, 'скрипт')]).then(() => window.L).catch((e) => { leafletP = null; css.remove(); js.remove(); throw e; });
  return leafletP;
}

// Подложка — OpenStreetMap: бесплатно и без ключа (CARTO стал требовать свой ключ).
// Ночью та же карта перекрашивается фильтром в styles.css.
function setTiles() {
  const L = window.L;
  const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
  let ok = 0, bad = 0;
  layer.on('tileload', () => { ok++; });
  layer.on('tileerror', () => {
    if (++bad === 4 && ok === 0) mapNote('Не грузится подложка карты (блокировщик рекламы или нет интернета?) — места всё равно на своих точках.');
  });
  layer.addTo(S.map);
}

const mapNote = (text) => { const n = $('#map-note'); n.textContent = text || ''; n.hidden = !text; };

/** Места для карты: подходящие + «не успеешь» (красные) — чтобы было видно и их */
function mapItems() {
  const { near, far, red, closed } = filtered();
  return [...near, ...red, ...(S.showFar ? far : []), ...(S.showClosed ? closed : [])];
}

function pinInfo(p, st) {
  const parts = [];
  if (p.rating) parts.push(`★${p.rating.toFixed(1).replace('.', ',')} (${fmtShort(p.userRatingCount)})`);
  const r = priceRangeText(p);
  const l = priceLevelNum(p);
  if (r) parts.push(r); else if (l) parts.push(PRICE_SHORT[l]);
  if (st && ['yellow', 'soon', 'red'].includes(st.color) && st.short) parts.push(st.short);
  return parts.join(' · ');
}
/** Метка: цветная точка ровно на месте + подпись сбоку («12 мин 🚶 Название / ★4,7 · 10–20 €») */
function pinHtml(x) {
  const { p, t, st } = x;
  const n = fin(t.best) ? `${t.src === 'est' ? '≈' : ''}${Math.max(1, Math.round(t.best))}` : '?';
  const ic = t.mode === 'WALK' ? 'walk' : 'metro';
  const info = pinInfo(p, st);
  return `<div class="pin ${st.color}${S.sel === p.id ? ' sel' : ''}"><i class="loc"></i><div class="lab">
    <div class="pin-a"><b>${n}</b><small>мин</small><svg class="pic" aria-hidden="true"><use href="#i-${ic}"/></svg><span class="pn">${esc(placeName(p))}</span></div>
    ${info ? `<div class="pin-i">${esc(info)}</div>` : ''}
  </div></div>`;
}

async function renderMap() {
  try { await drawMap(); } catch (e) {
    console.error(e);
    mapNote('Карта сломалась: ' + (e.message || e) + '. Пришли скриншот.');
  }
}
async function drawMap() {
  let L;
  if (S.loading) mapNote(S.phase || 'Ищу места…');
  try { L = await loadLeaflet(); } catch (e) { mapNote(e.message); return; }
  if (S.tab !== 'map') return;
  if (!S.results && !S.loading && !S.error && S.origin) { search(); return; }
  if (!S.map) {
    S.map = L.map('map', { zoomControl: false, attributionControl: false, tap: false, fadeAnimation: false });
    L.control.attribution({ position: 'bottomright', prefix: false }).addTo(S.map);
    setTiles();
    S.layer = L.layerGroup().addTo(S.map);
    S.map.on('zoomend moveend', declutter);
    S.map.on('click', () => { if (S.sel) selectPin(null); });
  }
  S.map.invalidateSize();
  S.layer.clearLayers();
  S.pins = [];
  if (!S.origin) { mapNote('Выбери, где ты, чтобы увидеть места на карте.'); renderPeek(); return; }
  const me = [S.origin.lat, S.origin.lng];
  L.marker(me, { icon: L.divIcon({ className: 'me-wrap', html: '<div class="me-dot"></div>', iconSize: [22, 22] }), title: 'Ты здесь', keyboard: false, interactive: false }).addTo(S.layer);
  const items = S.loading ? [] : mapItems();
  const departMs = departureMs(S.when);
  for (const x of items) {
    const ll = [x.p.location.latitude, x.p.location.longitude];
    const m = L.marker(ll, { icon: L.divIcon({ className: 'pin-wrap', html: pinHtml(x), iconSize: null }), title: placeName(x.p), riseOnHover: true });
    m.on('click', (ev) => { L.DomEvent.stopPropagation(ev); selectPin(x.p.id); });
    m.addTo(S.layer);
    const name = placeName(x.p);
    const w = Math.min(230, Math.max(Math.min(name.length, 22) * 7.6 + 60, pinInfo(x.p, x.st).length * 6.6 + 16));
    S.pins.push({ id: x.p.id, ll: L.latLng(ll), marker: m, w, score: balanceScore(x.p, x.t.best) + ({ red: -40, grey: -60, soon: -10 }[x.st.color] || 0) });
  }
  if (S.sel && !items.some((x) => x.p.id === S.sel)) S.sel = null;
  // подгоняем масштаб только при новом поиске, а не при каждом фильтре
  const fitKey = `${S.results?.key}|${S.origin.lat}|${S.origin.lng}`;
  if (S.fitKey !== fitKey && items.length) {
    S.fitKey = fitKey;
    fitMap();
  } else if (!items.length && S.fitKey !== fitKey) {
    S.map.setView(me, 15);
  }
  measurePins(); // после того как у карты есть вид: до этого Leaflet ещё не создал метки
  renderPeek();
  declutter();
  if (S.loading) return;
  if (!items.length) mapNote(S.error ? S.error.msg : 'С такими фильтрами мест нет — ослабь их.');
  else mapNote(S.results?.routesErr ? 'Время примерное (≈) — не включён Routes API' : '');
  void departMs;
}

function fitMap() {
  const L = window.L;
  if (!S.map || !S.origin) return;
  const pts = [[S.origin.lat, S.origin.lng], ...S.pins.map((p) => p.ll)];
  // 6 лучших по баллу — крупно, чтобы подписи читались; остальные видны при отдалении
  const top = S.pins.slice().sort((a, b) => b.score - a.score).slice(0, 6).map((p) => p.ll);
  const b = L.latLngBounds(top.length ? [pts[0], ...top] : pts);
  S.map.fitBounds(b, { paddingTopLeft: [40, 120], paddingBottomRight: [40, S.sel ? 190 : 30], maxZoom: 17 });
}

/** Настоящие размеры подписей (на телефоне с крупным шрифтом они больше расчётных) */
function measurePins() {
  const els = S.pins.map((m) => m.marker.getElement()?.firstElementChild);
  const labs = els.map((el) => el?.querySelector('.lab'));
  els.forEach((el) => el?.classList.remove('compact', 'tiny'));
  labs.forEach((el, i) => { const m = S.pins[i]; m.h = el?.offsetHeight || 40; m.w = el?.offsetWidth || m.w; });
  els.forEach((el) => el?.classList.add('compact'));
  labs.forEach((el, i) => { const m = S.pins[i]; m.ch = el?.offsetHeight || 24; m.cw = el?.offsetWidth || 62; });
}

const PIN_GAP = 11; // от центра точки до подписи
const POS = ['r', 'l', 't', 'b'];
/**
 * Раскладка подписей. Точки видны всегда и ничем не закрываются.
 * Лучшие места получают полную подпись справа/слева/сверху/снизу от точки — где свободно,
 * следующие — короткую «12 мин», а где совсем тесно остаётся только точка (нажми — раскроется).
 */
function declutter() {
  if (!S.map || !S.pins.length) return;
  const size = S.map.getSize();
  const over = (a, b) => !(a.x2 <= b.x1 || a.x1 >= b.x2 || a.y2 <= b.y1 || a.y1 >= b.y2);
  const placed = [];
  // элементы поверх карты: легенда, кнопка, карточка снизу
  const mapBox = $('#map').getBoundingClientRect();
  for (const sel of ['.legend', '.fab', '#peek', '#map-note']) {
    const e = $('#view-map ' + sel);
    if (!e || e.hidden) continue;
    const r = e.getBoundingClientRect();
    if (r.width) placed.push({ x1: r.left - mapBox.left, x2: r.right - mapBox.left, y1: r.top - mapBox.top, y2: r.bottom - mapBox.top });
  }
  const dots = S.pins.map((m) => { m.pt = S.map.latLngToContainerPoint(m.ll); return { id: m.id, x1: m.pt.x - 8, x2: m.pt.x + 8, y1: m.pt.y - 8, y2: m.pt.y + 8 }; });
  if (S.origin) { const o = S.map.latLngToContainerPoint([S.origin.lat, S.origin.lng]); dots.push({ id: '@me', x1: o.x - 12, x2: o.x + 12, y1: o.y - 12, y2: o.y + 12 }); }
  const inside = (b) => b.x1 >= 2 && b.y1 >= 2 && b.x2 <= size.x - 2 && b.y2 <= size.y - 2;
  const free = (b, id) => inside(b) && !placed.some((q) => over(b, q)) && !dots.some((d) => d.id !== id && over(b, d));
  const box = (pt, w, h, pos) => {
    const g = PIN_GAP;
    if (pos === 'r') return { x1: pt.x + g - 1, x2: pt.x + g + w + 1, y1: pt.y - h / 2 - 1, y2: pt.y + h / 2 + 1 };
    if (pos === 'l') return { x1: pt.x - g - w - 1, x2: pt.x - g + 1, y1: pt.y - h / 2 - 1, y2: pt.y + h / 2 + 1 };
    if (pos === 't') return { x1: pt.x - w / 2 - 1, x2: pt.x + w / 2 + 1, y1: pt.y - g - h - 1, y2: pt.y - g + 1 };
    return { x1: pt.x - w / 2 - 1, x2: pt.x + w / 2 + 1, y1: pt.y + g - 1, y2: pt.y + g + h + 1 };
  };
  const order = S.pins.slice().sort((a, b) => (b.id === S.sel) - (a.id === S.sel) || b.score - a.score);
  for (const m of order) {
    const el = m.marker.getElement()?.firstElementChild;
    if (!el) continue;
    const pt = m.pt;
    const visible = pt.x > -10 && pt.x < size.x + 10 && pt.y > -10 && pt.y < size.y + 10;
    let mode = 'tiny', pos = 'r', used = null;
    if (visible) {
      outer: for (const md of ['big', 'compact']) {
        for (const ps of POS) {
          const b = md === 'big' ? box(pt, m.w, m.h || 40, ps) : box(pt, m.cw || 62, m.ch || 24, ps);
          if (free(b, m.id)) { mode = md; pos = ps; used = b; break outer; }
        }
      }
      // выбранное место подписываем всегда, даже если тесно
      if (m.id === S.sel && mode !== 'big') { mode = 'big'; pos = pt.x > size.x / 2 ? 'l' : 'r'; used = box(pt, m.w, m.h || 40, pos); }
    }
    el.classList.toggle('compact', mode === 'compact');
    el.classList.toggle('tiny', mode === 'tiny');
    for (const ps of POS) el.classList.toggle('p-' + ps, ps === pos);
    m.marker.setZIndexOffset(m.id === S.sel ? 3000 : mode === 'big' ? 2000 : mode === 'compact' ? 1000 : 0);
    if (used) placed.push(used);
  }
}

function selectPin(id) {
  S.sel = id;
  for (const m of S.pins) m.marker.getElement()?.firstElementChild?.classList.toggle('sel', m.id === id);
  renderPeek();
  declutter();
  if (id) {
    const m = S.pins.find((q) => q.id === id);
    if (m && S.map) {
      // если место у нижнего края — сдвигаем карту, чтобы его не закрыла карточка
      const pt = S.map.latLngToContainerPoint(m.ll);
      const h = S.map.getSize().y;
      if (pt.y > h - 230 || pt.y < 90) S.map.panBy([0, pt.y - (h - 230) / 2 - 40], { animate: true });
    }
  }
}

function renderPeek() {
  const box = $('#peek');
  const x = S.sel && mapItems().find((i) => i.p.id === S.sel);
  if (!x) { box.hidden = true; box.innerHTML = ''; return; }
  const link = mapsLink(x.p, x.t.mode);
  box.innerHTML = `${cardHtml(x)}
    <div class="peek-act">
      <button class="btn main" data-open="${esc(x.p.id)}">Меню, отзывы, бронь</button>
      ${link ? `<a class="btn" href="${esc(link)}" target="_blank" rel="noopener">${icon('route')}Маршрут</a>` : ''}
    </div>`;
  box.hidden = false;
}

// ---------- Вкладки, тосты, события ----------
function switchTab(tab) {
  S.tab = tab;
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
  for (const v of ['search', 'map', 'saved', 'settings']) $('#view-' + v).hidden = v !== tab;
  const plain = tab === 'settings' || tab === 'saved';
  $('.top').hidden = plain;
  $('#bar').hidden = plain;
  document.body.classList.toggle('map-mode', tab === 'map');
  if (tab === 'saved') { renderSaved(); if (S.origin && !S.savedTimes && keptList().length) computeSavedTimes(); }
  if (tab === 'settings') renderSettings();
  if (tab === 'map') renderMap();
  if (tab === 'search') renderResults();
  window.scrollTo(0, 0);
}

let toastT;
function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (action ? ` <button class="btn" style="min-height:32px;padding:4px 10px;margin-left:8px" data-act="toast-act">${esc(action.label)}</button>` : '');
  t.hidden = false;
  toast.action = action?.fn;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, action ? 5000 : 2600);
}

function refilter() {
  store.saveSettings({});
  renderFilters();
  if (S.tab === 'map') renderMap(); else renderResults();
}

const actions = {
  'pick-origin': () => pickOrigin(),
  'pick-when': pickWhen,
  'close-sheet': () => closeSheet(),
  gps: () => { closeSheet(); if (isDemo()) { setOrigin({ ...DEMO_CENTER, source: 'demo' }); toast('В демо-режиме ты всегда у станции Кленовая'); } else locate(); },
  retry: () => search(true),
  refresh: () => { if (S.origin?.source === 'gps') locate(); else search(true); },
  'show-far': () => { S.showFar = true; renderResults(); },
  'show-closed': () => { S.showClosed = true; renderResults(); },
  'f-time': () => choiceSheet('Сколько готов ехать?', 'Время от двери до двери: пешком или с метро, с учётом пересадок.', [10, 15, 20, 30, 45].map((m) => [m, `До ${m} минут`, '', settings.maxMin === m]), 'max'),
  'f-price': priceSheet,
  'price-any': () => { settings.prices = []; $('#price-opts').innerHTML = priceOpts(); refilter(); },
  'f-rating': () => { settings.minRating = settings.minRating === 0 ? 4 : settings.minRating === 4 ? 4.5 : 0; refilter(); },
  'f-open': () => { settings.openOnArrival = !settings.openOnArrival; refilter(); },
  'f-sort': () => choiceSheet('Сначала показывать', '', Object.entries(SORTS).map(([k, [l, s]]) => [k, l, s, settings.sort === k]), 'sort'),
  'when-at': () => { const v = $('#when-at').value; if (/^\d\d:\d\d$/.test(v)) { S.when = { mode: 'at', at: v }; closeSheet(); renderHeader(); search(); } },
  'hide-place': () => {
    const d = S.detail;
    if (!d) return;
    store.upsert(d.p, { hidden: true });
    closeSheet();
    afterSavedChange();
    toast('Больше не покажу это место', { label: 'Вернуть', fn: () => { store.upsert(d.p, { hidden: false }); afterSavedChange(); } });
  },
  'toast-act': () => { toast.action?.(); $('#toast').hidden = true; },
  expand: (el) => el.classList.toggle('full'),
  'saved-times': computeSavedTimes,
  'map-fit': () => { selectPin(null); fitMap(); },
  'key-save': saveKey,
  'key-show': () => { const i = $('#key-in'); i.type = i.type === 'password' ? 'text' : 'password'; },
  'key-del': () => { store.saveSettings({ key: '', demo: false }); S.keyCheck = null; store.clearCache(); renderSettings(); startDemo(); },
  export: () => {
    const blob = new Blob([store.exportData()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `kuda-poest-${new Date().toLocaleDateString('sv')}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
  'copy-export': async () => {
    try { await navigator.clipboard.writeText(store.exportData()); toast('Скопировал. Вставь куда-нибудь на хранение.'); }
    catch { toast('Браузер не дал скопировать — используй «Скачать копию»'); }
  },
  'clear-cache': () => { store.clearCache(); toast('Кэш очищен'); search(true); },
};

function bind() {
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act],[data-tab],[data-cat],[data-fav],[data-open],[data-when],[data-max],[data-sort],[data-hit],[data-recent],[data-unhide],[data-dish-fav],[data-dish-del]');
    if (!el) return;
    const ds = el.dataset;
    if (ds.fav) { ev.stopPropagation(); return toggleFav(ds.fav); }
    if (ds.act) return actions[ds.act]?.(el);
    if (ds.tab) { closeSheet(); return switchTab(ds.tab); }
    if (ds.cat) {
      if (settings.cat === ds.cat) return;
      store.saveSettings({ cat: ds.cat });
      renderHeader();
      if (S.tab !== 'search' && S.tab !== 'map') switchTab('search');
      return search();
    }
    if (ds.open) return openPlace(ds.open);
    if (ds.when) {
      S.when = ds.when === 'in' ? { mode: 'in', minutes: Number(ds.min) } : { mode: 'now' };
      closeSheet(); renderHeader(); return search();
    }
    if (ds.max) { store.saveSettings({ maxMin: Number(ds.max) }); closeSheet(); renderFilters(); return search(); }
    if (ds.sort) { store.saveSettings({ sort: ds.sort }); closeSheet(); return refilter(); }
    if (ds.hit) {
      const p = originHits[Number(ds.hit)];
      closeSheet();
      return setOrigin({ lat: p.location.latitude, lng: p.location.longitude, label: placeName(p), sub: p.shortFormattedAddress || p.formattedAddress || '', source: isDemo() ? 'demo' : 'manual' });
    }
    if (ds.recent) {
      const r = store.recents[Number(ds.recent)];
      closeSheet();
      return setOrigin({ ...r, source: 'manual' });
    }
    if (ds.unhide) { const e = saved[ds.unhide]; if (e) store.upsert(e.snap, { hidden: false }); renderSettings(); return renderResults(); }
    if (ds.dishFav || ds.dishDel) {
      const d = S.detail;
      const e = d && saved[d.id];
      if (!e) return;
      const i = Number(ds.dishFav ?? ds.dishDel);
      const dishes = e.dishes.slice();
      if (ds.dishDel) dishes.splice(i, 1); else dishes[i] = { ...dishes[i], fav: !dishes[i].fav };
      store.upsert(d.p, { dishes });
      $('#dish-list').innerHTML = dishesHtml(saved[d.id]);
      afterSavedChange();
    }
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.dataset.price) {
      const l = Number(el.dataset.price);
      const set = new Set(settings.prices);
      el.checked ? set.add(l) : set.delete(l);
      settings.prices = [...set];
      refilter();
    } else if (el.name === 'travel') {
      store.saveSettings({ travel: el.value }); renderSettings(); S.results = null; search();
    } else if (el.dataset.set === 'stations') {
      store.saveSettings({ stations: el.checked }); S.results = null; search();
    } else if (el.dataset.set === 'demo') {
      store.saveSettings({ demo: el.checked }); S.results = null; S.savedTimes = null;
      el.checked ? startDemo() : startReal();
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && sheetOpen) closeSheet();
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches?.('.card')) { ev.preventDefault(); openPlace(ev.target.dataset.open); }
  });
  // при возвращении в приложение пересчитываем «открыто ли к приходу»
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.results && !S.loading) {
      S.results = revive(S.results);
      if (S.tab === 'search') renderResults();
    }
  });
}

function startDemo() {
  setOrigin({ ...DEMO_CENTER, source: 'demo' }, { save: false });
}

function cleanupCache() {
  try {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith('kp:c:')) continue;
      const v = JSON.parse(localStorage.getItem(k));
      if (!v || v.exp < Date.now()) localStorage.removeItem(k);
    }
  } catch { /* ничего */ }
}

function init() {
  cleanupCache();
  bind();
  renderHeader();
  renderFilters();
  if (isDemo()) startDemo();
  else startReal();
  window.kpReady = true;
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // Когда на сайте появляется новая версия, новый service worker берёт управление — перезагружаемся один раз
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || sheetOpen) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
  }
}

init();
