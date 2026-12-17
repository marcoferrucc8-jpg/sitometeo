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
    for (let lat = 35; lat <= 55; lat += 5) {
      for (let lon = -8; lon <= 22; lon += 6) {
        points.push({ lat: Number(lat.toFixed(2)), lon: Number(lon.toFixed(2)) });
      }
    }
    return points;
  }

  // Griglia più fitta per ridurre l'area di interpolazione tra punti lontani.
  for (let lat = 38.6; lat <= 41.4; lat += 0.35) {
    for (let lon = 8.0; lon <= 10.1; lon += 0.35) {
      points.push({ lat: Number(lat.toFixed(2)), lon: Number(lon.toFixed(2)) });
    }
  }
  return points;
}

export async function fetchGridField(scope = 'sardegna') {
  try {
    const ciRes = await fetch(`./data/multimodel_14d_${scope}.json`);
    if (ciRes.ok) {
      const ciData = await ciRes.json();
      const ageHours = ciData?.generated_at ? (Date.now() - Date.parse(ciData.generated_at)) / 3600000 : 999;
      if (Array.isArray(ciData?.grid) && ciData.grid.length > 0 && ageHours < 10) {
        return { grid: ciData.grid, source: 'ci_multimodel_snapshot' };
      }
    }
  } catch {
    // Prosegue verso chiamata live
  }

  const pts = buildGridPoints(scope);
  const params = new URLSearchParams({
    latitude: pts.map((p) => p.lat).join(','),
    longitude: pts.map((p) => p.lon).join(','),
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

  const url = `${CONFIG.apis.openMeteoForecast}?${params.toString()}`;
  const result = await fetchJsonSafe(url, `grid14_mm_${scope}`, 45);

  if (!result.data) {
    return { grid: null, source: result.source };
  }

  const list = Array.isArray(result.data) ? result.data : [result.data];
  return {
    grid: list.map((item, idx) => ({
      lat: item.latitude ?? pts[idx]?.lat,
      lon: item.longitude ?? pts[idx]?.lon,
      hourly: item.hourly
    })),
    source: result.source
  };
}

/**
 * Griglia marina dettagliata (altezza onda, direzione, periodo, onda viva e swell)
 * per Sardegna o bacino Mediterraneo/Atlantico.
 */
export async function fetchMarineGrid(scope = 'sardegna') {
  const pts = scope === 'europa'
    ? [
        { lat: 36.5, lon: -6.5 }, { lat: 38.0, lon: 1.5 }, { lat: 41.0, lon: 4.5 },
        { lat: 40.5, lon: 8.1 }, { lat: 39.2, lon: 9.7 }, { lat: 38.2, lon: 12.8 },
        { lat: 36.5, lon: 15.5 }, { lat: 39.5, lon: 19.0 }, { lat: 43.0, lon: 15.0 },
        { lat: 46.5, lon: -4.5 }, { lat: 51.0, lon: -7.0 }, { lat: 35.5, lon: 22.0 }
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
