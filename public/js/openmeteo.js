import { CONFIG } from './config.js';

/**
 * Client Open-Meteo & RainViewer a costo zero per triangolazione multi-modello
 * fino a 14 giorni, griglia marina estesa Sardegna/Europa e protezione rate-limit.
 */

const memoryCache = new Map();

function getCooldownUntil() {
  try {
    const raw = localStorage.getItem(`${CONFIG.cache.storagePrefix}cooldown_until`);
    return raw ? Number(raw) : 0;
  } catch {
    return 0;
  }
}

function setRateLimitCooldown() {
  const until = Date.now() + CONFIG.cache.rateLimitCooldownMinutes * 60 * 1000;
  try {
    localStorage.setItem(`${CONFIG.cache.storagePrefix}cooldown_until`, String(until));
  } catch {
    // Ignora errori quota
  }
  return until;
}

function readCache(key, ignoreExpiry = false) {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && (ignoreExpiry || mem.expiresAt > now)) {
    return mem.value;
  }
  try {
    const raw = localStorage.getItem(`${CONFIG.cache.storagePrefix}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (ignoreExpiry || parsed.expiresAt > now) {
      memoryCache.set(key, parsed);
      return parsed.value;
    }
  } catch {
    return null;
  }
  return null;
}

function writeCache(key, value, ttlMinutes = CONFIG.cache.ttlMinutes) {
  const record = {
    expiresAt: Date.now() + ttlMinutes * 60 * 1000,
    savedAt: Date.now(),
    value
  };
  memoryCache.set(key, record);
  try {
    localStorage.setItem(`${CONFIG.cache.storagePrefix}${key}`, JSON.stringify(record));
  } catch {
    // Mantiene almeno in RAM
  }
}

async function fetchJsonSafe(url, cacheKey, ttlMinutes = CONFIG.cache.ttlMinutes) {
  const cached = readCache(cacheKey, false);
  if (cached) {
    return { data: cached, source: 'cache' };
  }

  if (Date.now() < getCooldownUntil()) {
    const stale = readCache(cacheKey, true);
    return { data: stale, source: stale ? 'stale_cache_cooldown' : 'cooldown_empty' };
  }

  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (res.status === 429) {
      setRateLimitCooldown();
      const stale = readCache(cacheKey, true);
      return { data: stale, source: stale ? 'rate_limited_fallback' : 'rate_limited' };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = await res.json();
    writeCache(cacheKey, json, ttlMinutes);
    return { data: json, source: 'live' };
  } catch (err) {
    const stale = readCache(cacheKey, true);
    return { data: stale, source: stale ? 'offline_cache' : 'error', error: err.message };
  }
}

export function buildGridPoints(scope = 'sardegna') {
  const points = [];
  if (scope === 'europa') {
    // Griglia 3° sull'intero dominio europeo: abbastanza densa da evitare le
    // macchie isolate della vecchia griglia 5° x 6°.
    for (let lat = 33; lat <= 72; lat += 3) {
      for (let lon = -12; lon <= 45; lon += 3) {
        points.push({ lat: Number(lat.toFixed(2)), lon: Number(lon.toFixed(2)) });
      }
    }
    return points;
  }

  // Indici interi evitano che gli arrotondamenti floating point facciano
  // divergere questa griglia da quella generata dallo script Python.
  for (let iLat = 0; iLat <= 8; iLat++) {
    const lat = 38.6 + iLat * 0.35;
    for (let iLon = 0; iLon <= 6; iLon++) {
      const lon = 8.0 + iLon * 0.35;
      points.push({ lat: Number(lat.toFixed(2)), lon: Number(lon.toFixed(2)) });
    }
  }
  return points;
}

export async function fetchGridField(scope = 'sardegna') {
  const pts = buildGridPoints(scope);
  try {
    const ciRes = await fetch(`./data/multimodel_14d_${scope}.json`);
    if (ciRes.ok) {
      const ciData = await ciRes.json();
      const ageHours = ciData?.generated_at ? (Date.now() - Date.parse(ciData.generated_at)) / 3600000 : 999;
      if (Array.isArray(ciData?.grid) && ciData.grid.length === pts.length && ageHours < (scope === 'europa' ? 16 : 10)) {
        return { grid: ciData.grid, source: 'ci_multimodel_snapshot' };
      }
    }
  } catch {
    // Prosegue verso chiamata live
  }

  const queryForPoints = (chunk) => new URLSearchParams({
    latitude: chunk.map((p) => p.lat).join(','),
    longitude: chunk.map((p) => p.lon).join(','),
    hourly: [
      'temperature_2m',
      'dew_point_2m',
      'pressure_msl',
      'precipitation',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m',
      'wind_speed_500hPa',
      'wind_direction_500hPa',
      'cape',
      'lifted_index',
      'cloud_cover'
    ].join(','),
    models: 'ecmwf_ifs025,icon_seamless,gfs_seamless',
    wind_speed_unit: 'kmh',
    timezone: 'Europe/Rome',
    past_days: String(CONFIG.timeline.pastDays),
    forecast_days: String(CONFIG.timeline.forecastDays)
  });

  // Mantiene le URL corte e non sovraccarica l'API con un'unica risposta
  // enorme. Le richieste sono indipendenti e le chiavi cache sono versionate.
  const chunks = scope === 'europa'
    ? Array.from({ length: Math.ceil(pts.length / 40) }, (_, i) => pts.slice(i * 40, (i + 1) * 40))
    : [pts];
  const results = await Promise.all(chunks.map(async (chunk, i) => {
    const url = `${CONFIG.apis.openMeteoForecast}?${queryForPoints(chunk).toString()}`;
    return { chunk, result: await fetchJsonSafe(url, `grid14_mm_${scope}_v2_${i}`, 45) };
  }));

  if (results.some(({ result }) => !result.data)) {
    const source = results.some(({ result }) => result.source.includes('rate_limited')) ? 'rate_limited_fallback' : 'error';
    return { grid: null, source };
  }

  const list = results.flatMap(({ result }) => Array.isArray(result.data) ? result.data : [result.data]);
  if (list.length !== pts.length || list.some((item) => !item?.hourly?.time?.length)) {
    return { grid: null, source: 'incomplete_response' };
  }
  const source = results.every(({ result }) => result.source === 'cache') ? 'cache'
    : results.every(({ result }) => result.source === 'live') ? 'live' : 'live_mixed';
  return {
    grid: list.map((item, idx) => ({
      lat: item.latitude ?? pts[idx]?.lat,
      lon: item.longitude ?? pts[idx]?.lon,
      hourly: item.hourly
    })),
    source
  };
}

/**
 * Griglia marina dettagliata (altezza onda, direzione, periodo, onda viva e swell)
 * per Sardegna o bacino Mediterraneo/Atlantico.
 */
export async function fetchMarineGrid(scope = 'sardegna') {
  const pts = scope === 'europa'
    ? [
        // Campioni esclusivamente marini: Nord Atlantico, Mare del Nord,
        // Baltico, Mediterraneo e Mar Nero. La griglia meteo a terra non viene
        // riutilizzata per le onde.
        { lat: 37, lon: -10 }, { lat: 41, lon: -10 }, { lat: 45, lon: -9 }, { lat: 49, lon: -7 },
        { lat: 53, lon: -5 }, { lat: 57, lon: -4 }, { lat: 61, lon: -2 },
        { lat: 55, lon: 2 }, { lat: 58, lon: 4 }, { lat: 61, lon: 7 }, { lat: 63, lon: 11 },
        { lat: 55, lon: 12 }, { lat: 58, lon: 16 }, { lat: 60, lon: 21 }, { lat: 57, lon: 25 },
        { lat: 36, lon: -6 }, { lat: 38, lon: -2 }, { lat: 40, lon: 2 }, { lat: 42, lon: 5 },
        { lat: 39, lon: 7 }, { lat: 36, lon: 8 }, { lat: 39, lon: 11 }, { lat: 42, lon: 12 },
        { lat: 36, lon: 14 }, { lat: 39, lon: 16 }, { lat: 42, lon: 18 }, { lat: 35, lon: 20 },
        { lat: 38, lon: 22 }, { lat: 41, lon: 24 }, { lat: 36, lon: 26 }, { lat: 39, lon: 28 },
        { lat: 42, lon: 31 }, { lat: 45, lon: 34 }
      ]
    : [
        { lat: 40.96, lon: 8.15 }, { lat: 41.27, lon: 9.20 }, { lat: 41.10, lon: 9.55 },
        { lat: 40.92, lon: 9.65 }, { lat: 40.50, lon: 9.85 }, { lat: 40.15, lon: 9.75 },
        { lat: 39.75, lon: 9.72 }, { lat: 39.20, lon: 9.65 }, { lat: 39.12, lon: 9.15 },
        { lat: 38.85, lon: 8.80 }, { lat: 39.00, lon: 8.35 }, { lat: 39.45, lon: 8.30 },
        { lat: 39.95, lon: 8.32 }, { lat: 40.58, lon: 8.12 }
      ];

  const params = new URLSearchParams({
    latitude: pts.map((p) => p.lat).join(','),
    longitude: pts.map((p) => p.lon).join(','),
    hourly: 'wave_height,wave_direction,wave_period,wind_wave_height,swell_wave_height',
    timezone: 'Europe/Rome',
    past_days: String(CONFIG.timeline.pastDays),
    forecast_days: String(CONFIG.timeline.forecastDays)
  });

  const url = `${CONFIG.apis.openMeteoMarine}?${params.toString()}`;
  const result = await fetchJsonSafe(url, `marine14_${scope}`, 45);
  if (!result.data) {
    return { marine: null, source: result.source };
  }
  const list = Array.isArray(result.data) ? result.data : [result.data];
  return {
    marine: list.map((item, idx) => ({
      lat: item.latitude ?? pts[idx]?.lat,
      lon: item.longitude ?? pts[idx]?.lon,
      hourly: item.hourly
    })),
    source: result.source
  };
}

export async function fetchPointMultiModel(lat, lon) {
  const key = `mm14_pt_${lat.toFixed(2)}_${lon.toFixed(2)}`;
  const models = [
    { id: 'ecmwf_ifs025', label: 'ECMWF IFS' },
    { id: 'icon_seamless', label: 'ICON DWD' },
    { id: 'gfs_seamless', label: 'GFS NOAA' }
  ];

  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    hourly: [
      'temperature_2m',
      'precipitation',
      'wind_speed_10m',
      'wind_direction_10m',
      'wind_gusts_10m',
      'wind_speed_500hPa',
      'wind_direction_500hPa',
      'pressure_msl',
      'cape',
      'lifted_index'
    ].join(','),
    models: models.map((m) => m.id).join(','),
    wind_speed_unit: 'kmh',
    timezone: 'Europe/Rome',
    past_days: String(CONFIG.timeline.pastDays),
    forecast_days: String(CONFIG.timeline.forecastDays)
  });

  const url = `${CONFIG.apis.openMeteoForecast}?${params.toString()}`;
  const result = await fetchJsonSafe(url, key, 30);
  return {
    data: result.data,
    models,
    source: result.source
  };
}

export async function fetchRainViewerLatest() {
  const result = await fetchJsonSafe(CONFIG.apis.rainViewerMaps, 'rainviewer_maps', 10);
  const json = result.data;
  if (!json || !json.radar || !Array.isArray(json.radar.past) || json.radar.past.length === 0) {
    return null;
  }
  const latest = json.radar.past[json.radar.past.length - 1];
  return {
    host: json.host || 'https://tilecache.rainviewer.com',
    path: latest.path,
    time: latest.time,
    tileUrl: `${json.host || 'https://tilecache.rainviewer.com'}${latest.path}/256/{z}/{x}/{y}/2/1_1.png`
  };
}

export async function fetchLocalFallbackSnapshot() {
  const res = await fetch('./data/snapshot_sardegna.json');
  if (!res.ok) return null;
  return res.json();
}
