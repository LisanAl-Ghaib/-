// Чистая логика без DOM и сети: категории, цены, часы работы, время в пути, оценка.

export const FAST = ['fast_food_restaurant', 'hamburger_restaurant', 'sandwich_shop', 'meal_takeaway', 'food_court', 'deli'];
export const CAFE = ['cafe', 'coffee_shop', 'bakery', 'tea_house', 'dessert_shop', 'ice_cream_shop', 'breakfast_restaurant', 'brunch_restaurant'];
export const BAR = ['bar', 'pub', 'wine_bar'];
// Магазины и прочее, что Google иногда отдаёт вместе с едой (супермаркеты с отделом выпечки и т.п.)
const SHOPS = ['supermarket', 'grocery_store', 'convenience_store', 'gas_station'];

export const CATS = [
  { id: 'restaurant', label: 'Ресторан', hint: 'сесть и нормально поесть', include: ['restaurant'], exclude: [...FAST, ...CAFE, ...BAR, ...SHOPS] },
  { id: 'quick', label: 'Перекус', hint: 'шаурма, бургеры, фастфуд', include: FAST, exclude: SHOPS },
  { id: 'cafe', label: 'Кафе', hint: 'кофе, выпечка, десерты', include: CAFE, exclude: SHOPS },
  { id: 'bar', label: 'Бар', hint: 'выпить и закусить', include: BAR, exclude: SHOPS },
];
/** Сколько минут нужно, чтобы спокойно поесть, — от этого зависит «успеешь или нет» */
export const NEED_MIN = { restaurant: 45, cafe: 20, quick: 15, bar: 40 };
const NOT_FOOD = /(^|_)(store|market|supermarket|mall|gas_station|wholesaler|hotel|lodging|butcher_shop|pharmacy)$/;
export const catById = (id) => CATS.find((c) => c.id === id) || CATS[0];

const FASTFOOD_NAME = /(kebab|kebap|кебаб|шаурм|шаверм|shawarma|shaurma|d[öo]ner|донер|дёнер|гирос|gyros|hot ?dog|хот-?дог|burger|бургер|фастфуд|fast ?food|стрит-?фуд|street ?food|tacos|mcdonald|kfc|subway|snack|sandwicherie|panini)/i;

export const placeName = (p) => p?.displayName?.text || p?.name || 'Без названия';

/** К какому формату относится место: restaurant | quick | cafe | bar | other (не еда) */
export function classify(p) {
  const pt = p.primaryType || '';
  const types = p.types || [];
  if (NOT_FOOD.test(pt) || SHOPS.includes(pt)) return 'other';
  if (BAR.includes(pt)) return 'bar';
  if (FAST.includes(pt)) return 'quick';
  if (CAFE.includes(pt)) return 'cafe';
  if (/(kebab|shawarma|hot_dog|taco|burrito|falafel|snack|food_stand|street_food|fast_food)/.test(pt)) return 'quick';
  if (FASTFOOD_NAME.test(placeName(p)) && priceLevelNum(p) < 3) return 'quick';
  if (pt === 'restaurant' || pt.endsWith('_restaurant') || ['steak_house', 'diner', 'bistro', 'brasserie', 'gastropub', 'bar_and_grill'].includes(pt)) return 'restaurant';
  if (types.includes('restaurant')) return 'restaurant';
  if (types.some((t) => BAR.includes(t))) return 'bar';
  if (types.some((t) => CAFE.includes(t))) return 'cafe';
  if (types.some((t) => FAST.includes(t))) return 'quick';
  return 'restaurant';
}

// ---------- Цены ----------
const LEVELS = { PRICE_LEVEL_FREE: 0, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };
export const PRICE_WORD = ['бесплатно', 'недорого', 'средние цены', 'дорого', 'очень дорого'];
export const priceLevelNum = (p) => (p && p.priceLevel in LEVELS ? LEVELS[p.priceLevel] : 0);

const money = (m) => (m ? Number(m.units || 0) + (m.nanos || 0) / 1e9 : null);
const SYMBOLS = {
  RUB: '₽', GEL: '₾', USD: '$', EUR: '€', GBP: '£', TRY: '₺', KZT: '₸', AMD: '֏', AZN: '₼', UAH: '₴', BYN: 'Br',
  UZS: 'сум', KGS: 'сом', RSD: 'дин.', PLN: 'zł', CZK: 'Kč', ILS: '₪', THB: '฿', AED: 'AED', CNY: '¥', JPY: '¥', INR: '₹',
};
function currencySymbol(code) {
  if (SYMBOLS[code]) return SYMBOLS[code];
  try {
    const parts = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0);
    return parts.find((x) => x.type === 'currency')?.value || code;
  } catch { return code; }
}
const num = (n) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(n);

