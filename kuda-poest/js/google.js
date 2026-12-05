// Обращения к Google Places API (New) и Routes API напрямую из браузера (оба поддерживают CORS).
// Ключ хранится только на устройстве пользователя.

const PLACES = 'https://places.googleapis.com/v1';
const ROUTES = 'https://routes.googleapis.com';
const LANG = 'ru';

export class ApiError extends Error {
  constructor(message, { status, reason, service } = {}) {
    super(message);
    this.status = status;
    this.reason = reason;
    this.service = service;
  }
}

const SERVICE_NAME = { 'places.googleapis.com': 'Places API (New)', 'routes.googleapis.com': 'Routes API' };

/** Понятное объяснение ошибки Google на русском */
export function explainError(e) {
  if (!(e instanceof ApiError)) return e?.message?.includes('Failed to fetch') ? 'Нет соединения с интернетом' : (e?.message || 'Неизвестная ошибка');
  const api = SERVICE_NAME[e.service] || 'нужный API';
  switch (e.reason) {
    case 'API_KEY_INVALID': return 'Ключ Google неверный. Проверь, что скопировал его целиком.';
    case 'SERVICE_DISABLED':
    case 'accessNotConfigured': return `В Google Cloud не включён ${api}. Включи его в разделе APIs & Services → Library.`;
    case 'API_KEY_HTTP_REFERRER_BLOCKED': return 'Ключ ограничен другими сайтами. Добавь адрес этого приложения в ограничения ключа (Website restrictions).';
    case 'API_KEY_SERVICE_BLOCKED': return `В ограничениях ключа не разрешён ${api}.`;
    case 'BILLING_DISABLED': return 'В проекте Google Cloud не подключён биллинг. Без него Google не выдаёт данные, даже в бесплатном лимите.';
    case 'RATE_LIMIT_EXCEEDED':
    case 'RESOURCE_EXHAUSTED': return 'Исчерпан лимит запросов Google (или дневная квота). Попробуй позже.';
    default: return `Google: ${e.message}`;
  }
}

async function call(url, { key, mask, body }) {
  const headers = { 'X-Goog-Api-Key': key };
  if (mask) headers['X-Goog-FieldMask'] = mask;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* не JSON */ }
  if (!res.ok) {
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const info = err?.details?.find((d) => d.reason);
    throw new ApiError(err?.message || `${res.status} ${res.statusText}`, {
      status: res.status,
      reason: info?.reason || err?.status,
      service: info?.metadata?.service || new URL(url).host,
    });
  }
  return data;
}

// Если Google не узнал поле или тип (400 INVALID_ARGUMENT, не про ключ) — повторяем запрос в упрощённом виде.
const isSchemaError = (e) => e instanceof ApiError && e.status === 400 && !/KEY/.test(e.reason || '');

const LIST_FIELDS = [
  'id', 'displayName', 'primaryType', 'types', 'location', 'rating', 'userRatingCount', 'priceLevel',
  'regularOpeningHours', 'utcOffsetMinutes', 'businessStatus', 'shortFormattedAddress', 'googleMapsUri',
];
const LIST_EXTRA = ['priceRange', 'primaryTypeDisplayName', 'currentOpeningHours'];

const DETAIL_FIELDS = [
  'id', 'displayName', 'primaryType', 'types', 'formattedAddress', 'shortFormattedAddress', 'location', 'rating', 'userRatingCount',
  'priceLevel', 'regularOpeningHours', 'utcOffsetMinutes', 'businessStatus', 'nationalPhoneNumber', 'internationalPhoneNumber',
  'websiteUri', 'googleMapsUri', 'reservable', 'reviews', 'photos', 'editorialSummary', 'dineIn', 'takeout', 'delivery',
  'outdoorSeating', 'servesVegetarianFood', 'servesCocktails', 'servesBeer', 'servesWine', 'goodForGroups', 'liveMusic',
];

let listExtraOk = true;
let detailExtraOk = true;

