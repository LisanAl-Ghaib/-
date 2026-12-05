// Демо-режим: вымышленный район с веткой метро и вымышленными заведениями.
// Отвечает тем же интерфейсом, что и createGoogleApi, поэтому всё приложение работает так же.

import { distanceM } from './logic.js?v=2';

export const DEMO_CENTER = { lat: 55.7601, lng: 37.6255, label: 'Ст. Кленовая (демо)', sub: 'Вымышленный район' };

const STATIONS = [
  { name: 'Гончарная', dLng: -0.046 },
  { name: 'Липовая', dLng: -0.022 },
  { name: 'Кленовая', dLng: 0.0006 },
  { name: 'Ткацкая', dLng: 0.024 },
  { name: 'Мельничная', dLng: 0.049 },
].map((s, i) => ({ ...s, i, lat: DEMO_CENTER.lat + (i % 2 ? 0.0012 : -0.0008), lng: DEMO_CENTER.lng + s.dLng }));
const HOME = 2; // индекс «своей» станции

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const R = (a, b) => ({ startPrice: { currencyCode: 'RUB', units: String(a) }, ...(b ? { endPrice: { currencyCode: 'RUB', units: String(b) } } : {}) });
const LV = ['', 'PRICE_LEVEL_INEXPENSIVE', 'PRICE_LEVEL_MODERATE', 'PRICE_LEVEL_EXPENSIVE', 'PRICE_LEVEL_VERY_EXPENSIVE'];

// [название, primaryType, подпись типа, уровень цен, диапазон, рейтинг, отзывов, часы, станция-«центр», бронь]
const RAW = [
  ['Тёплый очаг', 'restaurant', 'Грузинская кухня', 2, R(1200, 2000), 4.7, 2350, 'late', 2, true],
  ['Белая скатерть', 'fine_dining_restaurant', 'Высокая кухня', 4, R(5000, 9000), 4.7, 412, 'eve', 2, true],
  ['Траттория на углу', 'italian_restaurant', 'Итальянская кухня', 2, R(1500, 2500), 4.5, 1830, 'day', 1, true],
  ['Пельменная №3', 'restaurant', 'Русская кухня', 1, R(500, 900), 4.3, 2210, 'day', 2, false],
  ['Сычуань', 'chinese_restaurant', 'Китайская кухня', 2, R(1000, 2000), 4.4, 960, 'day', 3, true],
  ['Рыба и лёд', 'seafood_restaurant', 'Рыба и морепродукты', 3, R(3000, 5000), 4.6, 640, 'eve', 3, true],
  ['Вок и рис', 'asian_restaurant', 'Азиатская кухня', 1, R(600, 1000), 4.1, 380, 'soon', 2, false],
  ['Мясо на углях', 'steak_house', 'Стейк-хаус', 3, R(2500, 4000), 4.5, 1210, 'late', 4, true],
  ['Кухня Леванта', 'middle_eastern_restaurant', 'Ближневосточная кухня', 2, R(1200, 2000), 4.6, 530, 'day', 1, true],
  ['Ками', 'sushi_restaurant', 'Суши', 2, R(1500, 2500), 4.2, 770, 'day', 0, false],
  ['Столовая «Заводская»', 'restaurant', 'Столовая', 1, R(350, 600), 4.0, 190, 'lunch', 4, false],
  ['Бистро «Ламбик»', 'french_restaurant', 'Французская кухня', 3, R(2500, 3500), 4.8, 290, 'eve', 3, true],
  ['Кебаб «Сахиб»', 'fast_food_restaurant', 'Кебаб', 1, R(300, 500), 4.4, 1520, 'late', 2, false],
  ['Шаурма на Ткацкой', 'fast_food_restaurant', 'Шаурма', 1, R(250, 400), 4.1, 870, '24', 3, false],
  ['Гриль-гриль', 'hamburger_restaurant', 'Бургеры', 1, R(500, 900), 4.5, 2040, 'late', 2, false],
  ['Хот-дог станция', 'fast_food_restaurant', 'Хот-доги', 1, R(200, 350), 3.9, 310, 'day', 1, false],
  ['Пицца по кусочкам', 'meal_takeaway', 'Пицца навынос', 1, R(200, 400), 4.3, 460, 'day', 2, false],
  ['Фуд-корт «Мельница»', 'food_court', 'Фуд-корт', 1, R(300, 800), 4.0, 1100, 'day', 4, false],
  ['Кофе и корица', 'coffee_shop', 'Кофейня', 1, R(300, 600), 4.7, 980, 'early', 2, false],
  ['Пекарня «Батон»', 'bakery', 'Пекарня', 1, R(200, 500), 4.6, 1420, 'early', 1, false],
  ['Сорок трав', 'tea_house', 'Чайная', 2, R(500, 1000), 4.5, 300, 'day', 3, true],
  ['Сырники и точка', 'breakfast_restaurant', 'Завтраки', 2, R(500, 900), 4.4, 650, 'early', 2, false],
  ['Пломбир', 'ice_cream_shop', 'Мороженое', 1, R(200, 400), 4.6, 210, 'day', 0, false],
  ['Пивной погреб', 'pub', 'Паб', 2, R(800, 1500), 4.4, 1340, 'bar', 2, true],
  ['Винная полка', 'wine_bar', 'Винный бар', 3, R(1500, 3000), 4.7, 520, 'bar', 1, true],
  ['Коктейльная 22', 'bar', 'Коктейль-бар', 3, R(1200, 2000), 4.6, 870, 'bar', 3, true],
  ['Рюмочная у моста', 'bar', 'Бар', 1, R(400, 800), 4.3, 640, 'late', 2, false],
];

