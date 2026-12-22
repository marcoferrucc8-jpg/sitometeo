import { CONFIG } from './config.js';
import {
  fetchGridField,
  fetchMarineGrid,
  fetchPointMultiModel,
  fetchRainViewerLatest,
  fetchLocalFallbackSnapshot
} from './openmeteo.js';
import { fetchRecentEarthquakes } from './earthquakes.js';
import {
  sampleGridAtPoint,
  sampleExtractedGridAtPoint,
  preExtractGrid,
  sampleMarineAtPoint,
  computeBeachShelterIndex,
  computeSardiniaIndices,
  analyzeMultiModelSpread,
  generateMicrozoneBulletins
} from './meteo-engine.js';
import { MapController } from './map-controller.js';
import { parseRomeTime, nearestTimeIndexMs } from './time-utils.js';
import {
  renderLegend,
  renderPointInspector,
  renderIndicesAndBulletins,
  renderBeachesList,
  renderEarthquakesList,
  renderWebcamsList,
  renderPretempGuide
} from './ui.js';

const state = {
  scope: 'sardegna',
  mode: 'wind',
  triangulationMode: 'consensus',
  basemap: 'dark',
  timeIndex: 0,
  times: [],
  grid: null,
  marine: null,
  sardegnaGrid: null,
  sardegnaMarine: null,
  stations: null,
  microzones: null,
  beaches: null,
  webcams: [],
  earthquakes: { source: 'Caricamento...', geojson: { type: 'FeatureCollection', features: [] } },
  playing: false,
  playTimer: null,
  staticPanelsRendered: false,
  lastInspect: null,
  refreshQueued: false
};

let inspectToken = 0;
let reinspectTimer = null;

const els = {
  statusBadge: document.getElementById('data-status-badge'),
  timeSlider: document.getElementById('time-slider'),
  timeLabel: document.getElementById('time-label'),
  timeTag: document.getElementById('time-tag'),
  playBtn: document.getElementById('btn-play-time'),
  windyDock: document.getElementById('windy-layer-dock'),
  triangulationSelect: document.getElementById('select-triangulation'),
  legendBox: document.getElementById('map-legend'),
  basemapTrigger: document.getElementById('basemap-trigger'),
  basemapTriggerLabel: document.getElementById('basemap-trigger-label'),
  basemapMenu: document.getElementById('basemap-preview-menu'),
  tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
  tabPanels: {
    inspector: document.getElementById('tab-inspector'),
    bulletins: document.getElementById('tab-bulletins'),
    'pretemp-guide': document.getElementById('tab-pretemp-guide'),
    beaches: document.getElementById('tab-beaches'),
    quakes: document.getElementById('tab-quakes'),
    webcams: document.getElementById('tab-webcams')
  }
};

function setStatusBadge(source) {
  const labels = {
    ci_multimodel_snapshot: ['Snapshot 14g Triangolato (0 €)', 'good'],
    live: ['Live Multi-Modello 14g (0 €)', 'good'],
    live_mixed: ['Dati Live + Cache Multi-Modello', 'info'],
    cache: ['Cache Locale 14g (0 €)', 'info'],
    rate_limited_fallback: ['Limite API · dati precedenti', 'warn'],
    stale_cache_cooldown: ['Cooldown · Cache', 'warn'],
    offline_cache: ['Offline · Cache', 'warn'],
    fallback_snapshot: ['Snapshot Statico Offline', 'warn'],
    incomplete_response: ['Griglia incompleta · dati precedenti', 'warn'],
    error: ['Dati live non disponibili', 'warn']
  };
  const [text, cls] = labels[source] || ['Dati Statici', 'info'];
  els.statusBadge.textContent = text;
  els.statusBadge.className = `pill ${cls}`;
}

function switchTab(name) {
  for (const btn of els.tabButtons) {
    btn.classList.toggle('active', btn.dataset.tab === name);
  }
  for (const [k, panel] of Object.entries(els.tabPanels)) {
    panel.classList.toggle('active', k === name);
  }
}

