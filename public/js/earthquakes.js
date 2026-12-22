import { CONFIG } from './config.js';

/**
 * Modulo Terremoti a costo zero (INGV FDSNWS Italia/Mediterraneo + fallback USGS).
 * Nessuna API key richiesta. Calcola distanza esatta (Haversine) dalla Sardegna
 * e segnala eventuale attenzione maremoto per eventi offshore M >= 5.5.
 */

const SARDEGNA_CENTER = { lat: 40.08, lon: 9.05 };

export function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function classifyEarthquake(mag, depthKm, distSardegnaKm) {
  let severity = 'Lieve';
  let tone = 'info';
  if (mag >= 5.5) {
    severity = 'Forte / Rilevante';
    tone = 'danger';
  } else if (mag >= 4.0) {
    severity = 'Moderato';
    tone = 'warn';
  } else if (mag >= 2.8) {
    severity = 'Avvertibile';
    tone = 'info';
  }

  // Un sisma profondo (oltre ~100 km) non muove il fondale marino abbastanza da
  // generare uno tsunami: la vecchia regola segnalava anche quelli.
  const tsunamiWatch = mag >= 5.5 && depthKm < 100 && distSardegnaKm < 1200;
  const depthLabel = depthKm < 15 ? 'Superficiale' : depthKm < 60 ? 'Intermedio' : 'Profondo';
  return { severity, tone, tsunamiWatch, depthLabel };
}

function normalizeGeoJsonFeatures(geojson) {
  if (!geojson?.features) return [];
  return geojson.features
    .filter((f) => f.geometry?.coordinates?.length >= 2)
    .map((f) => {
      const [lon, lat, rawDepth] = f.geometry.coordinates;
      const p = f.properties || {};
      const mag = Number(p.mag ?? 0);
      // INGV restituisce depth in metri o km a seconda della proprietà; in GeoJSON FDSN `coordinates[2]` è in km (o positivo)
      // Nota: su INGV `coordinates[2]` è in km (es. 10.2), su USGS pure in km.
      const rawAbs = Math.abs(rawDepth ?? 10);
      const depthKm = Number((rawAbs > 700 ? rawAbs / 1000 : rawAbs).toFixed(1));
      const distKm = Math.round(haversineKm(SARDEGNA_CENTER.lat, SARDEGNA_CENTER.lon, lat, lon));
      const timeRaw = p.time;
      const timeMs = typeof timeRaw === 'number' ? timeRaw : Date.parse(timeRaw);
      const timeIso = !Number.isNaN(timeMs) ? new Date(timeMs).toISOString() : String(timeRaw || '');
      const meta = classifyEarthquake(mag, depthKm, distKm);

      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lon, lat] },
        properties: {
          id: f.id || `${lat}_${lon}_${timeIso}`,
          place: p.place || p.flynn_region || 'Area Mediterranea',
          mag: Number(mag.toFixed(1)),
          depthKm,
          distSardegnaKm: distKm,
          timeIso,
          ...meta
        }
      };
    })
    .sort((a, b) => Date.parse(b.properties.timeIso) - Date.parse(a.properties.timeIso));
}

export async function fetchRecentEarthquakes(days = 7, minMag = 2.0) {
  const end = new Date();
  const start = new Date(end.getTime() - days * 86400000);
  const startIso = start.toISOString().slice(0, 19);
  const endIso = end.toISOString().slice(0, 19);

  // 1. Tentativo primario: INGV Italia & Mediterraneo centrale
  const ingvParams = new URLSearchParams({
    starttime: startIso,
    endtime: endIso,
    minmagnitude: String(minMag),
    minlatitude: '34.5',
    maxlatitude: '47.5',
    minlongitude: '4.5',
    maxlongitude: '19.5',
    limit: '60',
    format: 'geojson'
  });

  try {
    const res = await fetch(`${CONFIG.apis.ingvEarthquakes}?${ingvParams.toString()}`);
    if (res.ok) {
      const json = await res.json();
      const features = normalizeGeoJsonFeatures(json);
      return {
        source: 'INGV (Live)',
        geojson: { type: 'FeatureCollection', features }
      };
    }
  } catch {
    // Passa al fallback USGS
  }

  // 2. Fallback gratuito: USGS GeoJSON
  const usgsParams = new URLSearchParams({
    starttime: startIso,
    endtime: endIso,
    minmagnitude: String(Math.max(2.5, minMag)),
    minlatitude: '34.5',
    maxlatitude: '47.5',
    minlongitude: '4.5',
    maxlongitude: '19.5',
    limit: '60',
    format: 'geojson'
  });

  try {
    const res = await fetch(`${CONFIG.apis.usgsEarthquakes}?${usgsParams.toString()}`);
    if (res.ok) {
      const json = await res.json();
      const features = normalizeGeoJsonFeatures(json);
      return {
        source: 'USGS (Fallback)',
        geojson: { type: 'FeatureCollection', features }
      };
    }
  } catch {
    // Fallback offline vuoto
  }

  return {
    source: 'Offline',
    geojson: { type: 'FeatureCollection', features: [] }
  };
}
