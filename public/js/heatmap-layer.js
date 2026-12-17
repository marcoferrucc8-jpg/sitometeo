import {
  preExtractGrid,
  preExtractMarineGrid,
  sampleExtractedGridAtPoint,
  sampleMarineAtPoint
} from './meteo-engine.js';

/**
 * Layer grafico continuo stile Windy su Canvas sincronizzato con MapLibre GL JS.
 * Include isobare dinamiche in modalità Cicloni e frecce direzione swell in modalità Onde.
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
    [0, [15, 23, 42, 0]],
    [15, [0, 190, 255, 190]],
    [35, [0, 245, 130, 220]],
    [60, [255, 230, 0, 235]],
    [85, [255, 105, 0, 245]],
    [110, [255, 25, 45, 250]],
    [140, [255, 255, 255, 255]]
  ],
  gusts: [
    [0, [15, 23, 42, 35]],
    [25, [2, 132, 199, 120]],
    [50, [16, 185, 129, 150]],
    [75, [245, 158, 11, 180]],
    [100, [239, 68, 68, 210]],
    [130, [255, 255, 255, 230]]
  ],
  precip: [
    [0.0, [0, 0, 0, 0]],
    [0.15, [0, 190, 255, 190]],
    [1.5, [20, 90, 255, 220]],
    [4.0, [0, 220, 100, 230]],
    [8.0, [255, 230, 0, 240]],
    [15.0, [255, 100, 0, 245]],
    [30.0, [255, 0, 50, 250]],
    [60.0, [240, 0, 255, 255]],
    [95.0, [255, 255, 255, 255]]
  ],
  convective: [
    [0.0, [0, 0, 0, 0]],
    [0.35, [34, 197, 94, 120]],
    [1.0, [250, 204, 21, 165]],
    [1.8, [239, 68, 68, 195]],
    [2.5, [217, 70, 239, 220]],
    [3.1, [255, 255, 255, 235]]
  ],
  cyclone: [
    [955, [9, 9, 11, 230]],
    [972, [255, 255, 255, 215]],
    [988, [239, 68, 68, 195]],
    [1000, [245, 158, 11, 165]],
    [1012, [34, 197, 94, 115]],
    [1025, [14, 165, 233, 95]]
  ],
  pressure: [
    [976, [124, 58, 237, 230]], [992, [37, 99, 235, 215]],
    [1004, [6, 182, 212, 195]], [1016, [34, 197, 94, 185]],
    [1024, [250, 204, 21, 205]], [1032, [239, 68, 68, 225]]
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
    [0.0, [2, 132, 199, 65]],
    [0.8, [20, 184, 166, 135]],
    [1.8, [250, 204, 21, 175]],
    [3.2, [239, 68, 68, 205]],
    [5.0, [255, 255, 255, 230]]
  ]
};

export class HeatmapLayer {
  constructor(canvas, map) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.map = map;
    this.extractedGrid = [];
    this.extractedMarine = [];
    this.mode = 'wind';
    this.intensity = 1.2;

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

  setData({ grid, marine, timeIndex, mode, triangulationMode, selectedTime }) {
    this.mode = mode;
    this.extractedGrid = preExtractGrid(grid, timeIndex, triangulationMode);
    this.extractedMarine = preExtractMarineGrid(marine, timeIndex, selectedTime);
    this.render();
  }

  setIntensity(value) {
    this.intensity = Math.max(0.5, Math.min(1.6, Number(value) / 100));
    this.render();
  }

  clear() {
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  render() {
    if (!this.extractedGrid.length || !this.map || this.width <= 1) return;

    const imgData = this.offCtx.createImageData(this.cols, this.rows);
    const data = imgData.data;
    const isPressure = this.mode === 'cyclone' || this.mode === 'pressure';
    const mslpMatrix = isPressure ? new Float32Array(this.cols * this.rows).fill(Number.NaN) : null;
    const ramp = COLOR_RAMPS[this.mode] || COLOR_RAMPS.wind;

    for (let r = 0; r < this.rows; r++) {
      const sy = (r / (this.rows - 1)) * this.height;
      for (let c = 0; c < this.cols; c++) {
        const sx = (c / (this.cols - 1)) * this.width;
        const lngLat = this.map.unproject([sx, sy]);

        let val = 0;
        let valid = false;
        if (this.mode === 'waves') {
          const m = sampleMarineAtPoint(this.extractedMarine, lngLat.lat, lngLat.lng);
          if (m) { val = m.waveHeightM; valid = true; }
        } else {
          const s = sampleExtractedGridAtPoint(this.extractedGrid, lngLat.lat, lngLat.lng);
          if (s) {
            valid = true;
            if (this.mode === 'precip') val = s.precipMm;
            else if (this.mode === 'convective') val = s.convectiveLevel;
            else if (isPressure) {
              val = s.mslpHpa;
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
        data[pIdx + 3] = valid ? Math.min(255, Math.round(rgba[3] * this.intensity)) : 0;
      }
    }

    this.offCtx.putImageData(imgData, 0, 0);
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';
    this.ctx.drawImage(this.offscreen, 0, 0, this.width, this.height);

    if (isPressure && mslpMatrix) {
      this.drawIsobars(mslpMatrix);
    } else if (this.mode === 'waves') {
      this.drawWaveArrows();
    }
  }

  drawWaveArrows() {
    if (!this.extractedMarine.length) return;
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    this.ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    this.ctx.lineWidth = 1.6;
    this.ctx.font = '600 10px Inter, sans-serif';

    for (const pt of this.extractedMarine) {
      const p = this.map.project([pt.lon, pt.lat]);
      if (p.x < 10 || p.x > this.width - 10 || p.y < 10 || p.y > this.height - 10) continue;

      // Direzione DI PROPAGAZIONE = direzione di provenienza + 180°
      const toRad = ((pt.waveDirDeg + 180) * Math.PI) / 180;
      const len = Math.min(24, 10 + pt.waveHeightM * 4);
      const dx = Math.sin(toRad) * len;
      const dy = -Math.cos(toRad) * len;

      this.ctx.beginPath();
      this.ctx.moveTo(p.x - dx * 0.4, p.y - dy * 0.4);
      this.ctx.lineTo(p.x + dx * 0.6, p.y + dy * 0.6);
      this.ctx.stroke();

      // Punta freccia
      const head = 5;
      const ang = Math.atan2(dy, dx);
      this.ctx.beginPath();
      this.ctx.moveTo(p.x + dx * 0.6, p.y + dy * 0.6);
      this.ctx.lineTo(p.x + dx * 0.6 - head * Math.cos(ang - 0.5), p.y + dy * 0.6 - head * Math.sin(ang - 0.5));
      this.ctx.lineTo(p.x + dx * 0.6 - head * Math.cos(ang + 0.5), p.y + dy * 0.6 - head * Math.sin(ang + 0.5));
      this.ctx.closePath();
      this.ctx.fill();

      this.ctx.fillText(`${pt.waveHeightM}m`, p.x + 7, p.y - 4);
    }
  }

  drawIsobars(mslpMatrix) {
    const levels = [976, 984, 992, 1000, 1004, 1008, 1012, 1016, 1020, 1024, 1032];
    const cellW = this.width / (this.cols - 1);
    const cellH = this.height / (this.rows - 1);
    this.ctx.font = '700 10px system-ui, sans-serif';
    this.ctx.lineWidth = 1.5;
    this.ctx.textAlign = 'center';
    for (const level of levels) {
      this.ctx.beginPath();
      this.ctx.strokeStyle = 'rgba(255,255,255,.82)';
      let labelPlaced = false;
      for (let r = 0; r < this.rows - 1; r++) {
        for (let c = 0; c < this.cols - 1; c++) {
          const x = c * cellW, y = r * cellH;
          const corners = [
            [x, y, mslpMatrix[r * this.cols + c]],
            [x + cellW, y, mslpMatrix[r * this.cols + c + 1]],
            [x + cellW, y + cellH, mslpMatrix[(r + 1) * this.cols + c + 1]],
            [x, y + cellH, mslpMatrix[(r + 1) * this.cols + c]]
          ];
          if (corners.some((p) => !Number.isFinite(p[2]))) continue;
          const cuts = [];
          for (let e = 0; e < 4; e++) {
            const a = corners[e], b = corners[(e + 1) % 4];
            if ((a[2] < level && b[2] >= level) || (a[2] >= level && b[2] < level)) {
              const t = (level - a[2]) / (b[2] - a[2]);
              cuts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
          }
          for (let i = 0; i + 1 < cuts.length; i += 2) {
            this.ctx.moveTo(...cuts[i]);
            this.ctx.lineTo(...cuts[i + 1]);
            if (!labelPlaced) {
              const mx = (cuts[i][0] + cuts[i + 1][0]) / 2;
              const my = (cuts[i][1] + cuts[i + 1][1]) / 2;
              this.ctx.save();
              this.ctx.lineWidth = 3;
              this.ctx.strokeStyle = 'rgba(0,0,0,.85)';
              this.ctx.strokeText(String(level), mx, my);
              this.ctx.lineWidth = 1;
              this.ctx.fillStyle = '#fff';
              this.ctx.fillText(String(level), mx, my);
              this.ctx.restore();
              labelPlaced = true;
            }
          }
        }
      }
      this.ctx.stroke();
    }
  }
}