function activateSardegnaScope(mapCtrl) {
  if (state.scope === 'sardegna') return;
  const preferredTime = state.times[state.timeIndex];
  state.scope = 'sardegna';
  document.getElementById('btn-scope-sardegna').classList.add('active');
  document.getElementById('btn-scope-europa').classList.remove('active');
  mapCtrl.setView('sardegna');
  if (state.sardegnaGrid) {
    state.grid = state.sardegnaGrid;
    initTimelineFromGrid(state.grid, preferredTime);
  }
  if (state.sardegnaMarine) state.marine = state.sardegnaMarine;
  refreshComputedViews(mapCtrl);
}

function buildBasemapPreviewMenu(mapCtrl) {
  const entries = Object.values(CONFIG.basemaps);
  els.basemapMenu.innerHTML = entries
    .map((bm) => `
      <button class="bm-option ${bm.id === state.basemap ? 'active' : ''}" data-bm="${bm.id}" type="button">
        <div class="bm-thumb ${bm.previewClass}" ${bm.previewImg ? `style="background-image:url('${bm.previewImg}')"` : ''}></div>
        <div class="bm-meta">
          <strong>${bm.label}</strong>
          <span>${bm.subtitle}</span>
        </div>
      </button>
    `)
    .join('');

  els.basemapTrigger.addEventListener('click', (e) => {
    e.stopPropagation();
    els.basemapMenu.classList.toggle('open');
  });

  document.addEventListener('click', (e) => {
    if (!els.basemapMenu.contains(e.target) && e.target !== els.basemapTrigger) {
      els.basemapMenu.classList.remove('open');
    }
  });

  for (const btn of els.basemapMenu.querySelectorAll('.bm-option')) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.bm;
      state.basemap = key;
      els.basemapTriggerLabel.textContent = CONFIG.basemaps[key].label;
      for (const b of els.basemapMenu.querySelectorAll('.bm-option')) {
        b.classList.toggle('active', b.dataset.bm === key);
      }
      els.basemapMenu.classList.remove('open');
      mapCtrl.setBasemap(key);
    });
  }
}

function buildWindyDock(mapCtrl) {
  els.windyDock.innerHTML = CONFIG.weatherLayers
    .map((layer) => `
      <button class="windy-btn ${layer.id === state.mode ? 'active' : ''}" data-layer="${layer.id}" title="${layer.description}">
        <span class="windy-icon">${layer.icon}</span>
        <span class="windy-title">${layer.short}</span>
      </button>
    `)
    .join('');

  for (const btn of els.windyDock.querySelectorAll('.windy-btn')) {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.layer;
      for (const b of els.windyDock.querySelectorAll('.windy-btn')) {
        b.classList.toggle('active', b.dataset.layer === state.mode);
      }
      refreshComputedViews(mapCtrl);
    });
  }
}

async function loadStaticGeoData() {
  const [stationsRes, mzRes, beachesRes, camRes] = await Promise.all([
    fetch('./data/stations_sardegna.geojson'),
    fetch('./data/microzones_sardegna.geojson'),
    fetch('./data/beaches_sardegna.geojson'),
    fetch('./data/webcams_sardegna.json')
  ]);
  state.stations = await stationsRes.json();
  state.microzones = await mzRes.json();
  state.beaches = await beachesRes.json();
  const camJson = await camRes.json();
  state.webcams = camJson.webcams || [];
}

function initTimelineFromGrid(grid, preferredTime = null) {
  const times = grid?.[0]?.hourly?.time;
  if (Array.isArray(times) && times.length > 0) {
    state.times = times;
    // Gli orari Open-Meteo sono ora di Roma senza offset: vanno letti come tali,
    // altrimenti "Adesso" slitta per chi guarda il sito da un altro fuso.
    const preferredMs = preferredTime ? parseRomeTime(preferredTime) : NaN;
    const targetMs = Number.isFinite(preferredMs) ? preferredMs : Date.now();
    state.timeIndex = Math.max(0, nearestTimeIndexMs(times, targetMs));
    els.timeSlider.min = '0';
    els.timeSlider.max = String(times.length - 1);
    els.timeSlider.value = String(state.timeIndex);
    els.timeSlider.disabled = false;
  } else {
    state.times = ['Snapshot Statico'];
    state.timeIndex = 0;
    els.timeSlider.min = '0';
    els.timeSlider.max = '0';
    els.timeSlider.value = '0';
    els.timeSlider.disabled = true;
  }
  updateTimeDisplay();
}