/** Диапазон цен на человека, например «20–40 ₾», или null */
export function priceRangeText(p) {
  const r = p?.priceRange;
  if (!r?.startPrice) return null;
  const cur = r.startPrice.currencyCode || r.endPrice?.currencyCode;
  const a = money(r.startPrice), b = money(r.endPrice);
  const sym = cur ? currencySymbol(cur) : '';
  if (b != null && b > a) return `${num(a)}–${num(b)} ${sym}`.trim();
  return `от ${num(a)} ${sym}`.trim();
}

// ---------- Расстояния и оценка времени ----------
export function distanceM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** Грубая оценка, когда нет данных о маршрутах: пешком ~4.7 км/ч с поправкой на улицы, транспорт ~25 км/ч с ожиданием. */
export function estimateMinutes(distM) {
  const walk = (distM * 1.25) / 78;
  const transit = distM < 900 ? Infinity : 7 + (distM * 1.3) / 420;
  return { walk, transit, best: Math.min(walk, transit), mode: walk <= transit ? 'WALK' : 'TRANSIT' };
}
/** Выбор лучшего способа: пешком выигрывает, если не дольше транспорта больше чем на 3 минуты. */
export function pickBest(walk, transit) {
  const w = Number.isFinite(walk) ? walk : Infinity;
  const t = Number.isFinite(transit) ? transit : Infinity;
  if (w === Infinity && t === Infinity) return { best: Infinity, mode: null };
  if (w <= t + 3) return { best: w, mode: 'WALK' };
  return { best: t, mode: 'TRANSIT' };
}
export const parseDuration = (s) => (typeof s === 'string' && s.endsWith('s') ? parseFloat(s) / 60 : NaN);

// ---------- Рейтинг и сортировка ----------
export function bayesRating(p) {
  const r = p.rating || 0, v = p.userRatingCount || 0;
  const m = 4.0, C = 40;
  return (C * m + r * v) / (C + v);
}
export function balanceScore(p, minutes) {
  return (bayesRating(p) - 3.6) * 30 - (Number.isFinite(minutes) ? minutes : 60) * 0.9;
}

