import assert from 'node:assert/strict';
import * as L from '../js/logic.js';

// Часы: место UTC+4, работает 12:00–02:00 каждый день
const per = (d, oh, cd, ch) => ({ open: { day: d, hour: oh, minute: 0 }, close: { day: cd, hour: ch, minute: 0 } });
const late = { utcOffsetMinutes: 240, regularOpeningHours: { periods: [0,1,2,3,4,5,6].map((d) => per(d, 12, (d + 1) % 7, 2)) } };
// 2026-12-05 — суббота (day 6). 19:00 местного = 15:00 UTC
const at = (h, m = 0, day = 5) => Date.UTC(2026, 11, day, h - 4, m);
let s = L.statusAt(late, at(19));
assert.equal(s.state, 'open'); assert.equal(s.closeAt, '02:00');
s = L.statusAt(late, at(25, 30)); // 01:30 воскресенья
assert.equal(s.state, 'warn', JSON.stringify(s));
s = L.statusAt(late, at(25, 50)); // 01:50
assert.equal(s.state, 'closing');
s = L.statusAt(late, at(27)); // 03:00 вс
assert.equal(s.state, 'closed'); assert.match(s.text, /в 12:00/);
s = L.statusAt(late, at(9, 0, 6)); // вс 09:00 → откроется в 12:00 сегодня
assert.match(s.text, /откроется в 12:00/);

// Неделя через границу субботы → воскресенья (day 6 → 0)
const satNight = { utcOffsetMinutes: 0, regularOpeningHours: { periods: [per(6, 20, 0, 4)] } };
assert.equal(L.statusAt(satNight, Date.UTC(2026, 11, 6, 1)).state, 'open'); // вс 01:00
assert.equal(L.statusAt(satNight, Date.UTC(2026, 11, 5, 21)).state, 'open'); // сб 21:00
assert.match(L.statusAt(satNight, Date.UTC(2026, 11, 7, 12)).text, /суббота в 20:00/); // пн

// Круглосуточно
assert.equal(L.statusAt({ regularOpeningHours: { periods: [{ open: { day: 0, hour: 0, minute: 0 } }] } }, Date.now()).text, 'Круглосуточно');
// Склейка 00:00–23:59 каждый день → круглосуточно
const glued = { utcOffsetMinutes: 0, regularOpeningHours: { periods: [0,1,2,3,4,5,6].map((d) => ({ open: { day: d, hour: 0, minute: 0 }, close: { day: d, hour: 23, minute: 59 } })) } };
assert.equal(L.statusAt(glued, Date.UTC(2026, 11, 5, 23, 50)).state, 'open');
// Склейка 10:00–23:59 + 00:00–02:00 следующего дня
const split = { utcOffsetMinutes: 0, regularOpeningHours: { periods: [per(5, 10, 5, 23), { open: { day: 6, hour: 0, minute: 0 }, close: { day: 6, hour: 2, minute: 0 } }].map((p, i) => i === 0 ? { open: p.open, close: { day: 5, hour: 23, minute: 59 } } : p) } };
s = L.statusAt(split, Date.UTC(2026, 11, 4, 23, 30)); // пт 23:30
assert.equal(s.state, 'open', JSON.stringify(s)); assert.equal(s.closeAt, '02:00');
// Нет часов
assert.equal(L.statusAt({}, Date.now()).state, 'unknown');

// Классификация
assert.equal(L.classify({ primaryType: 'turkish_restaurant', displayName: { text: 'Kebab King' }, priceLevel: 'PRICE_LEVEL_INEXPENSIVE' }), 'quick');
assert.equal(L.classify({ primaryType: 'turkish_restaurant', displayName: { text: 'Anatolia' } }), 'restaurant');
assert.equal(L.classify({ primaryType: 'wine_bar', displayName: { text: 'X' } }), 'bar');
assert.equal(L.classify({ primaryType: 'hamburger_restaurant', displayName: { text: 'X' } }), 'quick');
assert.equal(L.classify({ primaryType: 'coffee_shop', displayName: { text: 'X' } }), 'cafe');
assert.equal(L.classify({ primaryType: 'night_club', types: ['bar'], displayName: { text: 'X' } }), 'bar');