function updateTimeDisplay() {
  const label = state.times[state.timeIndex] || 'Snapshot';
  els.timeLabel.textContent = label.replace('T', ' ');
  if (state.times.length <= 1) {
    els.timeTag.textContent = 'Snapshot';
    return;
  }
  const slotMs = parseRomeTime(label);
  if (!Number.isNaN(slotMs)) {
    const diffH = (slotMs - Date.now()) / 3600000;
    if (diffH < -1.5) els.timeTag.textContent = 'Storico';
    else if (diffH > 168) els.timeTag.textContent = `Sett. 2 (+${Math.round(diffH / 24)}g)`;
    else if (diffH > 1.5) els.timeTag.textContent = `Prev. (+${Math.round(diffH / 24)}g)`;
    else els.timeTag.textContent = 'Adesso';
  }
}

function nearestTimeIndex(times, preferredTime) {
  if (!Array.isArray(times) || !times.length || !preferredTime) return 0;
  const targetMs = parseRomeTime(preferredTime);
  if (!Number.isFinite(targetMs)) return 0;
  return Math.max(0, nearestTimeIndexMs(times, targetMs));
}

/** Aggiorna al massimo una volta per frame: slider e play non devono ridisegnare tutto a raffica. */
function scheduleRefresh(mapCtrl) {
  if (state.refreshQueued) return;
  state.refreshQueued = true;
  requestAnimationFrame(() => {
    state.refreshQueued = false;
    refreshComputedViews(mapCtrl);
    scheduleReinspect();
  });
}

function showInspector(info) {
  state.lastInspect = null;
  inspectToken++;
  renderPointInspector(els.tabPanels.inspector, info);
}

/** Dopo un cambio d'ora il pannello "Punto" mostrava ancora l'ora del click: lo si riallinea. */
function scheduleReinspect() {
  if (!state.lastInspect) return;
  clearTimeout(reinspectTimer);
  reinspectTimer = setTimeout(() => {
    const p = state.lastInspect;
    if (p) inspectCoordinates(p.lat, p.lon, p.title, p.subtitle, { switchTab: false });
  }, 250);
}

function computeScoredBeaches(grid, marineGrid, timeIndex, times, extractedGrid) {
  if (!state.beaches?.features) return [];
  return state.beaches.features.map((feat) => {
    const [lon, lat] = feat.geometry.coordinates;
    const weather = extractedGrid
      ? sampleExtractedGridAtPoint(extractedGrid, lat, lon)
      : sampleGridAtPoint(grid, lat, lon, timeIndex, state.triangulationMode);
    const marine = sampleMarineAtPoint(marineGrid, lat, lon, timeIndex, times[timeIndex]);
    const shelter = computeBeachShelterIndex(feat.properties, weather, marine);
    feat.properties.shelter_score = shelter.score;
    return {
      id: feat.properties.id,
      name: feat.properties.name,
      area: feat.properties.area,
      lat,
      lon,
      properties: feat.properties,
      weather,
      marine,
      shelter
    };
  });
}