const per = (day, oh, om, cd, ch, cm) => ({ open: { day, hour: oh, minute: om }, close: { day: cd, hour: ch, minute: cm } });
function hours(kind) {
  const P = [];
  if (kind === '24') return { periods: [{ open: { day: 0, hour: 0, minute: 0 } }], weekdayDescriptions: ['Круглосуточно'] };
  if (kind === 'soon') {
    // закрывается примерно через 50 минут от «сейчас» — чтобы показать предупреждение
    const d = new Date(Date.now() + 50 * 60000);
    const h = d.getHours(), m = d.getMinutes() < 30 ? 0 : 30;
    const openH = Math.max(0, h - 10);
    for (let day = 0; day < 7; day++) P.push(per(day, openH, 0, day, h, m));
    const t = `${String(openH).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    return { periods: P, weekdayDescriptions: DAYS.map((x) => `${x}: ${t}`) };
  }
  const spec = { day: [11, 23], late: [12, 26], eve: [17, 24], lunch: [8, 17], early: [8, 20], bar: [17, 27] }[kind];
  for (let day = 0; day < 7; day++) {
    const [o, c] = spec;
    const extra = kind === 'bar' && (day === 5 || day === 6) ? 2 : 0;
    const close = c + extra;
    P.push(per(day, o, 0, (day + Math.floor(close / 24)) % 7, close % 24, 0));
  }
  const t = `${String(spec[0]).padStart(2, '0')}:00–${String((spec[1]) % 24).padStart(2, '0')}:00`;
  return { periods: P, weekdayDescriptions: DAYS.map((x) => `${x}: ${t}`) };
}
const DAYS = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

const REVIEWS = {
  restaurant: [
    [5, 'Пришли без брони в пятницу — нашли столик через 10 минут. Порции большие, официант помог с выбором.'],
    [4, 'Вкусно, но к девяти вечера шумно. Десерты стоят своих денег.'],
    [3, 'Еда хорошая, обслуживание медленное: горячее ждали 40 минут.'],
  ],
  quick: [
    [5, 'Быстро, сытно, недорого. Соус фирменный — бомба.'],
    [4, 'Нормально перекусить по пути. Сесть особо негде.'],
    [3, 'В час пик очередь минут на пятнадцать.'],
  ],
  cafe: [
    [5, 'Лучший флэт уайт в районе, выпечка свежая с утра.'],
    [4, 'Уютно, есть розетки. К вечеру выпечку разбирают.'],
    [4, 'Хорошие завтраки, по выходным лучше приходить до 11.'],
  ],
  bar: [
    [5, 'Бармены знают своё дело, сделали коктейль под настроение.'],
    [4, 'Хороший выбор, но в выходные битком.'],
    [3, 'Закуски так себе, а напитки отличные.'],
  ],
};
const AUTHORS = ['Анна К.', 'Дмитрий', 'Лена Ш.', 'Игорь П.', 'Мария', 'Тимур'];
const AGO = ['неделю назад', '2 недели назад', 'месяц назад', '3 месяца назад'];

function catOf(pt) {
  if (['bar', 'pub', 'wine_bar'].includes(pt)) return 'bar';
  if (['fast_food_restaurant', 'hamburger_restaurant', 'meal_takeaway', 'food_court'].includes(pt)) return 'quick';
  if (['coffee_shop', 'bakery', 'tea_house', 'breakfast_restaurant', 'ice_cream_shop'].includes(pt)) return 'cafe';
  return 'restaurant';
}

const PLACES = RAW.map(([name, primaryType, label, lvl, range, rating, count, h, st, reservable], i) => {
  const s = STATIONS[st];
  const r = (st === HOME ? 250 : 120) + rnd() * (st === HOME ? 700 : 450);
  const a = rnd() * Math.PI * 2;
  const lat = s.lat + (r * Math.cos(a)) / 111320;
  const lng = s.lng + (r * Math.sin(a)) / (111320 * Math.cos((s.lat * Math.PI) / 180));
  const cat = catOf(primaryType);
  return {
    id: 'demo-' + i,
    demo: true,
    displayName: { text: name, languageCode: 'ru' },
    primaryType,
    primaryTypeDisplayName: { text: label, languageCode: 'ru' },
    types: [primaryType, cat === 'restaurant' || cat === 'quick' ? 'restaurant' : cat, 'food', 'point_of_interest', 'establishment'],
    location: { latitude: lat, longitude: lng },
    rating,
    userRatingCount: count,
    priceLevel: LV[lvl],
    priceRange: range,
    regularOpeningHours: hours(h),
    utcOffsetMinutes: -new Date().getTimezoneOffset(),
    businessStatus: 'OPERATIONAL',
    shortFormattedAddress: `ул. ${['Ткацкая', 'Липовая', 'Кленовая', 'Мельничная', 'Гончарная'][(i + st) % 5]}, ${3 + ((i * 7) % 40)}`,
    reservable,
    _station: st,
    _cat: cat,
  };
});

const ll = (p) => ({ lat: p.location.latitude, lng: p.location.longitude });
const nearestStation = (pt) => STATIONS.reduce((b, s) => (distanceM(pt, s) < distanceM(pt, b) ? s : b), STATIONS[0]);
const walkMin = (a, b) => (distanceM(a, b) * 1.25) / 78;

function transitPlan(origin, dest) {
  const s0 = nearestStation(origin), s1 = nearestStation(dest);
  if (s0.i === s1.i) return null;
  const w1 = walkMin(origin, s0), w2 = walkMin(s1, dest);
  const stops = Math.abs(s0.i - s1.i);
  const ride = stops * 2.2;
  return { minutes: w1 + 3 + ride + w2, s0, s1, w1, w2, stops, ride };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function createDemoApi() {
  async function nearby({ center, radius, include, excludePrimary }) {
    await wait(120);
    return PLACES.filter((p) => {
      if (distanceM(center, ll(p)) > radius) return false;
      const t = p.types;
      if (excludePrimary?.includes(p.primaryType)) return false;
      return include.some((x) => t.includes(x));
    }).map((p) => ({ ...p }));
  }
  async function stations(center, radius) {
    await wait(80);
    return STATIONS.filter((s) => distanceM(center, s) <= radius)
      .sort((a, b) => distanceM(center, a) - distanceM(center, b))
      .map((s) => ({ id: 'st-' + s.i, displayName: { text: s.name }, location: { latitude: s.lat, longitude: s.lng }, types: ['subway_station'] }));
  }
  async function details(id) {
    await wait(150);
    const p = PLACES.find((x) => x.id === id);
    if (!p) return null;
    const n = Number(id.split('-')[1]);
    const reviews = REVIEWS[p._cat].map(([rating, text], k) => ({
      rating,
      text: { text, languageCode: 'ru' },
      relativePublishTimeDescription: AGO[(n + k) % AGO.length],
      authorAttribution: { displayName: AUTHORS[(n + k) % AUTHORS.length] },
    }));
    return {
      ...p,
      formattedAddress: p.shortFormattedAddress + ' (вымышленный адрес)',
      reviews,
      editorialSummary: { text: 'Демо-заведение: всё, что здесь написано, придумано для примера.' },
      outdoorSeating: n % 3 === 0,
      servesVegetarianFood: n % 2 === 0,
      servesCocktails: p._cat === 'bar',
      servesWine: p._cat !== 'quick',
      goodForGroups: n % 4 !== 1,
      takeout: p._cat !== 'bar',
    };
  }
  async function textSearch(q) {
    await wait(120);
    const s = q.trim().toLowerCase();
    const hits = STATIONS.filter((x) => !s || x.name.toLowerCase().includes(s.replace(/^(ст\.?|станция|метро)\s*/, '')));
    return (hits.length ? hits : STATIONS).map((x) => ({
      id: 'st-' + x.i,
      displayName: { text: 'Ст. ' + x.name + ' (демо)' },
      shortFormattedAddress: 'Вымышленная ветка метро',
      location: { latitude: x.lat, longitude: x.lng },
    }));
  }
  async function matrix(origin, dests, mode) {
    await wait(200);
    return dests.map((d) => {
      if (mode === 'WALK') return { minutes: walkMin(origin, d), meters: distanceM(origin, d) * 1.25 };
      const t = transitPlan(origin, d);
      return t ? { minutes: t.minutes, meters: NaN } : { minutes: NaN, meters: NaN };
    });
  }
  async function transitRoute(origin, dest) {
    await wait(150);
    const t = transitPlan(origin, dest);
    if (!t) return null;
    return {
      minutes: t.minutes,
      steps: [
        { kind: 'walk', minutes: t.w1, meters: distanceM(origin, t.s0) * 1.25 },
        { kind: 'transit', minutes: t.ride + 3, vehicle: 'Метро', vehicleType: 'SUBWAY', line: '2', color: '#2E7D32', textColor: '#ffffff', stops: t.stops, from: t.s0.name, to: t.s1.name, departAt: '', headsign: t.s1.i > t.s0.i ? 'Мельничная' : 'Гончарная' },
        { kind: 'walk', minutes: t.w2, meters: distanceM(t.s1, dest) * 1.25 },
      ],
    };
  }
  return { kind: 'demo', nearby, stations, details, textSearch, matrix, transitRoute, photoUrl: () => '' };
}