// Цены
assert.equal(L.priceRangeText({ priceRange: { startPrice: { currencyCode: 'GEL', units: '20' }, endPrice: { currencyCode: 'GEL', units: '40' } } }), '20–40 ₾');
assert.equal(L.priceRangeText({ priceRange: { startPrice: { currencyCode: 'RUB', units: '1500' } } }).replace(/\s/g, ' '), 'от 1 500 ₽');
assert.equal(L.priceRangeText({}), null);

// Выбор способа
assert.deepEqual(L.pickBest(9, 7), { best: 9, mode: 'WALK' });
assert.deepEqual(L.pickBest(25, 9), { best: 9, mode: 'TRANSIT' });
assert.deepEqual(L.pickBest(NaN, 12), { best: 12, mode: 'TRANSIT' });

// Время выхода
const now = new Date(2026, 11, 5, 20, 0).getTime();
assert.equal(new Date(L.departureMs({ mode: 'at', at: '19:00' }, now)).getDate(), 6); // уже прошло → завтра
assert.equal(new Date(L.departureMs({ mode: 'at', at: '21:30' }, now)).getHours(), 21);
assert.equal(L.departureMs({ mode: 'in', minutes: 30 }, now), now + 30 * 60000);
assert.equal(L.plural(21, 'место', 'места', 'мест'), 'место');
assert.equal(L.plural(12, 'место', 'места', 'мест'), 'мест');
console.log('logic: all ok');

// «Успеешь ли поесть»: место UTC+1, ресторан 12:00–23:00
const rest = { utcOffsetMinutes: 60, regularOpeningHours: { periods: [0,1,2,3,4,5,6].map((d) => per(d, 12, d, 23)) } };
const loc = (h, m = 0) => Date.UTC(2026, 11, 5, h - 1, m); // суббота, местное время
assert.equal(L.verdict(rest, loc(19), loc(19, 15), 'restaurant').color, 'green');
assert.equal(L.verdict(rest, loc(21, 30), loc(21, 45), 'restaurant').color, 'yellow'); // 75 мин до закрытия
assert.equal(L.verdict(rest, loc(22, 10), loc(22, 25), 'restaurant').color, 'red'); // 35 мин — поесть не успеешь
assert.equal(L.verdict(rest, loc(22, 10), loc(22, 25), 'quick').color, 'yellow'); // перекусить — успеешь
assert.equal(L.verdict(rest, loc(22, 50), loc(23, 5), 'restaurant').color, 'red'); // открыто сейчас, к приходу закрыто
assert.match(L.verdict(rest, loc(22, 50), loc(23, 5), 'restaurant').text, /Не успеешь/);
assert.equal(L.verdict(rest, loc(23, 30), loc(23, 45), 'restaurant').color, 'grey'); // закрыто и сейчас
assert.equal(L.verdict(rest, loc(11, 50), loc(12, 5), 'restaurant').color, 'green'); // откроется к приходу
assert.equal(L.verdict({}, loc(12), loc(12), 'bar').color, 'none');
// Обед 12–14:30, ужин 19–23: в 18:20 приходишь в 18:40 — «откроется в 19:00»
const fr = { utcOffsetMinutes: 60, regularOpeningHours: { periods: [0,1,2,3,4,5,6].flatMap((d) => [{ open: { day: d, hour: 12, minute: 0 }, close: { day: d, hour: 14, minute: 30 } }, per(d, 19, d, 23)]) } };
const soon = L.verdict(fr, loc(18, 20), loc(18, 40), 'restaurant');
assert.equal(soon.color, 'soon');
assert.equal(soon.short, 'с 19:00');
assert.match(soon.text, /Откроется в 19:00 · подождать 20 мин/);
assert.equal(L.verdict(fr, loc(16), loc(16, 20), 'restaurant').color, 'grey'); // ждать 2 ч 40 мин — закрыто
assert.equal(L.verdict(fr, loc(14, 20), loc(14, 40), 'restaurant').color, 'red'); // открыто сейчас, к приходу закрыто надолго
// Супермаркет — не еда
assert.equal(L.classify({ primaryType: 'supermarket', types: ['supermarket', 'deli', 'bakery'], displayName: { text: 'franprix' } }), 'other');
assert.equal(L.classify({ primaryType: 'kebab_shop', displayName: { text: 'Istanbul' } }), 'quick');
assert.equal(L.classify({ primaryType: 'restaurant', displayName: { text: "O'Tacos" } }), 'quick');
assert.equal(L.fmtShort(1240), '1,2 тыс.');
console.log('verdict: all ok');