function refreshComputedViews(mapCtrl) {
  mapCtrl.updateWeatherData({
    grid: state.grid,
    marine: state.marine,
    timeIndex: state.timeIndex,
    selectedTime: state.times[state.timeIndex],
    mode: state.mode,
    triangulationMode: state.triangulationMode
  });

  const activeLayerCfg = CONFIG.weatherLayers.find((l) => l.id === state.mode) || CONFIG.weatherLayers[0];
  renderLegend(els.legendBox, activeLayerCfg);

  const localGrid = state.sardegnaGrid || (state.scope === 'sardegna' ? state.grid : []);
  const localMarine = state.sardegnaMarine || (state.scope === 'sardegna' ? state.marine : null);
  const localTimes = localGrid?.[0]?.hourly?.time || state.times;
  const localTimeIndex = nearestTimeIndex(localTimes, state.times[state.timeIndex]);
  const localExtractedGrid = preExtractGrid(localGrid, localTimeIndex, state.triangulationMode);
  const scoredBeaches = computeScoredBeaches(localGrid, localMarine, localTimeIndex, localTimes, localExtractedGrid);
  const extractedCurrentGrid = preExtractGrid(state.grid, state.timeIndex, state.triangulationMode);
  const stationsWithForecast = state.stations ? {
    ...state.stations,
    features: (state.stations.features || []).map((feature) => {
      const [lon, lat] = feature.geometry.coordinates;
      const forecast = sampleExtractedGridAtPoint(extractedCurrentGrid, lat, lon);
      return {
        ...feature,
        properties: {
          ...feature.properties,
          forecastWindKmh: forecast ? Math.round(forecast.windSpeedKmh) : null,
          forecastRainMmH: forecast ? Number(forecast.precipMm.toFixed(1)) : null
        }
      };
    })
  } : null;
  mapCtrl.upsertGeoJsonLayers({
    stations: stationsWithForecast,
    microzones: state.microzones,
    beaches: state.beaches,
    webcams: state.webcams,
    earthquakes: state.earthquakes.geojson
  });

  const indices = computeSardiniaIndices(localGrid, localTimeIndex, state.triangulationMode);
  const bulletins = generateMicrozoneBulletins(state.microzones, localGrid, localTimeIndex, state.triangulationMode);

  renderIndicesAndBulletins(els.tabPanels.bulletins, indices, bulletins, (lon, lat, name) => {
    activateSardegnaScope(mapCtrl);
    mapCtrl.flyToPoint(lon, lat, 10);
    inspectCoordinates(lat, lon, name, 'Micro-zona Sardegna');
  });

  renderBeachesList(els.tabPanels.beaches, scoredBeaches, (beach) => {
    activateSardegnaScope(mapCtrl);
    mapCtrl.flyToPoint(beach.lon, beach.lat, 12);
    switchTab('inspector');
    showInspector({
      title: beach.name,
      subtitle: `Spiaggia · ${beach.area}`,
      lat: beach.lat,
      lon: beach.lon,
      weather: beach.weather,
      marine: beach.marine,
      shelter: beach.shelter
    });
  });

  // Terremoti e webcam non dipendono dall'ora dello slider: si disegnano una sola
  // volta. Ridisegnarle a ogni tick azzerava i video avviati e la posizione di scorrimento.
  if (!state.staticPanelsRendered) {
    state.staticPanelsRendered = true;

    renderEarthquakesList(els.tabPanels.quakes, state.earthquakes, (feat) => {
      const [lon, lat] = feat.geometry.coordinates;
      const p = feat.properties;
      mapCtrl.flyToPoint(lon, lat, 9);
      switchTab('inspector');
      showInspector({
        title: `Terremoto M ${p.mag}`,
        subtitle: `${p.place} · Profondità ${p.depthKm} km`,
        lat,
        lon,
        weather: null,
        marine: null,
        extraHtml: `<p class="small">Distanza dalla Sardegna: <strong>${p.distSardegnaKm} km</strong> · ${p.depthLabel} · ${p.tsunamiWatch ? '⚠️ Sisma superficiale rilevante: consulta i comunicati ufficiali' : 'Nessun segnale di maremoto dai dati (non sostituisce i comunicati ufficiali)'}</p>`
      });
    });

    renderWebcamsList(els.tabPanels.webcams, state.webcams, (lon, lat) => {
      activateSardegnaScope(mapCtrl);
      mapCtrl.flyToPoint(lon, lat, 11.5);
    });
  }
}

