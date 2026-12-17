import { CONFIG } from './config.js';
import { WindParticleLayer } from './wind-particles.js';
import { HeatmapLayer } from './heatmap-layer.js';

/**
 * Controller mappa MapLibre GL JS con fix overzoom su basemap e RainViewer,
 * layer grafico continuo stile Windy e particelle vento 60 FPS.
 */
export class MapController {
  constructor({ containerId, heatmapCanvasId, windCanvasId, onFeatureClick, onMapClick }) {
    this.containerId = containerId;
    this.heatmapCanvasId = heatmapCanvasId;
    this.windCanvasId = windCanvasId;
    this.onFeatureClick = onFeatureClick;
    this.onMapClick = onMapClick;
    this.map = null;
    this.windLayer = null;
    this.heatmapLayer = null;
    this.currentBasemap = 'dark';
    this.radarVisible = false;
  }

  init() {
    if (typeof window.maplibregl === 'undefined') {
      throw new Error('MapLibre GL JS non caricato');
    }

    const base = CONFIG.basemaps[this.currentBasemap];
    this.map = new window.maplibregl.Map({
      container: this.containerId,
      style: {
        version: 8,
        sources: {
          basemap: {
            type: 'raster',
            tiles: base.tiles,
            tileSize: 256,
            maxzoom: base.maxzoom || 14,
            attribution: base.attribution
          }
        },
        layers: [
          {
            id: 'basemap-layer',
            type: 'raster',
            source: 'basemap',
            minzoom: 0,
            maxzoom: 20
          }
        ]
      },
      center: CONFIG.views.sardegna.center,
      zoom: CONFIG.views.sardegna.zoom,
      pitch: CONFIG.views.sardegna.pitch,
      maxZoom: 16
    });

    this.map.addControl(new window.maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    this.map.addControl(new window.maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left');

    const heatmapCanvas = document.getElementById(this.heatmapCanvasId);
    const windCanvas = document.getElementById(this.windCanvasId);
    this.heatmapLayer = new HeatmapLayer(heatmapCanvas, this.map);
    this.windLayer = new WindParticleLayer(windCanvas, this.map);

    this.map.on('movestart', () => {
      this.windLayer.clear();
    });
    this.map.on('move', () => {
      this.heatmapLayer.render();
    });
    this.map.on('moveend', () => {
      this.heatmapLayer.render();
      this.windLayer.rebuildScreenField();
    });
    this.map.on('resize', () => {
      this.heatmapLayer.resize();
      this.heatmapLayer.render();
      this.windLayer.resize();
      this.windLayer.rebuildScreenField();
    });

    this.map.on('click', (e) => {
      const featureLayers = ['stations-layer', 'beaches-layer', 'webcams-layer', 'microzones-layer']
        .filter((id) => this.map.getLayer(id));
      const features = featureLayers.length ? this.map.queryRenderedFeatures(e.point, { layers: featureLayers }) : [];
      if (features.length > 0) {
        this.onFeatureClick?.(features[0]);
      } else {
        this.onMapClick?.(e.lngLat.lat, e.lngLat.lng);
      }
    });

    return new Promise((resolve) => {
      this.map.on('load', () => {
        this.windLayer.start();
        resolve(this.map);
      });
    });
  }

  setView(scope) {
    const view = CONFIG.views[scope] || CONFIG.views.sardegna;
    this.map.flyTo({
      center: view.center,
      zoom: view.zoom,
      pitch: view.pitch,
      bearing: view.bearing,
      duration: 900
    });
  }

  setBasemap(key) {
    if (!CONFIG.basemaps[key] || !this.map) return;
    this.currentBasemap = key;
    const base = CONFIG.basemaps[key];
    const src = this.map.getSource('basemap');
    if (src && typeof src.setTiles === 'function') {
      src.setTiles(base.tiles);
    }
  }

  upsertGeoJsonLayers({ stations, microzones, beaches, webcams }) {
    if (!this.map) return;

    if (microzones) {
      this.ensureSource('microzones', microzones);
      if (!this.map.getLayer('microzones-layer')) {
        this.map.addLayer({
          id: 'microzones-layer',
          type: 'circle',
          source: 'microzones',
          layout: { visibility: 'none' },
          paint: {
            'circle-radius': 10,
            'circle-color': 'rgba(56, 189, 248, 0.28)',
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#38bdf8'
          }
        });
      }
    }

    if (stations) {
      this.ensureSource('stations', stations);
      if (!this.map.getLayer('stations-layer')) {
        this.map.addLayer({
          id: 'stations-layer',
          type: 'circle',
          source: 'stations',
          paint: {
            'circle-radius': 5.5,
            'circle-color': '#38bdf8',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#0b1220'
          }
        });
      }
    }

    if (beaches) {
      this.ensureSource('beaches', beaches);
      if (!this.map.getLayer('beaches-layer')) {
        this.map.addLayer({
          id: 'beaches-layer',
          type: 'circle',
          source: 'beaches',
          paint: {
            'circle-radius': 6.5,
            'circle-color': [
              'case',
              ['>=', ['coalesce', ['get', 'shelter_score'], 70], 70], '#22c55e',
              ['>=', ['coalesce', ['get', 'shelter_score'], 70], 45], '#f59e0b',
              '#ef4444'
            ],
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff'
          }
        });
      }
    }

    if (webcams) {
      const camGeoJson = {
        type: 'FeatureCollection',
        features: webcams.map((c) => ({
          type: 'Feature',
          properties: { ...c, featureType: 'webcam' },
          geometry: { type: 'Point', coordinates: [c.lon, c.lat] }
        }))
      };
      this.ensureSource('webcams', camGeoJson);
      if (!this.map.getLayer('webcams-layer')) {
        this.map.addLayer({
          id: 'webcams-layer',
          type: 'circle',
          source: 'webcams',
          paint: {
            'circle-radius': 5.5,
            'circle-color': '#a855f7',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#f8fafc'
          }
        });
      }
    }

    for (const lyr of ['stations-layer', 'beaches-layer', 'webcams-layer', 'microzones-layer']) {
      this.map.on('mouseenter', lyr, () => { this.map.getCanvas().style.cursor = 'pointer'; });
      this.map.on('mouseleave', lyr, () => { this.map.getCanvas().style.cursor = ''; });
    }
  }

  ensureSource(id, data) {
    const existing = this.map.getSource(id);
    if (existing) {
      existing.setData(data);
    } else {
      this.map.addSource(id, { type: 'geojson', data });
    }
  }

  setLayerVisibility(layerId, visible) {
    if (!this.map || !this.map.getLayer(layerId)) return;
    this.map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
  }

  setWindParticlesVisible(visible) {
    const canvas = document.getElementById(this.windCanvasId);
    if (!canvas) return;
    canvas.style.display = visible ? 'block' : 'none';
    if (visible) this.windLayer.start();
    else {
      this.windLayer.stop();
      this.windLayer.clear();
    }
  }

  setHeatmapVisible(visible) {
    const canvas = document.getElementById(this.heatmapCanvasId);
    if (!canvas) return;
    canvas.style.display = visible ? 'block' : 'none';
    if (visible) this.heatmapLayer.render();
    else this.heatmapLayer.clear();
  }

  /**
   * Radar RainViewer con maxzoom=7 nativo e overzoom fino a z20 così non scompare mai zoomando.
   */
  setRadarLayer(tileUrl, visible) {
    if (!this.map) return;
    this.radarVisible = visible;
    if (!tileUrl) return;

    if (!this.map.getSource('rainviewer')) {
      this.map.addSource('rainviewer', {
        type: 'raster',
        tiles: [tileUrl],
        tileSize: 256,
        maxzoom: CONFIG.rainViewerMaxZoom
      });
      this.map.addLayer({
        id: 'rainviewer-layer',
        type: 'raster',
        source: 'rainviewer',
        minzoom: 0,
        maxzoom: 20,
        paint: { 'raster-opacity': 0.72 },
        layout: { visibility: visible ? 'visible' : 'none' }
      });
    } else {
      this.setLayerVisibility('rainviewer-layer', visible);
    }
  }

  updateWeatherData({ grid, marine, timeIndex, mode, triangulationMode }) {
    this.heatmapLayer?.setData({ grid, marine, timeIndex, mode, triangulationMode });
    this.windLayer?.setData(grid, timeIndex, mode, triangulationMode);
  }

  flyToPoint(lon, lat, zoom = 10) {
    this.map?.flyTo({ center: [lon, lat], zoom, duration: 800 });
  }
}