// ---------- Часы работы ----------
const WEEK = 7 * 1440;
const DAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const pt = (x) => x.day * 1440 + (x.hour || 0) * 60 + (x.minute || 0);
export const hm = (minOfWeek) => {
  const m = ((minOfWeek % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

function periodsOf(p) {
  const cur = p.currentOpeningHours?.periods;
  if (cur?.length) return cur;
  return p.regularOpeningHours?.periods || [];
}

/**
 * Статус заведения в момент времени whenMs (UTC мс).
 * state: open | closing (закроется < 20 мин) | warn (закроется < 60 мин) | closed | unknown
 */
export function statusAt(p, whenMs, deviceOffsetMin = -new Date().getTimezoneOffset()) {
  const periods = periodsOf(p);
  if (!periods.length) return { state: 'unknown', text: 'Часы не указаны' };
  const off = Number.isFinite(p.utcOffsetMinutes) ? p.utcOffsetMinutes : deviceOffsetMin;
  const d = new Date(whenMs + off * 60000);
  const now = d.getUTCDay() * 1440 + d.getUTCHours() * 60 + d.getUTCMinutes();

  const spans = [];
  for (const per of periods) {
    if (!per.open) continue;
    if (!per.close) return { state: 'open', allDay: true, text: 'Круглосуточно' };
    const o = pt(per.open);
    let c = pt(per.close);
    if (c <= o) c += WEEK;
    spans.push([o, c]);
  }
  for (const [o, c] of spans) {
    for (const t of [now, now + WEEK, now - WEEK]) {
      if (t >= o && t < c) {
        // склеиваем смежные интервалы (например, 23:59 → 00:00)
        let end = c;
        for (let changed = true, guard = 0; changed && guard < 14; guard++) {
          changed = false;
          for (const [o2, c2] of spans) {
            const gap = (((o2 - end) % WEEK) + WEEK) % WEEK;
            if (gap <= 1) { end += gap + (c2 - o2); changed = true; break; }
          }
          if (end - t >= WEEK) return { state: 'open', allDay: true, text: 'Круглосуточно' };
        }
        const left = end - t;
        const closeTxt = hm(end);
        if (left < 20) return { state: 'closing', minsLeft: left, closeAt: closeTxt, text: `Закроется через ${Math.round(left)} мин после прихода` };
        if (left < 60) return { state: 'warn', minsLeft: left, closeAt: closeTxt, text: `Закроется в ${closeTxt}, через ${Math.round(left)} мин после прихода` };
        return { state: 'open', minsLeft: left, closeAt: closeTxt, text: `Открыто до ${closeTxt}` };
      }
    }
  }
  // закрыто: ищем ближайшее открытие
  let best = Infinity, at = null;
  for (const [o] of spans) {
    const dlt = (((o - now) % WEEK) + WEEK) % WEEK;
    if (dlt < best) { best = dlt; at = o; }
  }
  if (at == null) return { state: 'closed', text: 'Закрыто' };
  const sameDay = Math.floor(at / 1440) % 7 === d.getUTCDay() && best < 1440;
  const tomorrow = Math.floor(at / 1440) % 7 === (d.getUTCDay() + 1) % 7 && best < 2 * 1440;
  const when = sameDay ? `в ${hm(at)}` : tomorrow ? `завтра в ${hm(at)}` : `${DAYS[Math.floor(at / 1440) % 7]} в ${hm(at)}`;
  return { state: 'closed', opensIn: best, opens: when, text: `Будет закрыто · откроется ${when}` };
}

const fmtLeft = (m) => (m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ''}`);

/** Сколько минут после прихода готовы подождать открытия */
export const SOON_MIN = 45;

/**
 * Итог «успеешь ли поесть»: color = green | yellow | soon | red | grey | none.
 * soon — к приходу ещё закрыто, но откроется в течение SOON_MIN минут.
 * green — открыто ещё долго; yellow — к приходу начнут закрываться; red — формально открыто, но не успеешь;
 * grey — закрыто сейчас и к приходу; none — часы неизвестны.
 */
export function verdict(p, departMs, arriveMs, cat = 'restaurant') {
  const need = NEED_MIN[cat] || 30;
  const a = statusAt(p, arriveMs);
  if (a.state === 'unknown') return { color: 'none', text: 'Часы работы не указаны', short: 'часы?' };
  if (a.allDay) return { color: 'green', text: 'Круглосуточно', short: '24/7' };
  if (a.state === 'closed') {
    // во Франции и не только многие открываются к ужину (19:00) — такие места не прячем
    if (Number.isFinite(a.opensIn) && a.opensIn <= SOON_MIN) {
      const w = Math.max(1, Math.round(a.opensIn));
      return { color: 'soon', text: `Откроется ${a.opens} · подождать ${fmtLeft(w)}`, short: a.opens.replace(/^в /, 'с ') };
    }
    const now = statusAt(p, departMs);
    if (now.state !== 'closed' && now.closeAt) return { color: 'red', text: `Не успеешь: закроется в ${now.closeAt}, раньше чем доберёшься`, short: `до ${now.closeAt}` };
    return { color: 'grey', text: `Закрыто · откроется ${a.opens || ''}`.trim(), short: 'закрыто' };
  }
  const left = Math.round(a.minsLeft);
  if (left < need) return { color: 'red', text: `Не успеешь поесть: закроется в ${a.closeAt}, через ${fmtLeft(left)} после прихода`, short: `до ${a.closeAt}` };
  if (left < need + 45) return { color: 'yellow', text: `Скоро закроется: в ${a.closeAt}, у тебя будет ${fmtLeft(left)}`, short: `до ${a.closeAt}` };
  return { color: 'green', text: `Открыто до ${a.closeAt}`, short: `до ${a.closeAt}` };
}
/** Короткая запись числа отзывов: 1240 → «1,2 тыс.» */
export const fmtShort = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.', ',')} тыс.` : String(n || 0));

/** Проходит ли место фильтр «открыто к приходу» */
export const okOnArrival = (st) => st.state === 'open' || st.state === 'warn' || st.state === 'unknown';

// ---------- Время ----------
export function departureMs(when, nowMs = Date.now()) {
  if (!when || when.mode === 'now') return nowMs;
  if (when.mode === 'in') return nowMs + (when.minutes || 0) * 60000;
  if (when.mode === 'at' && /^\d\d:\d\d$/.test(when.at || '')) {
    const [h, m] = when.at.split(':').map(Number);
    const d = new Date(nowMs);
    d.setHours(h, m, 0, 0);
    if (d.getTime() < nowMs - 5 * 60000) d.setDate(d.getDate() + 1);
    return Math.max(d.getTime(), nowMs);
  }
  return nowMs;
}
export const clock = (ms) => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
export const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
};
export const fmtCount = (n) => new Intl.NumberFormat('ru-RU').format(n || 0);
export const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`);