export function createGoogleApi(key) {
  const circle = (c, radius) => ({ circle: { center: { latitude: c.lat, longitude: c.lng }, radius } });

  async function nearby({ center, radius, include, excludePrimary, rank = 'POPULARITY', max = 20 }) {
    const body = {
      includedTypes: include,
      maxResultCount: max,
      rankPreference: rank,
      languageCode: LANG,
      locationRestriction: circle(center, Math.min(50000, Math.max(50, Math.round(radius)))),
    };
    if (excludePrimary?.length) body.excludedPrimaryTypes = excludePrimary;
    const fields = listExtraOk ? [...LIST_FIELDS, ...LIST_EXTRA] : LIST_FIELDS;
    try {
      const data = await call(`${PLACES}/places:searchNearby`, { key, body, mask: fields.map((f) => 'places.' + f).join(',') });
      return data?.places || [];
    } catch (e) {
      if (!isSchemaError(e)) throw e;
      const aboutFields = /field/i.test(e.message);
      if (listExtraOk && (aboutFields || !/type/i.test(e.message))) {
        listExtraOk = false;
        return nearby({ center, radius, include, excludePrimary, rank, max });
      }
      if (include.length > 1 || excludePrimary?.length) {
        // какой-то тип Google не принял — ищем просто по основному
        return nearby({ center, radius, include: [include[0]], rank, max });
      }
      throw e;
    }
  }

  async function stations(center, radius) {
    const body = {
      // train_station — это и электрички/RER/МЦД, без них в пригородах станций «нет»
      includedTypes: ['subway_station', 'light_rail_station', 'train_station'],
      maxResultCount: 15,
      rankPreference: 'DISTANCE',
      languageCode: LANG,
      locationRestriction: circle(center, Math.round(radius)),
    };
    const data = await call(`${PLACES}/places:searchNearby`, { key, body, mask: 'places.id,places.displayName,places.location,places.types' });
    return data?.places || [];
  }

  async function details(id) {
    const fields = detailExtraOk ? [...DETAIL_FIELDS, ...LIST_EXTRA] : DETAIL_FIELDS;
    try {
      return await call(`${PLACES}/places/${encodeURIComponent(id)}?languageCode=${LANG}`, { key, mask: fields.join(',') });
    } catch (e) {
      if (detailExtraOk && isSchemaError(e)) { detailExtraOk = false; return details(id); }
      throw e;
    }
  }

  async function textSearch(query, bias) {
    const body = { textQuery: query, languageCode: LANG, pageSize: 6 };
    if (bias) body.locationBias = circle(bias, 30000);
    const data = await call(`${PLACES}/places:searchText`, {
      key, body, mask: 'places.id,places.displayName,places.formattedAddress,places.shortFormattedAddress,places.location,places.primaryType',
    });
    return data?.places || [];
  }

  /** Матрица времени в пути: одна точка → много точек. Возвращает минуты (или NaN) по индексу назначения. */
  async function matrix(origin, dests, mode, departMs) {
    const out = new Array(dests.length).fill(null).map(() => ({ minutes: NaN, meters: NaN }));
    const wp = (c) => ({ waypoint: { location: { latLng: { latitude: c.lat, longitude: c.lng } } } });
    const CHUNK = mode === 'TRANSIT' ? 90 : 200;
    for (let i = 0; i < dests.length; i += CHUNK) {
      const part = dests.slice(i, i + CHUNK);
      const body = { origins: [wp(origin)], destinations: part.map(wp), travelMode: mode, languageCode: LANG };
      if (mode === 'TRANSIT' && departMs && departMs > Date.now() + 60000) body.departureTime = new Date(departMs).toISOString();
      const rows = await call(`${ROUTES}/distanceMatrix/v2:computeRouteMatrix`, {
        key, body, mask: 'originIndex,destinationIndex,duration,distanceMeters,condition,status',
      });
      for (const r of rows || []) {
        const idx = (r.destinationIndex ?? 0) + i; // в JSON нулевой индекс может отсутствовать
        if (r.condition === 'ROUTE_NOT_FOUND' || (r.status && r.status.code)) continue;
        const sec = parseFloat(r.duration);
        if (Number.isFinite(sec)) out[idx] = { minutes: sec / 60, meters: r.distanceMeters ?? NaN };
      }
    }
    return out;
  }

  /** Подробный маршрут на транспорте: шаги пешком / линия / остановки */
  async function transitRoute(origin, dest, departMs) {
    const body = {
      origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
      destination: { location: { latLng: { latitude: dest.lat, longitude: dest.lng } } },
      travelMode: 'TRANSIT',
      languageCode: LANG,
      computeAlternativeRoutes: false,
    };
    if (departMs && departMs > Date.now() + 60000) body.departureTime = new Date(departMs).toISOString();
    const data = await call(`${ROUTES}/directions/v2:computeRoutes`, {
      key, body,
      mask: 'routes.duration,routes.distanceMeters,routes.legs.steps.travelMode,routes.legs.steps.staticDuration,routes.legs.steps.distanceMeters,routes.legs.steps.transitDetails',
    });
    const route = data?.routes?.[0];
    if (!route) return null;
    return simplifySteps(route);
  }

  const photoUrl = (name, w = 800) => `${PLACES}/${name}/media?maxWidthPx=${w}&key=${encodeURIComponent(key)}`;

  return { kind: 'google', nearby, stations, details, textSearch, matrix, transitRoute, photoUrl };
}

