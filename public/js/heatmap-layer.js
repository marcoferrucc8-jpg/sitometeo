import { sampleGridAtPoint, sampleMarineAtPoint } from './meteo-engine.js';

/**
 * Layer grafico continuo stile Windy su Canvas sincronizzato con MapLibre GL JS.
 * Renderizza campi interpolati fluidi con scale colori ad alta dinamica
 * (dal blu -> verde -> giallo -> rosso -> magenta -> bianco -> nero per eventi estremi)
 * e isobare dinamiche in modalità Cicloni/Pressione.
 */

function lerpColor(c1, c2, t) {
  const clamped = Math.max(0, Math.min(1, t));
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * clamped),
    Math.round(c1[1] + (c2[1] - c1[1]) * clamped),
    Math.round(c1[2] + (c2[2] - c1[2]) * clamped),
    Math.round(c1[3] + (c2[3] - c1[3]) * clamped)
  ];
}

function sampleStops(val, stops) {
  if (val <= stops[0][0]) return stops[0][1];
  for (let i = 0; i < stops.length - 1; i++) {
    const [v0, c0] = stops[i];
    const [v1, c1] = stops[i + 1];
    if (val <= v1) {
      const t = (val - v0) / Math.max(1e-6, v1 - v0);
      return lerpColor(c0, c1, t);
    }
  }
  return stops[stops.length - 1][1];
}

const COLOR_RAMPS = {
  wind: [
    [0, [15, 23, 42, 40]],
    [15, [6, 182, 212, 110]],
    [35, [34, 197, 94, 145]],
    [60, [250, 204, 21, 170]],
    [85, [249, 115, 22, 195]],
    [110, [239, 68, 68, 215]],
    [140, [255, 255, 255, 230]]
  ],
  gusts: [
    [0, [15, 23, 42, 30]],
    [25, [2, 132, 199, 115]],
    [50, [16, 185, 129, 145]],
    [75, [245, 158, 11, 180]],
    [100, [239, 68, 68, 210]],
    [130, [255, 255, 255, 230]]
  ],
  // Precipitazioni: trasparente -> blu -> verde -> giallo -> arancione -> rosso -> magenta -> bianco -> nero
  precip: [
    [0.0, [0, 0, 0, 0]],
    [0.15, [37, 99, 235, 130]],
    [1.5, [34, 197, 94, 165]],
    [6.0, [234, 179, 8, 185]],
    [15.0, [239, 68, 68, 205]],
    [35.0, [217, 70, 239, 220]],
    [60.0, [255, 255, 255, 235]],
    [95.0, [9, 9, 11, 240]]
  ],
  // Temporali & Supercelle stile PRETEMP (Livelli 0 -> 3+)
  convective: [
    [0.0, [0, 0, 0, 0]],
    [0.35, [34, 197, 94, 115]],
    [1.0, [250, 204, 21, 165]],
    [1.8, [239, 68, 68, 195]],
    [2.5, [217, 70, 239, 220]],
    [3.1, [255, 255, 255, 235]]
  ],
  // Cicloni / Medicanes / Uragani (valore inverso rispetto a 1030 hPa + vento estremo)
  cyclone: [
    [955, [9, 9, 11, 230]],      // Minimo estremo uragano/medicane
    [972, [255, 255, 255, 215]],
    [988, [239, 68, 68, 195]],
    [1000, [245, 158, 11, 165]],
    [1012, [34, 197, 94, 115]],
    [1025, [14, 165, 233, 95]]
  ],
  temp: [
    [-5, [147, 51, 234, 150]],
    [5, [59, 130, 246, 145]],
    [15, [6, 182, 212, 135]],
    [23, [34, 197, 94, 140]],
    [31, [249, 115, 22, 175]],
    [38, [239, 68, 68, 205]],
    [45, [255, 255, 255, 225]]
  ],
  waves: [
    [0.0, [2, 132, 199, 60]],
    [0.8, [20, 184, 166, 130]],
    [1.8, [250, 204, 21, 170]],
    [3.2, [239, 68, 68, 205]],
    [5.0, [255, 255, 255, 230]]
  ]
};

export class HeatmapLayer {
  constructor(canvas, map) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.map = map;
    this.grid = null;
    this.marine = null;
    this.timeIndex = 0;
    this.mode = 'wind';
    this.triangulationMode = 'consensus';

