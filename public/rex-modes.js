'use strict';

// Browser-side live-flight source for the deployed JARVIS bundle. The hosted
// flight endpoint can fail from Cloudflare egress (OpenSky 522, adsb.lol 403),
// so this layer queries public feeds directly and returns the same shape.
(() => {
  const root = document.documentElement;
  if (root.dataset.rexModes === '1') return;
  root.dataset.rexModes = '1';

  const COUNTRIES = {
    GB: ['United Kingdom', 49.8, -8.6, 60.9, 1.8],
    IE: ['Ireland', 51.4, -10.5, 55.4, -5.9],
    FR: ['France', 41.3, -5.2, 51.1, 9.6],
    DE: ['Germany', 47.2, 5.8, 55.1, 15.1],
    ES: ['Spain', 35.9, -9.4, 43.8, 4.4],
    PT: ['Portugal', 36.9, -9.6, 42.2, -6.2],
    IT: ['Italy', 36.6, 6.6, 47.1, 18.5],
    NL: ['Netherlands', 50.7, 3.3, 53.6, 7.2],
    BE: ['Belgium', 49.5, 2.5, 51.5, 6.4],
    CH: ['Switzerland', 45.8, 5.9, 47.8, 10.5],
    AT: ['Austria', 46.3, 9.5, 49.1, 17.2],
    PL: ['Poland', 49.0, 14.1, 54.9, 24.2],
    CZ: ['Czechia', 48.5, 12.1, 51.1, 18.9],
    GR: ['Greece', 34.8, 19.3, 41.8, 29.7],
    TR: ['Turkey', 35.8, 25.6, 42.1, 44.8],
    SE: ['Sweden', 55.3, 11.0, 69.1, 24.2],
    NO: ['Norway', 57.9, 4.5, 71.2, 31.1],
    DK: ['Denmark', 54.5, 8.0, 57.8, 15.2],
    FI: ['Finland', 59.7, 19.5, 70.1, 31.6],
    IS: ['Iceland', 63.3, -24.6, 66.6, -13.5],
    RU: ['Russia', 41.2, 19.6, 81.9, 180],
    UA: ['Ukraine', 44.3, 22.1, 52.4, 40.2],
    RO: ['Romania', 43.6, 20.2, 48.3, 29.7],
    HU: ['Hungary', 45.7, 16.1, 48.6, 22.9],
    BG: ['Bulgaria', 41.2, 22.3, 44.3, 28.7],
    HR: ['Croatia', 42.4, 13.5, 46.6, 19.5],
    RS: ['Serbia', 42.2, 18.8, 46.2, 23.0],
    CA: ['Canada', 41.7, -141.0, 83.1, -52.6],
    US: ['United States', 24.4, -125.0, 49.4, -66.9],
    MX: ['Mexico', 14.5, -118.4, 32.7, -86.7],
    BR: ['Brazil', -33.8, -73.9, 5.3, -34.8],
    AR: ['Argentina', -55.1, -73.6, -21.8, -53.6],
    CL: ['Chile', -56.0, -75.7, -17.5, -66.4],
    CO: ['Colombia', -4.2, -79.0, 12.5, -66.9],
    IN: ['India', 6.7, 68.1, 35.5, 97.4],
    PK: ['Pakistan', 23.7, 60.9, 37.1, 77.8],
    CN: ['China', 18.2, 73.5, 53.6, 134.8],
    JP: ['Japan', 24.0, 122.9, 45.5, 153.0],
    KR: ['South Korea', 33.1, 124.6, 38.6, 131.9],
    SG: ['Singapore', 1.1, 103.6, 1.5, 104.1],
    MY: ['Malaysia', 0.8, 99.6, 7.4, 119.3],
    TH: ['Thailand', 5.6, 97.3, 20.5, 105.6],
    VN: ['Vietnam', 8.2, 102.1, 23.4, 109.5],
    PH: ['Philippines', 4.6, 116.9, 21.1, 126.6],
    ID: ['Indonesia', -11.0, 95.0, 6.1, 141.0],
    AU: ['Australia', -43.7, 113.2, -10.7, 153.6],
    NZ: ['New Zealand', -47.3, 166.4, -34.4, 178.6],
    ZA: ['South Africa', -34.8, 16.5, -22.1, 32.9],
    EG: ['Egypt', 22.0, 24.7, 31.7, 36.9],
    MA: ['Morocco', 27.7, -13.2, 35.9, -1.0],
    SA: ['Saudi Arabia', 16.3, 34.5, 32.2, 55.7],
    AE: ['United Arab Emirates', 22.6, 51.6, 26.1, 56.4],
    IL: ['Israel', 29.5, 34.2, 33.3, 35.9],
    IR: ['Iran', 25.1, 44.0, 39.8, 63.3],
    KZ: ['Kazakhstan', 40.6, 46.5, 55.4, 87.3],
  };

  const TIMEZONE_CENTERS = {
    'Europe/London': [51.5074, -0.1278, 'GB'],
    'Europe/Dublin': [53.3498, -6.2603, 'IE'],
    'Europe/Paris': [48.8566, 2.3522, 'FR'],
    'Europe/Berlin': [52.52, 13.405, 'DE'],
    'Europe/Madrid': [40.4168, -3.7038, 'ES'],
    'Europe/Lisbon': [38.7223, -9.1393, 'PT'],
    'Europe/Rome': [41.9028, 12.4964, 'IT'],
    'Europe/Amsterdam': [52.3676, 4.9041, 'NL'],
    'Europe/Brussels': [50.8503, 4.3517, 'BE'],
    'Europe/Zurich': [47.3769, 8.5417, 'CH'],
    'Europe/Vienna': [48.2082, 16.3738, 'AT'],
    'Europe/Warsaw': [52.2297, 21.0122, 'PL'],
    'America/New_York': [40.7128, -74.006, 'US'],
    'America/Chicago': [41.8781, -87.6298, 'US'],
    'America/Denver': [39.7392, -104.9903, 'US'],
    'America/Los_Angeles': [34.0522, -118.2437, 'US'],
    'America/Toronto': [43.6532, -79.3832, 'CA'],
    'America/Vancouver': [49.2827, -123.1207, 'CA'],
    'America/Sao_Paulo': [-23.5505, -46.6333, 'BR'],
    'America/Mexico_City': [19.4326, -99.1332, 'MX'],
    'Asia/Tokyo': [35.6762, 139.6503, 'JP'],
    'Asia/Singapore': [1.3521, 103.8198, 'SG'],
    'Asia/Dubai': [25.2048, 55.2708, 'AE'],
    'Asia/Kolkata': [19.076, 72.8777, 'IN'],
    'Asia/Ho_Chi_Minh': [10.8231, 106.6297, 'VN'],
    'Asia/Bangkok': [13.7563, 100.5018, 'TH'],
    'Asia/Jakarta': [-6.2088, 106.8456, 'ID'],
    'Australia/Sydney': [-33.8688, 151.2093, 'AU'],
    'Australia/Melbourne': [-37.8136, 144.9631, 'AU'],
    'Australia/Brisbane': [-27.4698, 153.0251, 'AU'],
    'Australia/Perth': [-31.9505, 115.8605, 'AU'],
    'Pacific/Auckland': [-36.8509, 174.7645, 'NZ'],
    'Africa/Johannesburg': [-26.2041, 28.0473, 'ZA'],
    'Africa/Cairo': [30.0444, 31.2357, 'EG'],
  };

  const number = (value) => {
    if (value == null || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  function countryFromLanguage() {
    const tags = []
      .concat(Array.isArray(navigator.languages) ? navigator.languages : [])
      .concat(navigator.language || []);
    for (const tag of tags) {
      const match = /[-_]([A-Za-z]{2})(?:-|$)/.exec(String(tag || ''));
      if (!match) continue;
      const code = match[1].toUpperCase();
      if (code !== 'UN' && code !== 'ZZ' && COUNTRIES[code]) return code;
    }
    return '';
  }

  function countryLabel(code) {
    if (code && COUNTRIES[code]) return COUNTRIES[code][0];
    return 'Local airspace';
  }

  function pointArea(lat, lon, code) {
    const latitude = Math.max(-80, Math.min(80, lat));
    const spanLat = 2.15;
    const spanLon = Math.min(7.5, Math.max(1.4, spanLat / Math.max(0.28, Math.cos((latitude * Math.PI) / 180))));
    return {
      bbox: [latitude - spanLat, lon - spanLon, latitude + spanLat, lon + spanLon],
      center: { lat: latitude, lon, radiusNm: 200 },
      country: { code: code || '--', name: countryLabel(code) },
    };
  }

  function countryArea(code) {
    const row = COUNTRIES[code];
    if (!row) return pointArea(51.5074, -0.1278, 'GB');
    const [name, s, w, n, e] = row;
    const lat = (s + n) / 2;
    const lon = (w + e) / 2;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(n - lat);
    const dLon = toRad(e - lon);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat)) * Math.cos(toRad(n)) * Math.sin(dLon / 2) ** 2;
    const km = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return {
      bbox: [s, w, n, e],
      center: { lat, lon, radiusNm: Math.min(250, Math.max(25, Math.ceil(km / 1.852))) },
      country: { code, name },
    };
  }

  function resolveArea(country, lat, lon) {
    const languageCode = country && COUNTRIES[String(country).toUpperCase()]
      ? String(country).toUpperCase()
      : countryFromLanguage();
    if (lat != null && lon != null) {
      const timezone = TIMEZONE_CENTERS[Intl.DateTimeFormat().resolvedOptions().timeZone];
      return pointArea(lat, lon, languageCode || (timezone && timezone[2]) || 'GB');
    }
    const timezone = TIMEZONE_CENTERS[Intl.DateTimeFormat().resolvedOptions().timeZone];
    if (timezone) return pointArea(timezone[0], timezone[1], timezone[2] || languageCode || 'GB');
    return languageCode ? countryArea(languageCode) : pointArea(51.5074, -0.1278, 'GB');
  }

  function mapAircraft(aircraft, area, source) {
    const [s, w, n, e] = area.bbox;
    const flights = [];
    for (const item of Array.isArray(aircraft) ? aircraft : []) {
      if (!item) continue;
      const lat = number(item.lat);
      const lon = number(item.lon);
      if (lat == null || lon == null || lat < s || lat > n || lon < w || lon > e) continue;
      const onGround = item.alt_baro === 'ground' || item.ground === true;
      const altFt = typeof item.alt_geom === 'number'
        ? item.alt_geom
        : typeof item.alt_baro === 'number'
          ? item.alt_baro
          : null;
      const speedKt = number(item.gs);
      const callsign = String(item.flight || item.r || item.hex || '').trim();
      flights.push({
        icao24: String(item.hex || ''),
        callsign: callsign || '(no callsign)',
        origin: String(item.ownOp || item.desc || item.t || ''),
        lat,
        lon,
        altitudeM: altFt != null ? Math.round(altFt * 0.3048) : null,
        onGround,
        speedKmh: speedKt != null ? Math.round(speedKt * 1.852) : null,
        heading: number(item.track) != null ? Math.round(number(item.track)) : null,
        squawk: item.squawk || null,
      });
    }
    flights.sort((a, b) => (b.altitudeM || 0) - (a.altitudeM || 0));
    return {
      ok: true,
      country: area.country,
      bbox: area.bbox,
      source,
      at: Date.now(),
      count: flights.length,
      airborne: flights.filter((flight) => !flight.onGround).length,
      flights: flights.slice(0, 400),
    };
  }

  const flightCache = new Map();

  async function providerFeed(area) {
    const { lat, lon, radiusNm } = area.center;
    const point = `${lat.toFixed(3)}/${lon.toFixed(3)}/${radiusNm}`;
    const avioPoint = `${lat.toFixed(3)}/${lon.toFixed(3)}/${Math.min(100, Math.max(25, radiusNm))}`;
    const attempts = [
      {
        name: 'avioadsb',
        url: `https://avioadsb.org/v1/point/${avioPoint}`,
      },
      {
        name: 'adsb.lol',
        url: `https://proxy.cors.dev/?url=${encodeURIComponent(`https://api.adsb.lol/v2/point/${point}`)}`,
      },
      {
        name: 'adsb.fi',
        url: `https://proxy.cors.dev/?url=${encodeURIComponent(`https://opendata.adsb.fi/api/v3/lat/${lat.toFixed(3)}/lon/${lon.toFixed(3)}/dist/${Math.min(100, Math.max(25, radiusNm))}`)}`,
      },
    ];
    let lastError = 'No live provider answered.';
    for (const provider of attempts) {
      try {
        const res = await fetch(provider.url, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(16000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!Array.isArray(data && data.ac)) throw new Error('invalid feed');
        return mapAircraft(data.ac, area, provider.name);
      } catch (error) {
        lastError = String((error && error.message) || error);
      }
    }
    throw new Error(lastError);
  }

  function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }

  function parseFlightRequest(input, init) {
    let url;
    try {
      url = new URL(typeof input === 'string' ? input : input.url, location.href);
    } catch {
      return null;
    }
    if (!/\/api\/flights\/?$/.test(url.pathname)) return null;
    const method = String((init && init.method) || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
    let body = {};
    if (method === 'POST' && init && typeof init.body === 'string') {
      try { body = JSON.parse(init.body) || {}; } catch { /* ignore malformed body */ }
    }
    return {
      country: body.country || url.searchParams.get('country') || '',
      lat: body.lat != null ? number(body.lat) : number(url.searchParams.get('lat')),
      lon: body.lon != null ? number(body.lon) : number(url.searchParams.get('lon')),
    };
  }

  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const request = parseFlightRequest(input, init);
    if (!request) return nativeFetch(input, init);
    const area = resolveArea(request.country, request.lat, request.lon);
    const key = `${area.center.lat.toFixed(3)}/${area.center.lon.toFixed(3)}/${area.center.radiusNm}`;
    const cached = flightCache.get(key);
    if (cached && Date.now() - cached.at < 20000) {
      return jsonResponse({ ...cached.data, cached: true });
    }
    try {
      const live = await providerFeed(area);
      flightCache.set(key, { at: Date.now(), data: live });
      return jsonResponse(live);
    } catch (error) {
      if (cached) return jsonResponse({ ...cached.data, cached: true });
      return jsonResponse({
        ok: false,
        country: area.country,
        bbox: area.bbox,
        error: `Live aircraft feed unavailable (${String((error && error.message) || error)}). Try again in a minute.`,
      });
    }
  };

})();