/** Сворачивает шаги маршрута в компактную цепочку: [пешком 4 мин] → [M2 · 2 ост.] → [пешком 3 мин] */
export function simplifySteps(route) {
  const steps = (route.legs || []).flatMap((l) => l.steps || []);
  const out = [];
  for (const s of steps) {
    const min = parseFloat(s.staticDuration) / 60 || 0;
    if (s.travelMode === 'TRANSIT' && s.transitDetails) {
      const td = s.transitDetails;
      const line = td.transitLine || {};
      out.push({
        kind: 'transit',
        minutes: min,
        vehicle: line.vehicle?.name?.text || vehicleName(line.vehicle?.type),
        vehicleType: line.vehicle?.type || '',
        line: line.nameShort || line.name || '',
        color: line.color || '',
        textColor: line.textColor || '',
        stops: td.stopCount || 0,
        from: td.stopDetails?.departureStop?.name || '',
        to: td.stopDetails?.arrivalStop?.name || '',
        departAt: td.stopDetails?.departureTime || td.localizedValues?.departureTime?.time?.text || '',
        headsign: td.headsign || '',
      });
    } else {
      const last = out[out.length - 1];
      if (last && last.kind === 'walk') { last.minutes += min; last.meters += s.distanceMeters || 0; }
      else out.push({ kind: 'walk', minutes: min, meters: s.distanceMeters || 0 });
    }
  }
  return { minutes: parseFloat(route.duration) / 60, meters: route.distanceMeters || 0, steps: out.filter((s) => s.kind !== 'walk' || s.minutes >= 0.5) };
}

function vehicleName(type) {
  return ({ SUBWAY: 'Метро', METRO_RAIL: 'Метро', BUS: 'Автобус', INTERCITY_BUS: 'Автобус', TROLLEYBUS: 'Троллейбус', TRAM: 'Трамвай', LIGHT_RAIL: 'Трамвай', RAIL: 'Электричка', HEAVY_RAIL: 'Поезд', COMMUTER_TRAIN: 'Электричка', MONORAIL: 'Монорельс', FERRY: 'Паром', CABLE_CAR: 'Канатка', FUNICULAR: 'Фуникулёр', SHARE_TAXI: 'Маршрутка' })[type] || 'Транспорт';
}

/** Быстрая проверка ключа: дешёвые запросы к обоим API */
export async function checkKey(key, center) {
  const res = { places: null, routes: null };
  try {
    await call(`${PLACES}/places:searchText`, { key, body: { textQuery: 'restaurant', pageSize: 1 }, mask: 'places.id' });
    res.places = { ok: true };
  } catch (e) { res.places = { ok: false, msg: explainError(e) }; }
  try {
    const a = center || { lat: 51.5007, lng: -0.1246 };
    const b = { lat: a.lat + 0.004, lng: a.lng + 0.004 };
    await call(`${ROUTES}/distanceMatrix/v2:computeRouteMatrix`, {
      key, mask: 'destinationIndex,duration',
      body: { origins: [{ waypoint: { location: { latLng: { latitude: a.lat, longitude: a.lng } } } }], destinations: [{ waypoint: { location: { latLng: { latitude: b.lat, longitude: b.lng } } } }], travelMode: 'WALK' },
    });
    res.routes = { ok: true };
  } catch (e) { res.routes = { ok: false, msg: explainError(e) }; }
  return res;
}