    // Griglia a bassa risoluzione interpolata su offscreen canvas per 60 FPS senza lag
    this.cols = 48;
    this.rows = 36;
    this.offscreen = document.createElement('canvas');
    this.offscreen.width = this.cols;
    this.offscreen.height = this.rows;
    this.offCtx = this.offscreen.getContext('2d');

    this.resize();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));
    this.canvas.width = this.width;
    this.canvas.height = this.height;
  }

  setData({ grid, marine, timeIndex, mode, triangulationMode }) {
    this.grid = grid;
    this.marine = marine;
    this.timeIndex = timeIndex;
    this.mode = mode;
    this.triangulationMode = triangulationMode;
    this.render();
  }

  clear() {
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  render() {
    if (!this.grid || !this.map || this.width <= 1) return;

    const imgData = this.offCtx.createImageData(this.cols, this.rows);
    const data = imgData.data;
    const mslpMatrix = this.mode === 'cyclone' ? new Float32Array(this.cols * this.rows) : null;
    const ramp = COLOR_RAMPS[this.mode] || COLOR_RAMPS.wind;

    for (let r = 0; r < this.rows; r++) {
      const sy = (r / (this.rows - 1)) * this.height;
      for (let c = 0; c < this.cols; c++) {
        const sx = (c / (this.cols - 1)) * this.width;
        const lngLat = this.map.unproject([sx, sy]);

        let val = 0;
        if (this.mode === 'waves') {
          const m = sampleMarineAtPoint(this.marine, lngLat.lat, lngLat.lng, this.timeIndex);
          val = m?.waveHeightM ?? 0;
        } else {
          const s = sampleGridAtPoint(this.grid, lngLat.lat, lngLat.lng, this.timeIndex, this.triangulationMode);
          if (s) {
            if (this.mode === 'precip') val = s.precipMm;
            else if (this.mode === 'convective') val = s.convectiveLevel;
            else if (this.mode === 'cyclone') {
              // Combina minimo barico e penalità vento estremo per evidenziare Medicanes/Uragani
              const windBoost = s.windGustKmh > 75 ? (s.windGustKmh - 75) * 0.3 : 0;
              val = s.mslpHpa - windBoost;
              mslpMatrix[r * this.cols + c] = s.mslpHpa;
            } else if (this.mode === 'gusts') val = s.windGustKmh;
            else if (this.mode === 'temp') val = s.tempC;
            else val = s.windSpeedKmh;
          }
        }

        const rgba = sampleStops(val, ramp);
        const pIdx = (r * this.cols + c) * 4;
        data[pIdx] = rgba[0];
        data[pIdx + 1] = rgba[1];
        data[pIdx + 2] = rgba[2];
        data[pIdx + 3] = rgba[3];
      }
    }

    this.offCtx.putImageData(imgData, 0, 0);
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';
    this.ctx.drawImage(this.offscreen, 0, 0, this.width, this.height);

    // Disegna isobare semplificate in modalità Cicloni/Pressione
    if (this.mode === 'cyclone' && mslpMatrix) {
      this.drawIsobars(mslpMatrix);
    }
  }

  drawIsobars(mslpMatrix) {
    const levels = [970, 980, 990, 996, 1000, 1004, 1008, 1012, 1016, 1020, 1024];
    const cellW = this.width / (this.cols - 1);
    const cellH = this.height / (this.rows - 1);
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    this.ctx.lineWidth = 1.1;

    for (const lvl of levels) {
      this.ctx.beginPath();
      for (let r = 0; r < this.rows - 1; r++) {
        for (let c = 0; c < this.cols - 1; c++) {
          const v00 = mslpMatrix[r * this.cols + c];
          const v10 = mslpMatrix[r * this.cols + c + 1];
          const v01 = mslpMatrix[(r + 1) * this.cols + c];
          if ((v00 < lvl && v10 >= lvl) || (v00 >= lvl && v10 < lvl)) {
            const x = (c + 0.5) * cellW;
            const y = r * cellH;
            this.ctx.moveTo(x, y);
            this.ctx.lineTo(x, y + cellH * 0.7);
          }
          if ((v00 < lvl && v01 >= lvl) || (v00 >= lvl && v01 < lvl)) {
            const x = c * cellW;
            const y = (r + 0.5) * cellH;
            this.ctx.moveTo(x, y);
            this.ctx.lineTo(x + cellW * 0.7, y);
          }
        }
      }
      this.ctx.stroke();
    }
  }
}
