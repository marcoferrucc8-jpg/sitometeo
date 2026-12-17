import { CONFIG } from './config.js';
import { WindParticleLayer } from './wind-particles.js';
import { HeatmapLayer } from './heatmap-layer.js';

/**
 * Controller mappa MapLibre GL JS con basemap 100% gratuite (senza API key),
 * supporto switch stile vettoriale/satellitare con ripristino automatico dei layer,
 * overzoom RainViewer/NASA GIBS e layer sismico INGV.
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

    // Stato persistente dei layer custom per ripristino dopo setStyle()
    this.geoData = {};
    this.layerVis = {
      'stations-layer': true,
      'beaches-layer': true,
      'webcams-layer': true,
      'microzones-layer': false,
      'earthquakes-layer': true,
      'rainviewer-layer': false,
      'infrared-layer': false
    };
    this.radarUrl = null;
    this.hoverBound = false;
  }

  getBasemapStyle(key) {
    const base = CONFIG.basemaps[key] || CONFIG.basemaps.dark;
    if (base.type === 'style') {
      return base.styleUrl;
    }

    const sources = {
      basemap: {
        type: 'raster',
        tiles: base.tiles,
        tileSize: 256,
        maxzoom: base.maxzoom || 14,
        attribution: base.attribution
      }
    };
    const layers = [
      {
        id: 'basemap-layer',
        type: 'raster',
        source: 'basemap',
        minzoom: 0,
        maxzoom: 20
      }
    ];

    if (base.labelsTiles) {
      sources['basemap-labels'] = {
        type: 'raster',
        tiles: base.labelsTiles,
        tileSize: 256,
        maxzoom: 16
      };
      layers.push({
        id: 'basemap-labels-layer',
        type: 'raster',
        source: 'basemap-labels',
        minzoom: 0,
        maxzoom: 20
      });
    }

    return { version: 8, sources, layers };
  }

  init() {
    if (typeof window.maplibregl === 'undefined') {
      throw new Error('MapLibre GL JS non caricato');
    }

    this.map = new window.maplibregl.Map({
      container: this.containerId,
      style: this.getBasemapStyle(this.currentBasemap),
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

    this.map.on('movestart', () => this.windLayer.clear());
    this.map.on('move', () => this.heatmapLayer.render());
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
      const featureLayers = [
        'earthquakes-layer',
        'stations-layer',
        'beaches-layer',
        'webcams-layer',
        'microzones-layer'
      ].filter((id) => this.map.getLayer(id));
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
    this.map.once('style.load', () => {
      this.reapplyAllCustomLayers();
    });
    // Replacing a vector style with the custom raster style can fail during
    // MapLibre's incremental style diff; force a clean style reload instead.
    this.map.setStyle(this.getBasemapStyle(key), { diff: false });
  }

  reapplyAllCustomLayers() {
    if (this.radarUrl) {
      this.setRadarLayer(this.radarUrl, this.layerVis['rainviewer-layer']);
    }
    this.setInfraredLayer(this.layerVis['infrared-layer']);
    this.upsertGeoJsonLayers(this.geoData);
  }

  upsertGeoJsonLayers({ stations, microzones, beaches, webcams, earthquakes }) {
    this.geoData = {
      stations: stations ?? this.geoData.stations,
      microzones: microzones ?? this.geoData.microzones,
      beaches: beaches ?? this.geoData.beaches,
      webcams: webcams ?? this.geoData.webcams,
      earthquakes: earthquakes ?? this.geoData.earthquakes
    };

    if (!this.map || !this.map.isStyleLoaded()) return;

    if (this.geoData.microzones) {
      this.ensureSource('microzones', this.geoData.microzones);
      if (!this.map.getLayer('microzones-layer')) {
        this.map.addLayer({
          id: 'microzones-layer',
          type: 'circle',
          source: 'microzones',
          layout: { visibility: this.layerVis['microzones-layer'] ? 'visible' : 'none' },
          paint: {
            'circle-radius': 10,
            'circle-color': 'rgba(56, 189, 248, 0.25)',
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#38bdf8'
          }
        });
      }
    }

    if (this.geoData.stations) {
      this.ensureSource('stations', this.geoData.stations);
      if (!this.map.getLayer('stations-layer')) {
        this.map.addLayer({
          id: 'stations-layer',
          type: 'circle',
          source: 'stations',
          layout: { visibility: this.layerVis['stations-layer'] ? 'visible' : 'none' },
          paint: {
            'circle-radius': 5.5,
            'circle-color': '#38bdf8',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#0b1220'
          }
        });
      }
    }

    if (this.geoData.beaches) {
      this.ensureSource('beaches', this.geoData.beaches);
      if (!this.map.getLayer('beaches-layer')) {
        this.map.addLayer({
          id: 'beaches-layer',
          type: 'circle',
          source: 'beaches',
          layout: { visibility: this.layerVis['beaches-layer'] ? 'visible' : 'none' },
          paint: {
            'circle-radius': 6.5,
            'circle-color': [
              'case',
              ['<', ['coalesce', ['get', 'shelter_score'], -1], 0], '#94a3b8',
              ['>=', ['coalesce', ['get', 'shelter_score'], -1], 70], '#22c55e',
              ['>=', ['coalesce', ['get', 'shelter_score'], 70], 45], '#f59e0b',
              '#ef4444'
            ],
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff'
          }
        });
      }
    }

    if (this.geoData.webcams) {
      const camGeoJson = {
        type: 'FeatureCollection',
        features: this.geoData.webcams.map((c) => ({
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
          layout: { visibility: this.layerVis['webcams-layer'] ? 'visible' : 'none' },
          paint: {
            'circle-radius': 5.5,
            'circle-color': '#a855f7',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#f8fafc'
          }
        });
      }
    }

    if (this.geoData.earthquakes) {
      this.ensureSource('earthquakes', this.geoData.earthquakes);
      if (!this.map.getLayer('earthquakes-layer')) {
        this.map.addLayer({
          id: 'earthquakes-layer',
          type: 'circle',
          source: 'earthquakes',
          layout: { visibility: this.layerVis['earthquakes-layer'] ? 'visible' : 'none' },
          paint: {
            'circle-radius': ['+', 5, ['*', ['coalesce', ['get', 'mag'], 2], 2.2]],
            'circle-color': [
              'case',
              ['>=', ['coalesce', ['get', 'mag'], 2], 4.5], 'rgba(239, 68, 68, 0.85)',
              ['>=', ['coalesce', ['get', 'mag'], 2], 3.2], 'rgba(249, 115, 22, 0.82)',
              'rgba(250, 204, 21, 0.78)'
            ],
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff'
          }
        });
      }
    }

    if (!this.hoverBound) {
      this.hoverBound = true;
      for (const lyr of ['stations-layer', 'beaches-layer', 'webcams-layer', 'microzones-layer', 'earthquakes-layer']) {
        this.map.on('mouseenter', lyr, () => { this.map.getCanvas().style.cursor = 'pointer'; });
        this.map.on('mouseleave', lyr, () => { this.map.getCanvas().style.cursor = ''; });
      }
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
    this.layerVis[layerId] = visible;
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

  setOverlayIntensity(value) {
    this.heatmapLayer?.setIntensity(value);
    if (this.map?.getLayer('rainviewer-layer')) {
      this.map.setPaintProperty('rainviewer-layer', 'raster-opacity', Math.max(0.35, Math.min(1, Number(value) / 120)));
    }
  }

  setRadarLayer(tileUrl, visible) {
    this.layerVis['rainviewer-layer'] = visible;
    if (tileUrl) this.radarUrl = tileUrl;
    if (!this.map || !this.radarUrl) return;

    if (!this.map.getSource('rainviewer')) {
      this.map.addSource('rainviewer', {
        type: 'raster',
        tiles: [this.radarUrl],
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

  /**
   * Mappa Infrarossi Nubi gratuita NASA GIBS (nessuna API key, overzoom fino a z20)
   */
  setInfraredLayer(visible) {
    this.layerVis['infrared-layer'] = visible;
    if (!this.map) return;

    if (!this.map.getSource('nasa-infrared')) {
      this.map.addSource('nasa-infrared', {
        type: 'raster',
        tiles: [CONFIG.apis.nasaGibsInfraredDay],
        tileSize: 256,
        maxzoom: CONFIG.gibsMaxZoom,
        attribution: 'NASA GIBS / VIIRS Infrared'
      });
      this.map.addLayer({
        id: 'infrared-layer',
        type: 'raster',
        source: 'nasa-infrared',
        minzoom: 0,
        maxzoom: 20,
        paint: { 'raster-opacity': 0.62, 'raster-contrast': 0.25 },
        layout: { visibility: visible ? 'visible' : 'none' }
      });
    } else {
      this.setLayerVisibility('infrared-layer', visible);
    }
  }

  updateWeatherData({ grid, marine, timeIndex, mode, triangulationMode, selectedTime }) {
    this.heatmapLayer?.setData({ grid, marine, timeIndex, mode, triangulationMode, selectedTime });
    this.windLayer?.setData(grid, timeIndex, mode, triangulationMode);
  }

  flyToPoint(lon, lat, zoom = 10) {
    this.map?.flyTo({ center: [lon, lat], zoom, duration: 800 });
  }
}
