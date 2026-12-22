/**
 * Motore Meteorologico Deterministico & Triangolazione Multi-Modello 14 Giorni (0 €).
 * Ottimizzato con pre-estrazione della griglia per mantenere 60 FPS durante
 * il trascinamento della mappa.
 */

import { parseRomeTime } from './time-utils.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

// Direzioni sia in italiano (O = Ovest) sia in inglese (W): i dati delle
// micro-zone usano le sigle inglesi, il motore stampa quelle italiane.
const COMPASS_DEG = {
  N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
  S: 180, SSW: 202.5, SSO: 202.5, SW: 225, SO: 225, WSW: 247.5, OSO: 247.5,
  W: 270, O: 270, WNW: 292.5, ONO: 292.5, NW: 315, NO: 315, NNW: 337.5, NNO: 337.5
};

/** Vero se il vento (gradi, direzione di provenienza) cade nel settore della sigla. */
export function windMatchesLabel(windDirDeg, label, toleranceDeg = 30) {
  const target = COMPASS_DEG[String(label ?? '').trim().toUpperCase()];
  if (target === undefined || windDirDeg === null || windDirDeg === undefined) return false;
  return angleDiffDeg(windDirDeg, target) <= toleranceDeg;
}

function inSector(deg, from, to) {
  return deg !== null && deg !== undefined && deg >= from && deg <= to;
}

/** Umidita' relativa (%) da temperatura e punto di rugiada (formula di Magnus). */
function relativeHumidity(tempC, dewC) {
  if (tempC === null || dewC === null || tempC === undefined || dewC === undefined) return null;
  const a = 17.625;
  const b = 243.04;
  const rh = 100 * Math.exp((a * dewC) / (b + dewC) - (a * tempC) / (b + tempC));
  return Math.max(0, Math.min(100, rh));
}

const MODEL_META = [
  { id: 'ecmwf_ifs025', short: 'ecmwf', name: 'ECMWF IFS', weight: 1 },
  { id: 'icon_seamless', short: 'icon', name: 'ICON DWD', weight: 1 },
  { id: 'gfs_seamless', short: 'gfs', name: 'GFS NOAA', weight: 1 }
];

export function windDirToUV(speedKmh, dirFromDeg) {
  const rad = (dirFromDeg + 180) * DEG_TO_RAD;
  return {
    u: speedKmh * Math.sin(rad),
    v: speedKmh * Math.cos(rad)
  };
}

export function uvToSpeedDir(u, v) {
  const speed = Math.hypot(u, v);
  if (speed < 0.01) return { speed: 0, dir: 0 };
  const toDeg = (Math.atan2(u, v) * RAD_TO_DEG + 360) % 360;
  return { speed, dir: Math.round((toDeg + 180) % 360) };
}

