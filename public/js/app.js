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
  sampleMarineAtPoint,
  computeBeachShelterIndex,
  computeSardiniaIndices,
  analyzeMultiModelSpread,
  generateMicrozoneBulletins
} from './meteo-engine.js';
import { MapController } from './map-controller.js';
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
  stations: null,
  microzones: null,
  beaches: null,
  webcams: [],
  earthquakes: { source: 'Caricamento...', geojson: { type: 'FeatureCollection', features: [] } },
  playing: false,
  playTimer: null
};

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

function safeHttpUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '#';
  } catch {
    return '#';
  }
}

function setStatusBadge(source) {
  const labels = {
    ci_multimodel_snapshot: ['Snapshot 14g Triangolato (0 €)', 'good'],
    live: ['Live Multi-Modello 14g (0 €)', 'good'],
    cache: ['Cache Locale 14g (0 €)', 'info'],
    rate_limited_fallback: ['Rate-Limit Guard · Fallback', 'warn'],
    stale_cache_cooldown: ['Cooldown · Cache', 'warn'],
    offline_cache: ['Offline · Cache', 'warn'],
    fallback_snapshot: ['Snapshot Statico Offline', 'warn']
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

function initTimelineFromGrid(grid) {
  const times = grid?.[0]?.hourly?.time;
  if (Array.isArray(times) && times.length > 0) {
    state.times = times;
    const nowMs = Date.now();
    let bestIdx = 0;
    let bestDiff = Infinity;
    times.forEach((t, idx) => {
      const ms = Date.parse(t);
      if (!Number.isNaN(ms) && Math.abs(ms - nowMs) < bestDiff) {
        bestDiff = Math.abs(ms - nowMs);
        bestIdx = idx;
      }
    });
    state.timeIndex = bestIdx;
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
  const slotMs = Date.parse(label);
  if (!Number.isNaN(slotMs)) {
    const diffH = (slotMs - Date.now()) / 3600000;
    if (diffH < -1.5) els.timeTag.textContent = 'Storico';
    else if (diffH > 168) els.timeTag.textContent = `Sett. 2 (+${Math.round(diffH / 24)}g)`;
    else if (diffH > 1.5) els.timeTag.textContent = `Prev. (+${Math.round(diffH / 24)}g)`;
    else els.timeTag.textContent = 'Adesso';
  }
}

function computeScoredBeaches() {
  if (!state.beaches?.features) return [];
  return state.beaches.features.map((feat) => {
    const [lon, lat] = feat.geometry.coordinates;
    const weather = sampleGridAtPoint(state.grid, lat, lon, state.timeIndex, state.triangulationMode);
    const marine = sampleMarineAtPoint(state.marine, lat, lon, state.timeIndex, state.times[state.timeIndex]);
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

  const scoredBeaches = computeScoredBeaches();
  mapCtrl.upsertGeoJsonLayers({
    stations: state.stations,
    microzones: state.microzones,
    beaches: state.beaches,
    webcams: state.webcams,
    earthquakes: state.earthquakes.geojson
  });

  const indices = computeSardiniaIndices(state.grid, state.timeIndex, state.triangulationMode);
  const bulletins = generateMicrozoneBulletins(state.microzones, state.grid, state.timeIndex, state.triangulationMode);

  renderIndicesAndBulletins(els.tabPanels.bulletins, indices, bulletins, (lon, lat, name) => {
    mapCtrl.flyToPoint(lon, lat, 10);
    inspectCoordinates(lat, lon, name, 'Micro-zona Sardegna');
  });

  renderBeachesList(els.tabPanels.beaches, scoredBeaches, (beach) => {
    mapCtrl.flyToPoint(beach.lon, beach.lat, 12);
    switchTab('inspector');
    renderPointInspector(els.tabPanels.inspector, {
      title: beach.name,
      subtitle: `Spiaggia · ${beach.area}`,
      lat: beach.lat,
      lon: beach.lon,
      weather: beach.weather,
      marine: beach.marine,
      shelter: beach.shelter
    });
  });

  renderEarthquakesList(els.tabPanels.quakes, state.earthquakes, (feat) => {
    const [lon, lat] = feat.geometry.coordinates;
    const p = feat.properties;
    mapCtrl.flyToPoint(lon, lat, 9);
    switchTab('inspector');
    renderPointInspector(els.tabPanels.inspector, {
      title: `Terremoto M ${p.mag}`,
      subtitle: `${p.place} · Profondità ${p.depthKm} km`,
      lat,
      lon,
      weather: null,
      marine: null,
      extraHtml: `<p class="small">Distanza dalla Sardegna: <strong>${p.distSardegnaKm} km</strong> · ${p.depthLabel} · ${p.tsunamiWatch ? '⚠️ Monitorare avvisi maremoto' : 'Nessun rischio maremoto'}</p>`
    });
  });

  renderWebcamsList(els.tabPanels.webcams, state.webcams, (lon, lat) => {
    mapCtrl.flyToPoint(lon, lat, 11.5);
  });
}

async function inspectCoordinates(lat, lon, title = 'Punto selezionato', subtitle = 'Triangolazione 14 giorni') {
  switchTab('inspector');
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
  if (mmRes?.data) {
    const selectedTime = state.times[state.timeIndex];
    const ptTimes = mmRes.data.hourly?.time || [];
    const ptIdx = selectedTime ? Math.max(0, ptTimes.findIndex((t) => t.slice(0, 13) === selectedTime.slice(0, 13))) : 0;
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
        renderPointInspector(els.tabPanels.inspector, {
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
        renderPointInspector(els.tabPanels.inspector, {
          title: p.name,
          subtitle: `Spiaggia · ${p.area}`,
          lat,
          lon,
          weather,
          marine,
          shelter
        });
      } else if (feature.layer.id === 'webcams-layer') {
        const camUrl = safeHttpUrl(p.source_url);
        switchTab('inspector');
        renderPointInspector(els.tabPanels.inspector, {
          title: p.name,
          subtitle: `Webcam · ${p.area}`,
          lat,
          lon,
          weather: sampleGridAtPoint(state.grid, lat, lon, state.timeIndex, state.triangulationMode),
          extraHtml: `<p><a class="btn-mini link" href="${camUrl}" target="_blank" rel="noopener noreferrer">Apri webcam live esterna ↗</a></p>`
        });
      } else {
        inspectCoordinates(lat, lon, p.name || 'Stazione', p.provider || 'Punto Sardegna');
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
    setStatusBadge(gridRes.source);
  } else {
    fallbackSnapshot = await fetchLocalFallbackSnapshot();
    state.grid = fallbackSnapshot?.sample_wind_field || [];
    setStatusBadge('fallback_snapshot');
  }

  if (marineRes.marine) {
    state.marine = marineRes.marine;
  } else {
    if (!fallbackSnapshot) fallbackSnapshot = await fetchLocalFallbackSnapshot();
    state.marine = fallbackSnapshot?.sample_wind_field || null;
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
    refreshComputedViews(mapCtrl);
  });

  document.getElementById('btn-scope-sardegna').addEventListener('click', async () => {
    state.scope = 'sardegna';
    document.getElementById('btn-scope-sardegna').classList.add('active');
    document.getElementById('btn-scope-europa').classList.remove('active');
    mapCtrl.setView('sardegna');
    const [res, mRes] = await Promise.all([fetchGridField('sardegna'), fetchMarineGrid('sardegna')]);
    if (res.grid) {
      state.grid = res.grid;
      setStatusBadge(res.source);
      initTimelineFromGrid(state.grid);
    }
    if (mRes.marine) state.marine = mRes.marine;
    refreshComputedViews(mapCtrl);
  });

  document.getElementById('btn-scope-europa').addEventListener('click', async () => {
    state.scope = 'europa';
    document.getElementById('btn-scope-europa').classList.add('active');
    document.getElementById('btn-scope-sardegna').classList.remove('active');
    mapCtrl.setView('europa');
    const [res, mRes] = await Promise.all([fetchGridField('europa'), fetchMarineGrid('europa')]);
    if (res.grid) {
      state.grid = res.grid;
      setStatusBadge(res.source);
      initTimelineFromGrid(state.grid);
    }
    if (mRes.marine) state.marine = mRes.marine;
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
    document.getElementById('lightning-frame-panel').hidden = !e.target.checked;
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
    refreshComputedViews(mapCtrl);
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
        refreshComputedViews(mapCtrl);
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
