/**
 * Configurazione centrale Zero-Cost per il portale meteorologico della Sardegna.
 * Tutti gli endpoint usati sono gratuiti (uso non commerciale) e non richiedono
 * carte di credito, server backend o chiavi a consumo.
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
    rainViewerMaps: 'https://api.rainviewer.com/public/weather-maps.json'
  },

  // RainViewer free public tier si ferma a zoom 7: impostando maxzoom=7 su MapLibre
  // il browser attiva l'overzoom automatico e il radar non scompare mai zoomando.
  rainViewerMaxZoom: 7,

  // Basemap gratuite con maxzoom sicuro per evitare "This zoom isn't available"
  basemaps: {
    dark: {
      id: 'dark',
      label: 'Scuro Meteo (Carto)',
      maxzoom: 14,
      tiles: [
        'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
        'https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
        'https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png'
      ],
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
    },
    terrain: {
      id: 'terrain',
      label: 'Orografico (OpenTopoMap)',
      maxzoom: 14,
      tiles: [
        'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
        'https://b.tile.opentopomap.org/{z}/{x}/{y}.png'
      ],
      attribution: '&copy; OpenStreetMap, SRTM | Map style: &copy; OpenTopoMap (CC-BY-SA)'
    }
  },

  // Livelli grafici stile Windy selezionabili sulla mappa
  weatherLayers: [
    {
      id: 'wind',
      label: 'Vento & Particelle',
      short: 'Vento',
      unit: 'km/h',
      description: 'Velocità del vento a 10m + flusso particellare animato 60 FPS',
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
      label: 'Temporali & Supercelle (PRETEMP)',
      short: 'Supercelle',
      unit: 'Liv. 0-3',
      description: 'Indice convettivo triangolato (CAPE + Shear 500hPa + Lifted Index)',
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
      label: 'Cicloni, Medicanes & Uragani',
      short: 'Cicloni',
      unit: 'hPa / km/h',
      description: 'Minimi barici MSLP, isobare, vorticità ciclonica e raffiche violente',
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
      id: 'gusts',
      label: 'Raffiche & Downburst',
      short: 'Raffiche',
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
      unit: '°C',
      description: 'Temperatura aria a 2 metri con evidenziazione ondate di calore/gelo',
      legend: [
        ['0°C', '#3b82f6'],
        ['10°C', '#06b6d4'],
        ['20°C', '#22c55e'],
        ['30°C', '#f97316'],
        ['38°C', '#ef4444'],
        ['44°C+', '#ffffff']
      ]
    },
    {
      id: 'waves',
      label: 'Onde & Stato Mare',
      short: 'Onde',
      unit: 'm',
      description: 'Altezza significativa del moto ondoso sulle coste',
      legend: [
        ['0.3 m', '#0284c7'],
        ['1.0 m', '#14b8a6'],
        ['2.0 m', '#facc15'],
        ['3.5 m', '#ef4444'],
        ['5.0+ m', '#ffffff']
      ]
    }
  ],

  triangulationModes: [
    { id: 'consensus', label: 'Consenso (ECMWF+ICON+GFS)' },
    { id: 'worst_case', label: 'Worst-Case (Picchi Estremi)' },
    { id: 'ecmwf', label: 'Solo ECMWF IFS' },
    { id: 'icon', label: 'Solo ICON DWD' },
    { id: 'gfs', label: 'Solo GFS NOAA' }
  ],

  cache: {
    ttlMinutes: 30,
    rateLimitCooldownMinutes: 15,
    storagePrefix: 'smz_v2_'
  },

  // Orizzonte temporale: 3 giorni passati + 14 giorni futuri (triangolazione 2 settimane)
  timeline: {
    pastDays: 3,
    forecastDays: 14
  }
};