async function inspectCoordinates(lat, lon, title = 'Punto selezionato', subtitle = 'Triangolazione 14 giorni', opts = {}) {
  if (opts.switchTab !== false) switchTab('inspector');
  state.lastInspect = { lat, lon, title, subtitle };
  // Se nel frattempo l'utente clicca un altro punto, la risposta lenta del primo
  // non deve sovrascrivere il pannello del secondo.
  const token = ++inspectToken;
  const weather = sampleGridAtPoint(state.grid, lat, lon, state.timeIndex, state.triangulationMode);
  const marine = sampleMarineAtPoint(state.marine, lat, lon, state.timeIndex, state.times[state.timeIndex]);

  renderPointInspector(els.tabPanels.inspector, {
    title,
    subtitle,
    lat,
    lon,
    weather,
    marine,
    multiModel: null,
    rawMultiModel: null
  });

  const mmRes = await fetchPointMultiModel(lat, lon);
  if (token !== inspectToken) return;
  if (mmRes?.data) {
    const ptTimes = mmRes.data.hourly?.time || [];
    // Si cerca l'ora piu' vicina (non piu' "indice 0" quando manca la corrispondenza
    // esatta, che mostrava i dati di 3 giorni prima). Con il solo snapshot statico
    // l'etichetta non e' un orario: si usa "adesso".
    const selectedMs = parseRomeTime(state.times[state.timeIndex]);
    const ptIdx = Math.max(0, nearestTimeIndexMs(ptTimes, Number.isFinite(selectedMs) ? selectedMs : Date.now()));
    const summary = analyzeMultiModelSpread(mmRes.data, ptIdx);
    renderPointInspector(els.tabPanels.inspector, {
      title,
      subtitle,
      lat,
      lon,
      weather,
      marine,
      multiModel: summary,
      rawMultiModel: mmRes.data
    });
  }
}