export function degToCompass(deg) {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

export function angleDiffDeg(a, b) {
  return Math.abs(((a - b + 540) % 360) - 180);
}

/**
 * Scala Douglas dello stato del mare (0-9) in base all'altezza significativa dell'onda (m)
 */
export function getDouglasSeaScale(waveHeightM) {
  const h = Number(waveHeightM || 0);
  if (h < 0.05) return { degree: 0, label: 'Calmo (grado 0)' };
  if (h < 0.1) return { degree: 1, label: 'Quasi calmo (grado 1)' };
  if (h < 0.5) return { degree: 2, label: 'Poco mosso (grado 2)' };
  if (h < 1.25) return { degree: 3, label: 'Mosso (grado 3)' };
  if (h < 2.5) return { degree: 4, label: 'Molto mosso (grado 4)' };
  if (h < 4.0) return { degree: 5, label: 'Agitato (grado 5)' };
  if (h < 6.0) return { degree: 6, label: 'Molto agitato (grado 6)' };
  if (h < 9.0) return { degree: 7, label: 'Grosso (grado 7)' };
  if (h < 14.0) return { degree: 8, label: 'Molto grosso (grado 8)' };
  return { degree: 9, label: 'Tempestoso (grado 9)' };
}

function hasModelColumns(h) {
  return Object.keys(h).some((name) => MODEL_META.some((m) => name.endsWith(`_${m.id}`)));
}

function readHourlyVar(h, baseKey, idx, modelId) {
  if (modelId) {
    const k = `${baseKey}_${modelId}`;
    if (h[k] && h[k][idx] !== null && h[k][idx] !== undefined) return h[k][idx];
    if (hasModelColumns(h)) return null;
  }
  if (h[baseKey] && h[baseKey][idx] !== null && h[baseKey][idx] !== undefined) return h[baseKey][idx];
  return null;
}

function aggregateTriangulatedValue(valuesWithWeights, mode, aggType = 'avg') {
  const valid = valuesWithWeights.filter((x) => x.val !== null && x.val !== undefined && !Number.isNaN(x.val));
  if (valid.length === 0) return null;

  if (mode === 'worst_case') {
    if (aggType === 'min') return Math.min(...valid.map((x) => x.val));
    return Math.max(...valid.map((x) => x.val));
  }

  let sumW = 0;
  let sumV = 0;
  for (const item of valid) {
    sumW += item.w;
    sumV += item.val * item.w;
  }
  return sumW > 0 ? sumV / sumW : valid[0].val;
}

export function extractCellAtTime(cell, timeIndex, triangulationMode = 'consensus') {
  if (!cell.hourly) {
    const u = (cell.u ?? 0) * 3.6;
    const v = (cell.v ?? 0) * 3.6;
    const { speed, dir } = uvToSpeedDir(u, v);
    return {
      lat: cell.lat,
      lon: cell.lon,
      u, v,
      windSpeedKmh: speed,
      windDirDeg: dir,
      windGustKmh: speed * 1.3,
      tempC: cell.temp ?? 15,
      mslpHpa: cell.mslp ?? 1015,
      precipMm: cell.precip ?? 0,
      cloudPct: (cell.precip ?? 0) > 0.2 ? 75 : 20,
      cape: 0,
      liftedIndex: 2,
      shearMs: 4,
      convectiveLevel: 0,
      rhPct: null
    };
  }

  const h = cell.hourly;
  const maxIdx = Math.max(0, (h.time?.length || 1) - 1);
  const idx = Math.min(Math.max(0, timeIndex), maxIdx);

  const selectedSingle = MODEL_META.find((m) => m.short === triangulationMode);
  const modelsToUse = selectedSingle ? [selectedSingle] : MODEL_META;

  const collect = (key, aggType = 'avg') => {
    const items = modelsToUse.map((m) => ({
      w: m.weight,
      val: readHourlyVar(h, key, idx, m.id)
    }));
    const v = aggregateTriangulatedValue(items, triangulationMode, aggType);
    if (v !== null) return v;
    return hasModelColumns(h) ? null : readHourlyVar(h, key, idx, null);
  };

  let uSum = 0;
  let vSum = 0;
  let wSum = 0;
  let u500Sum = 0;
  let v500Sum = 0;
  let w500Sum = 0;

  for (const m of modelsToUse) {
    const spd = readHourlyVar(h, 'wind_speed_10m', idx, m.id);
    const dir = readHourlyVar(h, 'wind_direction_10m', idx, m.id);
    if (spd !== null && dir !== null) {
      const uv = windDirToUV(spd, dir);
      if (triangulationMode === 'worst_case') {
        if (spd >= Math.hypot(uSum, vSum)) {
          uSum = uv.u;
          vSum = uv.v;
          wSum = 1;
        }
      } else {
        uSum += uv.u * m.weight;
        vSum += uv.v * m.weight;
        wSum += m.weight;
      }
    }

    const spd5 = readHourlyVar(h, 'wind_speed_500hPa', idx, m.id);
    const dir5 = readHourlyVar(h, 'wind_direction_500hPa', idx, m.id);
    if (spd5 !== null && dir5 !== null) {
      const uv5 = windDirToUV(spd5, dir5);
      u500Sum += uv5.u * m.weight;
      v500Sum += uv5.v * m.weight;
      w500Sum += m.weight;
    }
  }

  const u = wSum > 0 ? uSum / wSum : 0;
  const v = wSum > 0 ? vSum / wSum : 0;
  const u500 = w500Sum > 0 ? u500Sum / w500Sum : u;
  const v500 = w500Sum > 0 ? v500Sum / w500Sum : v;

  const { speed: windSpeedKmh, dir: windDirDeg } = uvToSpeedDir(u, v);
  const shearMs = Math.hypot(u500 - u, v500 - v) / 3.6;

  const tempC = collect('temperature_2m') ?? 15;
  const mslpHpa = collect('pressure_msl', 'min') ?? 1015;
  const precipMm = collect('precipitation', 'max') ?? 0;
  const windGustKmh = Math.max(windSpeedKmh, collect('wind_gusts_10m', 'max') ?? windSpeedKmh);
  const cloudPct = collect('cloud_cover') ?? 20;
  const cape = collect('cape', 'max') ?? 0;
  const liftedIndex = collect('lifted_index', 'min') ?? 3;
  const dewPointC = collect('dew_point_2m');
  const rhPct = relativeHumidity(collect('temperature_2m'), dewPointC);

  let convectiveLevel = 0;
  if (cape >= 150 || liftedIndex <= -0.5) {
    const capeFactor = Math.min(1.6, cape / 1400);
    const shearFactor = Math.min(1.2, Math.max(0, (shearMs - 8) / 14));
    const liFactor = liftedIndex < 0 ? Math.min(0.8, Math.abs(liftedIndex) / 7) : 0;
    const triggerBonus = precipMm > 0.2 ? 0.35 : 0;
    convectiveLevel = Math.min(3.2, capeFactor + shearFactor * 0.75 + liFactor + triggerBonus);
    if (cape < 400 && convectiveLevel > 1.1) convectiveLevel = 1.1;
  }

  return {
    lat: cell.lat,
    lon: cell.lon,
    u, v,
    windSpeedKmh,
    windDirDeg,
    windGustKmh,
    tempC,
    mslpHpa,
    precipMm,
    cloudPct,
    cape,
    liftedIndex,
    shearMs,
    convectiveLevel,
    rhPct
  };
}

/**
 * Pre-estrae tutti i punti della griglia per una specifica ora e modalità di triangolazione.
 * Riduce di ~20x il costo CPU di heatmap e particelle vento.
 */
export function preExtractGrid(grid, timeIndex = 0, triangulationMode = 'consensus') {
  if (!grid || grid.length === 0) return [];
  return grid.map((cell) => extractCellAtTime(cell, timeIndex, triangulationMode));
}

function nearestPoints(points, lat, lon, limit = 4) {
  const cosLat = Math.cos(lat * DEG_TO_RAD);
  const nearest = [];
  for (const point of points) {
    const dLat = point.lat - lat;
    const dLon = (point.lon - lon) * cosLat;
    const candidate = { point, d2: dLat * dLat + dLon * dLon };
    let index = nearest.length;
    while (index > 0 && nearest[index - 1].d2 > candidate.d2) index--;
    if (index >= limit) continue;
    nearest.splice(index, 0, candidate);
    if (nearest.length > limit) nearest.pop();
  }
  return nearest;
}

export function sampleExtractedGridAtPoint(extracted, lat, lon) {
  if (!extracted || extracted.length === 0) return null;

  // Interpolate locally. Global IDW extrapolated plausible-looking weather
  // over the entire viewport, including points outside the forecast grid.
  const neighbours = nearestPoints(extracted, lat, lon);
  // The acceptable radius follows the local spacing of the source grid. A
  // fixed 0.72° cutoff left most of the coarse Europe grid transparent;
  // scaling to the local cell spacing fills cells while avoiding global IDW
  // extrapolation far beyond the model domain.
  const localSpacingDeg = neighbours.length > 1 ? Math.sqrt(neighbours[1].d2) : 0;
  const maxDistanceDeg = Math.max(0.35, localSpacingDeg * 1.15);
  if (!neighbours.length || neighbours[0].d2 > maxDistanceDeg ** 2) return null;
  // Nessuna scorciatoia per il punto esattamente sulla griglia: la vecchia
  // versione restituiva la cella grezza, senza windCompass e con valori non
  // arrotondati, e ui.js mostrava "undefined km/h". Il peso 1/max(d2,1e-8)
  // fa gia' prevalere quel punto.

  let weightSum = 0;
  let rhSum = 0;
  let rhWeight = 0;
  let uSum = 0;
  let vSum = 0;
  let tempSum = 0;
  let mslpSum = 0;
  let precipSum = 0;
  let gustSum = 0;
  let cloudSum = 0;
  let capeSum = 0;
  let liSum = 0;
  let shearSum = 0;
  let convSum = 0;

  for (const { point: c, d2 } of neighbours) {
    const w = 1 / Math.max(d2, 1e-8);

    weightSum += w;
    uSum += w * c.u;
    vSum += w * c.v;
    tempSum += w * c.tempC;
    mslpSum += w * c.mslpHpa;
    precipSum += w * c.precipMm;
    gustSum += w * c.windGustKmh;
    cloudSum += w * c.cloudPct;
    capeSum += w * c.cape;
    liSum += w * c.liftedIndex;
    shearSum += w * c.shearMs;
    convSum += w * c.convectiveLevel;
    if (c.rhPct !== null && c.rhPct !== undefined) {
      rhSum += w * c.rhPct;
      rhWeight += w;
    }
  }

  if (weightSum === 0) return null;
  const uAvg = uSum / weightSum;
  const vAvg = vSum / weightSum;
  const { speed, dir } = uvToSpeedDir(uAvg, vAvg);

  return {
    u: uAvg,
    v: vAvg,
    windSpeedKmh: Number(speed.toFixed(1)),
    windDirDeg: dir,
    windCompass: degToCompass(dir),
    windGustKmh: Number((gustSum / weightSum).toFixed(1)),
    tempC: Number((tempSum / weightSum).toFixed(1)),
    mslpHpa: Number((mslpSum / weightSum).toFixed(1)),
    precipMm: Number((precipSum / weightSum).toFixed(2)),
    cloudPct: Math.round(cloudSum / weightSum),
    cape: Math.round(capeSum / weightSum),
    liftedIndex: Number((liSum / weightSum).toFixed(1)),
    shearMs: Number((shearSum / weightSum).toFixed(1)),
    convectiveLevel: Number((convSum / weightSum).toFixed(2)),
    rhPct: rhWeight > 0 ? Math.round(rhSum / rhWeight) : null,
    coverageDistanceKm: Number((Math.sqrt(neighbours[0].d2) * 111).toFixed(1))
  };
}

export function sampleGridAtPoint(grid, lat, lon, timeIndex = 0, triangulationMode = 'consensus') {
  const extracted = preExtractGrid(grid, timeIndex, triangulationMode);
  return sampleExtractedGridAtPoint(extracted, lat, lon);
}

export function preExtractMarineGrid(marineGrid, timeIndex = 0, targetTime = null) {
  if (!marineGrid || marineGrid.length === 0) return [];
  return marineGrid.map((pt) => {
    if (pt.hourly) {
      const h = pt.hourly;
      let idx = Math.min(Math.max(0, timeIndex), (h.time?.length || 1) - 1);
      if (targetTime && Array.isArray(h.time)) {
        const targetMs = parseRomeTime(targetTime);
        if (Number.isFinite(targetMs)) {
          let best = Infinity;
          h.time.forEach((time, i) => {
            const diff = Math.abs(parseRomeTime(time) - targetMs);
            if (diff < best) { best = diff; idx = i; }
          });
        }
      }
      const waveHeightM = Number((h.wave_height?.[idx] ?? 0).toFixed(2));
      const waveDirDeg = Math.round(h.wave_direction?.[idx] ?? 0);
      const wavePeriodS = Number((h.wave_period?.[idx] ?? 0).toFixed(1));
      const windWaveM = Number((h.wind_wave_height?.[idx] ?? waveHeightM * 0.6).toFixed(2));
      const swellWaveM = Number((h.swell_wave_height?.[idx] ?? waveHeightM * 0.4).toFixed(2));
      const wavelengthM = Number((1.56 * wavePeriodS * wavePeriodS).toFixed(0));
      return {
        lat: pt.lat,
        lon: pt.lon,
        waveHeightM,
        waveDirDeg,
        waveCompass: degToCompass(waveDirDeg),
        wavePeriodS,
        windWaveM,
        swellWaveM,
        wavelengthM,
        douglas: getDouglasSeaScale(waveHeightM)
      };
    }
    const waveHeightM = Number((pt.wave_h ?? 0.5).toFixed(2));
    const wavePeriodS = Number((pt.wave_per ?? 5.0).toFixed(1));
    const waveDirDeg = Math.round(pt.wave_dir ?? 300);
    return {
      lat: pt.lat,
      lon: pt.lon,
      waveHeightM,
      waveDirDeg,
      waveCompass: degToCompass(waveDirDeg),
      wavePeriodS,
      windWaveM: Number((waveHeightM * 0.6).toFixed(2)),
      swellWaveM: Number((waveHeightM * 0.4).toFixed(2)),
      wavelengthM: Number((1.56 * wavePeriodS * wavePeriodS).toFixed(0)),
      douglas: getDouglasSeaScale(waveHeightM)
    };
  });
}

export function sampleMarineAtPoint(marineGridOrExtracted, lat, lon, timeIndex = 0, targetTime = null) {
  if (!marineGridOrExtracted || marineGridOrExtracted.length === 0) return null;
  const list = marineGridOrExtracted[0]?.douglas
    ? marineGridOrExtracted
    : preExtractMarineGrid(marineGridOrExtracted, timeIndex, targetTime);

  const neighbours = nearestPoints(list, lat, lon);
  if (!neighbours.length || neighbours[0].d2 > 0.9 ** 2) return null;
  if (neighbours[0].d2 < 1e-10) return neighbours[0].point;

  let total = 0, height = 0, period = 0, windWave = 0, swell = 0, dirU = 0, dirV = 0;
  for (const { point: pt, d2 } of neighbours) {
    const w = 1 / Math.max(d2, 1e-8);
    total += w;
    height += pt.waveHeightM * w;
    period += pt.wavePeriodS * w;
    windWave += pt.windWaveM * w;
    swell += pt.swellWaveM * w;
    dirU += Math.sin(pt.waveDirDeg * DEG_TO_RAD) * w;
    dirV += Math.cos(pt.waveDirDeg * DEG_TO_RAD) * w;
  }
  const waveHeightM = Number((height / total).toFixed(2));
  const wavePeriodS = Number((period / total).toFixed(1));
  const waveDirDeg = (Math.round(Math.atan2(dirU, dirV) * RAD_TO_DEG) + 360) % 360;
  return {
    lat, lon, waveHeightM, wavePeriodS, waveDirDeg,
    waveCompass: degToCompass(waveDirDeg),
    windWaveM: Number((windWave / total).toFixed(2)),
    swellWaveM: Number((swell / total).toFixed(2)),
    wavelengthM: Number((1.56 * wavePeriodS * wavePeriodS).toFixed(0)),
    douglas: getDouglasSeaScale(waveHeightM),
    coverageDistanceKm: Number((Math.sqrt(neighbours[0].d2) * 111).toFixed(1))
  };
}

export function computeBeachShelterIndex(beachProps, weather, marine) {
  if (!weather || !marine) {
    return {
      score: null,
      status: 'Dati insufficienti',
      badgeClass: 'info',
      windDiffDeg: null,
      waveDiffDeg: null,
      isOffshoreWind: false,
      unavailable: true
    };
  }
  const exposure = Number(beachProps.exposure_deg ?? 180);
  const arcHalf = Number(beachProps.shelter_arc_deg ?? 90) / 2;

  const windDir = weather?.windDirDeg ?? 315;
  const windSpeed = weather?.windSpeedKmh ?? 12;
  const waveHeight = marine?.waveHeightM ?? 0.5;
  const waveDir = marine?.waveDirDeg ?? windDir;

  const windDiff = angleDiffDeg(windDir, exposure);
  const waveDiff = angleDiffDeg(waveDir, exposure);

  const windExposureFactor = windDiff <= arcHalf
    ? 1.0
    : windDiff <= 115
      ? 1.0 - ((windDiff - arcHalf) / (115 - arcHalf)) * 0.75
      : 0.15;

  const waveExposureFactor = waveDiff <= arcHalf
    ? 1.0
    : waveDiff <= 125
      ? 1.0 - ((waveDiff - arcHalf) / (125 - arcHalf)) * 0.85
      : 0.10;

  const windPenalty = Math.min(55, (windSpeed / 45) * 55 * windExposureFactor);
  const wavePenalty = Math.min(45, (waveHeight / 2.5) * 45 * waveExposureFactor);
  const score = Math.max(0, Math.min(100, Math.round(100 - windPenalty - wavePenalty)));

  let status = 'Ridossata';
  let badgeClass = 'good';
  if (score < 35) {
    status = 'Esposta / Mare formato';
    badgeClass = 'danger';
  } else if (score < 60) {
    status = 'Parzialmente esposta';
    badgeClass = 'warn';
  } else if (score >= 82) {
    status = 'Molto ridossata';
    badgeClass = 'good';
  }

  return {
    score,
    status,
    badgeClass,
    windDiffDeg: Math.round(windDiff),
    waveDiffDeg: Math.round(waveDiff),
    isOffshoreWind: windDiff > 105
  };
}

// Il riepilogo della settimana 2 non dipende dall'ora scelta nello slider ma dal
// momento attuale: si calcola una volta per griglia e per ora, non a ogni tick.
const week2Cache = new WeakMap();

function computeWeek2Summary(grid) {
  const bucket = Math.floor(Date.now() / 3600000);
  const cached = week2Cache.get(grid);
  if (cached && cached.bucket === bucket) return cached.result;

  let result = { summary: 'Nessuna anomalia severa rilevata tra +7 e +14 giorni.', tone: 'good' };
  if (grid && grid.length > 0 && grid[0].hourly?.time?.length > 10) {
    const times = grid[0].hourly.time;
    const week2ThresholdMs = Date.now() + 7 * 86400000;
    let w2MaxGust = 0;
    let w2MaxRain = 0;
    let w2MinMslp = 1040;
    let w2MaxConv = 0;
    let w2PeakTime = '';

    for (let t = 0; t < times.length; t++) {
      const ms = parseRomeTime(times[t]);
      if (Number.isNaN(ms) || ms < week2ThresholdMs) continue;
      for (let g = 0; g < grid.length; g += 2) {
        const c = extractCellAtTime(grid[g], t, 'worst_case');
        if (c.precipMm > w2MaxRain) { w2MaxRain = c.precipMm; w2PeakTime = times[t]; }
        if (c.windGustKmh > w2MaxGust) w2MaxGust = c.windGustKmh;
        if (c.mslpHpa < w2MinMslp) w2MinMslp = c.mslpHpa;
        if (c.convectiveLevel > w2MaxConv) w2MaxConv = c.convectiveLevel;
      }
    }

    if (w2MaxRain >= 6 || w2MaxConv >= 1.6 || w2MinMslp <= 998 || w2MaxGust >= 75) {
      result = {
        summary: `Segnale severo tra 7–14g (${w2PeakTime.slice(0, 10)}): picchi fino a ${w2MaxRain.toFixed(1)} mm/h, raffiche ${Math.round(w2MaxGust)} km/h, min ${Math.round(w2MinMslp)} hPa.`,
        tone: 'warn'
      };
    }
  }
  if (grid && typeof grid === 'object') week2Cache.set(grid, { bucket, result });
  return result;
}

export function computeSardiniaIndices(grid, timeIndex = 0, triangulationMode = 'consensus') {
  const extracted = preExtractGrid(grid, timeIndex, triangulationMode);
  if (!extracted.length) return null;
  const nw = sampleExtractedGridAtPoint(extracted, 40.63, 8.29);
  const bocche = sampleExtractedGridAtPoint(extracted, 41.24, 9.19);
  const ne = sampleExtractedGridAtPoint(extracted, 40.90, 9.52);
  const central = sampleExtractedGridAtPoint(extracted, 40.02, 9.29);
  const south = sampleExtractedGridAtPoint(extracted, 39.25, 9.05);

  const boccheSpeed = bocche?.windSpeedKmh ?? 0;
  const nwSpeed = nw?.windSpeedKmh ?? 1;
  const venturiRatio = Number((boccheSpeed / Math.max(5, nwSpeed)).toFixed(2));
  // Lo stretto e' orientato circa Ovest-Est: l'incanalamento (Venturi) avviene con
  // vento lungo l'asse, cioe' da O/NO (Ponente, Maestrale) o da ENE/SE (Levante,
  // Scirocco). La vecchia regola includeva anche N e NNE, che attraversano lo
  // stretto di traverso.
  const boccheDir = bocche?.windDirDeg;
  const venturiActive = boccheSpeed >= 30 && (inSector(boccheDir, 245, 340) || inSector(boccheDir, 60, 140));

  let stauFoehnLabel = 'Assente / Flusso debole';
  let stauFoehnLevel = 'ok';
  if (nw && ne && south) {
    const isWesterly = nw.windDirDeg >= 250 && nw.windDirDeg <= 345 && nw.windSpeedKmh >= 20;
    const isEasterly = ne.windDirDeg >= 55 && ne.windDirDeg <= 155 && ne.windSpeedKmh >= 20;
    if (isWesterly) {
      const tempDelta = Number((south.tempC - nw.tempC).toFixed(1));
      // Il solo divario di temperatura includeva la normale differenza di
      // latitudine tra Nord-Ovest e Cagliari: il Föhn si riconosce se sottovento
      // l'aria e' anche piu' secca (umidita' relativa piu' bassa).
      const rhDrop = nw.rhPct !== null && nw.rhPct !== undefined && south.rhPct !== null && south.rhPct !== undefined
        ? nw.rhPct - south.rhPct : null;
      const foehnLikely = tempDelta >= 2.0 && rhDrop !== null && rhDrop >= 10;
      if (foehnLikely) {
        stauFoehnLabel = `Maestrale: Stau ad Ovest, Föhn sottovento (+${tempDelta}°C, umidità −${Math.round(rhDrop)} punti) su Campidano/SE`;
      } else if (tempDelta >= 2.0 && rhDrop === null) {
        stauFoehnLabel = `Flusso da NO: Stau moderato a Ovest (sottovento +${tempDelta}°C, umidità non disponibile: Föhn non verificabile)`;
      } else {
        stauFoehnLabel = 'Flusso da NO: Stau moderato sui rilievi occidentali';
      }
      stauFoehnLevel = foehnLikely && tempDelta >= 3.0 ? 'warn' : 'info';
    } else if (isEasterly) {
      stauFoehnLabel = 'Scirocco/Levante: Stau orografico su Ogliastra e Sarrabus';
      stauFoehnLevel = (ne.precipMm > 0.5 || central?.precipMm > 0.5) ? 'warn' : 'info';
    }
  }

  // Indizio, non misura: il motore non ha dati sulle polveri, usa solo il flusso da Sud.
  let calimaLevel = 'Nessun flusso da Sud';
  let calimaTone = 'ok';
  if (south && south.windDirDeg >= 130 && south.windDirDeg <= 220 && south.tempC >= 20 && south.mslpHpa >= 1012) {
    calimaLevel = south.windSpeedKmh >= 22 ? 'Flusso da Sud intenso (possibile polvere sahariana)' : 'Flusso da Sud moderato (polvere possibile)';
    calimaTone = south.windSpeedKmh >= 22 ? 'warn' : 'info';
  }

  let maxConv = 0;
  let maxCape = 0;
  let maxShear = 0;
  let minMslp = 1040;
  let maxGust = 0;
  let maxPrecip = 0;

  for (const c of extracted) {
    if (c.convectiveLevel > maxConv) maxConv = c.convectiveLevel;
    if (c.cape > maxCape) maxCape = c.cape;
    if (c.shearMs > maxShear) maxShear = c.shearMs;
    if (c.mslpHpa < minMslp) minMslp = c.mslpHpa;
    if (c.windGustKmh > maxGust) maxGust = c.windGustKmh;
    if (c.precipMm > maxPrecip) maxPrecip = c.precipMm;
  }

  let pretempLevel = 0;
  let pretempLabel = 'Segnale basso · Convezione limitata nei campi modellistici';
  let pretempTone = 'good';
  if (maxConv >= 2.5) {
    pretempLevel = 3;
    pretempLabel = `Segnale molto elevato · possibile convezione intensa (CAPE ${Math.round(maxCape)}, shear stimato ${Math.round(maxShear)} m/s)`;
    pretempTone = 'danger';
  } else if (maxConv >= 1.6) {
    pretempLevel = 2;
    pretempLabel = `Segnale elevato · temporali intensi possibili (CAPE ${Math.round(maxCape)})`;
    pretempTone = 'danger';
  } else if (maxConv >= 0.8) {
    pretempLevel = 1;
    pretempLabel = `Segnale moderato · instabilità temporalesca (CAPE ${Math.round(maxCape)})`;
    pretempTone = 'warn';
  }

  let cycloneLabel = `Pressione min ${minMslp.toFixed(0)} hPa · Raffiche max ${Math.round(maxGust)} km/h`;
  let cycloneTone = 'good';
  if (minMslp <= 992 && maxGust >= 85) {
    cycloneLabel = `Allerta Ciclone/Medicane (${minMslp.toFixed(0)} hPa, raffiche ${Math.round(maxGust)} km/h)`;
    cycloneTone = 'danger';
  } else if (minMslp <= 1002 || maxGust >= 65) {
    cycloneLabel = `Vortice depressionario attivo (${minMslp.toFixed(0)} hPa, ${Math.round(maxGust)} km/h)`;
    cycloneTone = 'warn';
  }

  const { summary: week2Summary, tone: week2Tone } = computeWeek2Summary(grid);

  let hydroStatus = `Stabile (${maxPrecip.toFixed(1)} mm/h)`;
  let hydroTone = 'good';
  if (maxPrecip >= 20) {
    hydroStatus = `Nubifragio / Critico (${maxPrecip.toFixed(1)} mm/h)`;
    hydroTone = 'danger';
  } else if (maxPrecip >= 5) {
    hydroStatus = `Piogge intense (${maxPrecip.toFixed(1)} mm/h)`;
    hydroTone = 'warn';
  }

  return {
    venturi: {
      speedKmh: boccheSpeed,
      ratio: venturiRatio,
      active: venturiActive,
      label: venturiActive ? `Accelerazione attiva (${boccheSpeed} km/h, ×${venturiRatio})` : `Regolare (${boccheSpeed} km/h)`
    },
    stauFoehn: { label: stauFoehnLabel, level: stauFoehnLevel },
    calima: { label: calimaLevel, tone: calimaTone },
    hydro: { status: hydroStatus, tone: hydroTone },
    pretemp: { level: pretempLevel, label: pretempLabel, tone: pretempTone },
    cyclone: { label: cycloneLabel, tone: cycloneTone },
    week2: { summary: week2Summary, tone: week2Tone }
  };
}

export function analyzeMultiModelSpread(rawApiData, timeIndex = 0) {
  if (!rawApiData || !rawApiData.hourly) return null;
  const h = rawApiData.hourly;
  const times = h.time || [];
  if (times.length === 0) return null;

  const idx = Math.min(Math.max(0, timeIndex), times.length - 1);

  const rows = MODEL_META.map((m) => ({
    name: m.name,
    short: m.short,
    temp: h[`temperature_2m_${m.id}`]?.[idx] ?? null,
    wind: h[`wind_speed_10m_${m.id}`]?.[idx] ?? null,
    gust: h[`wind_gusts_10m_${m.id}`]?.[idx] ?? null,
    precip: h[`precipitation_${m.id}`]?.[idx] ?? null,
    cape: h[`cape_${m.id}`]?.[idx] ?? null,
    mslp: h[`pressure_msl_${m.id}`]?.[idx] ?? null
  })).filter((r) => r.temp !== null || r.wind !== null);

  if (rows.length === 0) return null;

  const temps = rows.map((r) => r.temp).filter((v) => v !== null);
  const winds = rows.map((r) => r.wind).filter((v) => v !== null);
  const tempSpread = temps.length > 1 ? Number((Math.max(...temps) - Math.min(...temps)).toFixed(1)) : 0;
  const windSpread = winds.length > 1 ? Number((Math.max(...winds) - Math.min(...winds)).toFixed(1)) : 0;

  let confidence = 'Alta';
  if (tempSpread > 3.0 || windSpread > 15 || rows.length < 2) confidence = 'Bassa';
  else if (tempSpread > 1.5 || windSpread > 8) confidence = 'Media';

  return {
    timestamp: times[idx],
    rows,
    tempSpread,
    windSpread,
    confidence
  };
}

export function generateMicrozoneBulletins(microzonesGeoJson, grid, timeIndex = 0, triangulationMode = 'consensus') {
  if (!microzonesGeoJson?.features) return [];
  const extracted = preExtractGrid(grid, timeIndex, triangulationMode);
  const modelGrids = MODEL_META.map((m) => ({
    short: m.short.toUpperCase(),
    grid: preExtractGrid(grid, timeIndex, m.short)
  }));

  return microzonesGeoJson.features.map((feat) => {
    const p = feat.properties;
    const [lon, lat] = feat.geometry.coordinates;
    const sample = sampleExtractedGridAtPoint(extracted, lat, lon);
    const modelForecasts = modelGrids.map(({ short, grid: modelGrid }) => {
      const forecast = sampleExtractedGridAtPoint(modelGrid, lat, lon);
      const level = !forecast ? null : forecast.convectiveLevel >= 2.5 ? 3 : forecast.convectiveLevel >= 1.6 ? 2 : forecast.convectiveLevel >= 0.8 ? 1 : 0;
      return { model: short, level, rain: forecast?.precipMm ?? null, gust: forecast?.windGustKmh ?? null };
    });

    if (!sample) {
      return { id: p.id, name: p.name, sector: p.sector, summary: 'Dati in attesa di aggiornamento.', badge: 'N/D' };
    }

    let localNote = 'Condizioni regolari sul settore.';
    // Confronto per gradi (settore +-30°): le sigle delle micro-zone sono inglesi
    // (W, NW) e il vecchio confronto "contiene la lettera" con le sigle italiane
    // (O, NO) non trovava mai Ovest e Nord-Ovest, ne' distingueva E da NE/SE.
    const isStau = windMatchesLabel(sample.windDirDeg, p.stau_wind) && sample.windSpeedKmh >= 18;
    const isFoehn = windMatchesLabel(sample.windDirDeg, p.foehn_wind) && sample.windSpeedKmh >= 20;

    if (sample.convectiveLevel >= 1.6) {
      localNote = `Segnale di temporali forti possibili (CAPE ${sample.cape}, shear stimato ${sample.shearMs} m/s).`;
    } else if (p.orography === 'stretto_venturi' && sample.windSpeedKmh >= 22
      && (inSector(sample.windDirDeg, 245, 340) || inSector(sample.windDirDeg, 60, 140))) {
      localNote = 'Effetto Venturi sulle Bocche: raffiche accentuate.';
    } else if (isStau) {
      localNote = `Vento da ${sample.windCompass} in sollevamento orografico (Stau).`;
    } else if (isFoehn) {
      localNote = `Caduta sottovento (Föhn da ${sample.windCompass}): aria più secca e mite.`;
    } else if (sample.precipMm >= 1.0) {
      localNote = 'Precipitazioni in atto sul settore.';
    }

    let sky = 'Sereno o poco nuvoloso';
    if (sample.convectiveLevel >= 1.2 && sample.precipMm >= 0.5) sky = 'Temporali / Rovesci';
    else if (sample.precipMm >= 2.0) sky = 'Piogge / Rovesci';
    else if (sample.precipMm >= 0.2) sky = 'Pioviggine';
    else if (sample.cloudPct >= 75) sky = 'Molto nuvoloso';
    else if (sample.cloudPct >= 40) sky = 'Nuvolosità variabile';

    return {
      id: p.id,
      name: p.name,
      sector: p.sector,
      lat,
      lon,
      tempC: sample.tempC,
      windSpeedKmh: sample.windSpeedKmh,
      windCompass: sample.windCompass,
      precipMm: sample.precipMm,
      modelForecasts,
      modelAgreement: modelForecasts.every((f) => f.level != null)
        ? Math.max(...modelForecasts.map((f) => f.level)) - Math.min(...modelForecasts.map((f) => f.level)) <= 1
          ? 'Buono' : 'Debole'
        : 'Parziale',
      sky,
      summary: `${sky}. ${sample.tempC}°C, ${sample.windCompass} ${sample.windSpeedKmh} km/h. ${localNote}`
    };
  });
}
