/**
 * Configurazione centrale Zero-Cost per il portale meteorologico della Sardegna.
 * Tutti gli endpoint usati sono gratuiti (uso non commerciale) e non richiedono
 * API key, carte di credito o server backend.
 */
export const CONFIG = {
  appName: 'SardegnaMeteo Zero',
  budgetEuroPerMonth: 0,
  nonCommercialOnly: true,

  views: {
    sardegna: {
      center: [9.05, 40.08],
      zoom: 7.4,
      pitch: 12,
      bearing: 0
    },
    europa: {
      center: [9.5, 44.5],
      zoom: 4.1,
      pitch: 0,
      bearing: 0
    }
  },

  apis: {
    openMeteoForecast: 'https://api.open-meteo.com/v1/forecast',
    openMeteoMarine: 'https://marine-api.open-meteo.com/v1/marine',
    rainViewerMaps: 'https://api.rainviewer.com/public/weather-maps.json',
    ingvEarthquakes: 'https://webservices.ingv.it/fdsnws/event/1/query',
    usgsEarthquakes: 'https://earthquake.usgs.gov/fdsnws/event/1/query',
    nasaGibsInfrared: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_Cloud_Top_Temp_Night/default/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png',
    nasaGibsInfraredDay: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_Brightness_Temp_BandI5_Day/default/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png'
  },

  // RainViewer free public tier si ferma a zoom 7 -> overzoom automatico fino a z20
  rainViewerMaxZoom: 7,
  gibsMaxZoom: 7,

  // Basemap 100% gratuite SENZA API KEY (OpenFreeMap vettoriale + Esri Satellite + OpenTopoMap)
  basemaps: {
    dark: {
      id: 'dark',
      type: 'style',
      label: 'Mappa Scura Meteo',
      subtitle: 'Vettoriale OpenFreeMap Dark (senza API key)',
      styleUrl: 'https://tiles.openfreemap.org/styles/dark',
      previewClass: 'preview-dark',
      attribution: '&copy; OpenFreeMap &copy; OpenStreetMap contributors'
    },
    satellite: {
      id: 'satellite',
      type: 'raster',
      label: 'Satellitare HD',
      subtitle: 'Immagini satellitari reali Esri World Imagery',
      maxzoom: 17,
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      ],
      labelsTiles: [
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
      ],
      previewClass: 'preview-sat',
      previewImg: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/6/24/33',
      attribution: 'Tiles &copy; Esri, Maxar, Earthstar Geographics'
    },
    terrain: {
      id: 'terrain',
      type: 'raster',
      label: 'Orografico & Rilievi',
      subtitle: 'Curve di livello e vallate (OpenTopoMap)',
      maxzoom: 14,
      tiles: [
        'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
        'https://b.tile.opentopomap.org/{z}/{x}/{y}.png'
      ],
      previewClass: 'preview-terrain',
      previewImg: 'https://a.tile.opentopomap.org/6/33/24.png',
      attribution: '&copy; OpenStreetMap, SRTM | &copy; OpenTopoMap (CC-BY-SA)'
    },
    liberty: {
      id: 'liberty',
      type: 'style',
      label: 'Stradale Chiara',
      subtitle: 'Mappa vettoriale dettagliata (OpenFreeMap)',
      styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
      previewClass: 'preview-street',
      attribution: '&copy; OpenFreeMap &copy; OpenStreetMap contributors'
    }
  },

  weatherLayers: [
    {
      id: 'wind',
      label: 'Vento & Particelle',
      short: 'Vento',
      icon: '💨',
      unit: 'km/h',
      description: 'Velocità vento a 10m + flusso particellare animato 60 FPS',
      legend: [
        ['0', '#1e3a8a'],
        ['20', '#06b6d4'],
        ['40', '#22c55e'],
        ['65', '#facc15'],
        ['90', '#f97316'],
        ['120+', '#ffffff']
      ]
    },
    {
      id: 'precip',
      label: 'Pioggia & Nubifragi',
      short: 'Pioggia',
      icon: '🌧️',
      unit: 'mm/h',
      description: 'Intensità precipitazioni: dal blu debole al rosso/bianco/nero estremo',
      legend: [
        ['0.2', '#2563eb'],
        ['2', '#22c55e'],
        ['8', '#eab308'],
        ['20', '#ef4444'],
        ['40', '#d946ef'],
        ['60', '#ffffff'],
        ['90+', '#09090b']
      ]
    },
    {
      id: 'convective',
      label: 'Convezione (stima del modello)',
      short: 'Convezione',
      icon: '⛈️',
      unit: 'Liv. 0-3',
      description: 'Indicatore sperimentale da CAPE, vento a 500 hPa, Lifted Index e pioggia; non è una previsione ufficiale PRETEMP',
      legend: [
        ['0 Base', '#22c55e'],
        ['1 Forte', '#facc15'],
        ['2 Severo', '#ef4444'],
        ['2.5 Supercella', '#d946ef'],
        ['3 Estremo', '#ffffff']
      ]
    },
    {
      id: 'cyclone',
      label: 'Cicloni, Medicanes & Isobare',
      short: 'Cicloni',
      icon: '🌀',
      unit: 'hPa / km/h',
      description: 'Minimi barici MSLP, isobare e raffiche violente',
      legend: [
        ['1025 hPa', '#0ea5e9'],
        ['1010', '#22c55e'],
        ['998', '#facc15'],
        ['985', '#ef4444'],
        ['970', '#ffffff'],
        ['<955', '#09090b']
      ]
    },
    {
      id: 'pressure',
      label: 'Pressione & Isobare',
      short: 'Pressione',
      icon: '〰️',
      unit: 'hPa',
      description: 'Pressione al livello del mare con isobare numerate',
      legend: [['980', '#7c3aed'], ['992', '#2563eb'], ['1004', '#06b6d4'], ['1016', '#22c55e'], ['1024', '#facc15'], ['1032', '#ef4444']]
    },
    {
      id: 'waves',
      label: 'Onde, Swell & Stato Mare',
      short: 'Onde',
      icon: '🌊',
      unit: 'm / s',
      description: 'Altezza significativa, direzione swell, periodo e scala Douglas',
      legend: [
        ['0.3 m', '#0284c7'],
        ['1.0 m', '#14b8a6'],
        ['2.0 m', '#facc15'],
        ['3.5 m', '#ef4444'],
        ['5.0+ m', '#ffffff']
      ]
    },
    {
      id: 'gusts',
      label: 'Raffiche & Downburst',
      short: 'Raffiche',
      icon: '🌬️',
      unit: 'km/h',
      description: 'Picchi di raffica previsti al suolo (confronto tra modelli)',
      legend: [
        ['20', '#0284c7'],
        ['45', '#10b981'],
        ['70', '#f59e0b'],
        ['95', '#ef4444'],
        ['120+', '#ffffff']
      ]
    },
    {
      id: 'temp',
      label: 'Temperatura & Calima',
      short: 'Temp',
      icon: '🌡️',
      unit: '°C',
      description: 'Temperatura aria a 2m con evidenziazione picchi di caldo o gelo',
      legend: [
        ['0°C', '#3b82f6'],
        ['10°C', '#06b6d4'],
        ['20°C', '#22c55e'],
        ['30°C', '#f97316'],
        ['38°C', '#ef4444'],
        ['44°C+', '#ffffff']
      ]
    }
  ],

  cache: {
    ttlMinutes: 30,
    rateLimitCooldownMinutes: 15,
    storagePrefix: 'smz_v3_'
  },

  timeline: {
    pastDays: 3,
    forecastDays: 14
  }
};