async function bootstrap() {
  await loadStaticGeoData();

  const mapCtrl = new MapController({
    containerId: 'map',
    heatmapCanvasId: 'heatmap-canvas',
    windCanvasId: 'wind-canvas',
    onMapClick: (lat, lon) => inspectCoordinates(lat, lon),
    onFeatureClick: (feature) => {
      const p = feature.properties || {};
      const [lon, lat] = feature.geometry.coordinates;

      if (feature.layer.id === 'earthquakes-layer') {
        switchTab('inspector');
        showInspector({
          title: `Terremoto M ${p.mag}`,
          subtitle: `${p.place} · Profondità ${p.depthKm} km`,
          lat,
          lon,
          extraHtml: `<p class="small">Distanza Sardegna: <strong>${p.distSardegnaKm} km</strong> · ${p.depthLabel}</p>`
        });
      } else if (feature.layer.id === 'beaches-layer') {
        const weather = sampleGridAtPoint(state.grid, lat, lon, state.timeIndex, state.triangulationMode);
        const marine = sampleMarineAtPoint(state.marine, lat, lon, state.timeIndex, state.times[state.timeIndex]);
        const shelter = computeBeachShelterIndex(p, weather, marine);
        switchTab('inspector');
        showInspector({
          title: p.name,
          subtitle: `Spiaggia · ${p.area}`,
          lat,
          lon,
          weather,
          marine,
          shelter
        });
      } else if (feature.layer.id === 'webcams-layer') {
        const videoId = /^[A-Za-z0-9_-]{11}$/.test(String(p.youtube_video_id || '')) ? p.youtube_video_id : null;
        const previewHtml = videoId
          ? `<div class="cam-preview"><iframe title="Webcam Sardegna live" src="https://www.youtube-nocookie.com/embed/${videoId}?rel=0" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>`
          : '<p class="muted small">Anteprima non disponibile per questa sorgente.</p>';
        switchTab('inspector');
        showInspector({
          title: p.name,
          subtitle: `Webcam · ${p.area}`,
          lat,
          lon,
          weather: sampleGridAtPoint(state.grid, lat, lon, state.timeIndex, state.triangulationMode),
          extraHtml: previewHtml
        });
      } else {
        inspectCoordinates(lat, lon, p.name || 'Stazione', `${p.provider || 'Punto meteo'} · previsione interpolata`);
      }
    }
  });

  await mapCtrl.init();
  buildBasemapPreviewMenu(mapCtrl);
  buildWindyDock(mapCtrl);

  const [gridRes, marineRes, eqRes] = await Promise.all([
    fetchGridField('sardegna'),
    fetchMarineGrid('sardegna'),
    fetchRecentEarthquakes(7, 2.0)
  ]);

  state.earthquakes = eqRes;

  let fallbackSnapshot = null;
  if (gridRes.grid) {
    state.grid = gridRes.grid;
    state.sardegnaGrid = gridRes.grid;
    setStatusBadge(gridRes.source);
  } else {
    fallbackSnapshot = await fetchLocalFallbackSnapshot();
    state.grid = fallbackSnapshot?.sample_wind_field || [];
    state.sardegnaGrid = state.grid;
    setStatusBadge('fallback_snapshot');
  }

  if (marineRes.marine) {
    state.marine = marineRes.marine;
    state.sardegnaMarine = marineRes.marine;
  } else {
    if (!fallbackSnapshot) fallbackSnapshot = await fetchLocalFallbackSnapshot();
    // Lo snapshot contiene anche punti di terra con onda 0 / periodo 0: usarli come
    // "mare calmo" falsava l'indice di riparabilita'. Si tengono solo i punti con onda.
    const seaPoints = (fallbackSnapshot?.sample_wind_field || []).filter((pt) => Number(pt.wave_per) > 0);
    state.marine = seaPoints.length ? seaPoints : null;
    state.sardegnaMarine = state.marine;
  }

  initTimelineFromGrid(state.grid);
  refreshComputedViews(mapCtrl);
  renderPretempGuide(els.tabPanels['pretemp-guide']);
  renderPointInspector(els.tabPanels.inspector, null);

  for (const btn of els.tabButtons) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }

  els.triangulationSelect.addEventListener('change', (e) => {
    state.triangulationMode = e.target.value;
    scheduleRefresh(mapCtrl);
  });

  document.getElementById('btn-scope-sardegna').addEventListener('click', async () => {
    const preferredTime = state.times[state.timeIndex];
    state.scope = 'sardegna';
    document.getElementById('btn-scope-sardegna').classList.add('active');
    document.getElementById('btn-scope-europa').classList.remove('active');
    mapCtrl.setView('sardegna');
    const [res, mRes] = await Promise.all([fetchGridField('sardegna'), fetchMarineGrid('sardegna')]);
    if (state.scope !== 'sardegna') return;
    if (res.grid) {
      state.grid = res.grid;
      state.sardegnaGrid = res.grid;
      initTimelineFromGrid(state.grid, preferredTime);
    } else if (state.sardegnaGrid) {
      state.grid = state.sardegnaGrid;
      initTimelineFromGrid(state.grid, preferredTime);
    }
    if (mRes.marine) {
      state.marine = mRes.marine;
      state.sardegnaMarine = mRes.marine;
    }
    setStatusBadge(res.source);
    refreshComputedViews(mapCtrl);
  });

  document.getElementById('btn-scope-europa').addEventListener('click', async () => {
    const preferredTime = state.times[state.timeIndex];
    state.scope = 'europa';
    document.getElementById('btn-scope-europa').classList.add('active');
    document.getElementById('btn-scope-sardegna').classList.remove('active');
    mapCtrl.setView('europa');
    const [res, mRes] = await Promise.all([fetchGridField('europa'), fetchMarineGrid('europa')]);
    if (state.scope !== 'europa') return;
    if (res.grid) {
      state.grid = res.grid;
      initTimelineFromGrid(state.grid, preferredTime);
    }
    if (mRes.marine) state.marine = mRes.marine;
    setStatusBadge(res.source);
    refreshComputedViews(mapCtrl);
  });

  document.getElementById('chk-heatmap').addEventListener('change', (e) => {
    mapCtrl.setHeatmapVisible(e.target.checked);
  });
  const opacityControl = document.getElementById('overlay-opacity');
  opacityControl.addEventListener('input', (e) => {
    document.getElementById('overlay-opacity-value').textContent = `${e.target.value}%`;
    mapCtrl.setOverlayIntensity(e.target.value);
  });
  mapCtrl.setOverlayIntensity(opacityControl.value);
  document.getElementById('chk-wind').addEventListener('change', (e) => {
    mapCtrl.setWindParticlesVisible(e.target.checked);
  });
  document.getElementById('chk-infrared').addEventListener('change', (e) => {
    mapCtrl.setInfraredLayer(e.target.checked);
  });
  document.getElementById('chk-lightning').addEventListener('change', (e) => {
    const lightningPanel = document.getElementById('lightning-frame-panel');
    lightningPanel.hidden = !e.target.checked;
    if (e.target.checked) {
      severePanel.hidden = true;
      severeToggle.checked = false;
    }
  });
  const severeToggle = document.getElementById('chk-severe');
  const severePanel = document.getElementById('severe-frame-panel');
  severeToggle.addEventListener('change', (e) => {
    severePanel.hidden = !e.target.checked;
    if (e.target.checked) {
      document.getElementById('lightning-frame-panel').hidden = true;
      document.getElementById('chk-lightning').checked = false;
    }
  });
  document.getElementById('btn-close-severe').addEventListener('click', () => {
    severePanel.hidden = true;
    severeToggle.checked = false;
  });
  document.getElementById('btn-close-lightning').addEventListener('click', () => {
    document.getElementById('lightning-frame-panel').hidden = true;
    document.getElementById('chk-lightning').checked = false;
  });
  document.getElementById('chk-stations').addEventListener('change', (e) => {
    mapCtrl.setLayerVisibility('stations-layer', e.target.checked);
  });
  document.getElementById('chk-beaches').addEventListener('change', (e) => {
    mapCtrl.setLayerVisibility('beaches-layer', e.target.checked);
  });
  document.getElementById('chk-quakes').addEventListener('change', (e) => {
    mapCtrl.setLayerVisibility('earthquakes-layer', e.target.checked);
  });
  document.getElementById('chk-webcams').addEventListener('change', (e) => {
    mapCtrl.setLayerVisibility('webcams-layer', e.target.checked);
  });
  document.getElementById('chk-microzones').addEventListener('change', (e) => {
    mapCtrl.setLayerVisibility('microzones-layer', e.target.checked);
  });
  document.getElementById('chk-radar').addEventListener('change', async (e) => {
    if (e.target.checked) {
      const rv = await fetchRainViewerLatest();
      if (rv?.tileUrl) {
        mapCtrl.setRadarLayer(rv.tileUrl, true);
      } else {
        e.target.checked = false;
        alert('Radar RainViewer temporaneamente non raggiungibile.');
      }
    } else {
      mapCtrl.setLayerVisibility('rainviewer-layer', false);
    }
  });

  els.timeSlider.addEventListener('input', (e) => {
    state.timeIndex = Number(e.target.value);
    updateTimeDisplay();
    scheduleRefresh(mapCtrl);
  });

  els.playBtn.addEventListener('click', () => {
    if (state.times.length <= 1) return;
    state.playing = !state.playing;
    els.playBtn.textContent = state.playing ? '⏸' : '▶';
    if (state.playing) {
      state.playTimer = setInterval(() => {
        state.timeIndex = (state.timeIndex + 1) % state.times.length;
        els.timeSlider.value = String(state.timeIndex);
        updateTimeDisplay();
        scheduleRefresh(mapCtrl);
      }, 900);
    } else {
      clearInterval(state.playTimer);
    }
  });
}

bootstrap().catch((err) => {
  console.error(err);
  els.statusBadge.textContent = 'Errore avvio';
  els.statusBadge.className = 'pill danger';
});
