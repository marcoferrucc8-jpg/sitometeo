import { preExtractGrid, sampleExtractedGridAtPoint } from './meteo-engine.js';

/**
 * Motore di animazione particelle vento & campo scalare (60 FPS)
 * Sincronizzato con MapLibre GL JS tramite proiezione su griglia schermo
 * pre-calcolata ad ogni cambio vista o ora, evitando calcoli pesanti per-particella.
 */
export class WindParticleLayer {
  constructor(canvas, map) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.map = map;
    this.grid = null;
    this.extractedGrid = [];
    this.timeIndex = 0;
    this.mode = 'wind';
    this.triangulationMode = 'consensus';
    this.particles = [];
    this.particleCount = 1200;
    this.running = false;
    this.rafId = null;

    // Griglia schermo pre-campionata (cols x rows) per lookup O(1) a 60 FPS
    this.cols = 32;
    this.rows = 24;
    this.uField = new Float32Array(this.cols * this.rows);
    this.vField = new Float32Array(this.cols * this.rows);
    this.scalarField = new Float32Array(this.cols * this.rows);

    this.resize();
    this.initParticles();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));
    this.canvas.width = this.width * dpr;
    this.canvas.height = this.height * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  initParticles() {
    this.particles = [];
    for (let i = 0; i < this.particleCount; i++) {
      this.particles.push(this.randomParticle());
    }
  }

  randomParticle() {
    return {
      x: Math.random() * this.width,
      y: Math.random() * this.height,
      age: Math.floor(Math.random() * 80),
      maxAge: 55 + Math.floor(Math.random() * 55)
    };
  }

  setData(grid, timeIndex, mode = this.mode, triangulationMode = 'consensus') {
    this.grid = grid;
    this.timeIndex = timeIndex;
    this.mode = mode;
    this.triangulationMode = triangulationMode;
    this.extractedGrid = preExtractGrid(grid, timeIndex, triangulationMode);
    this.rebuildScreenField();
  }

  rebuildScreenField() {
    if (!this.extractedGrid.length || !this.map || this.width <= 1) return;

    for (let r = 0; r < this.rows; r++) {
      const sy = (r / (this.rows - 1)) * this.height;
      for (let c = 0; c < this.cols; c++) {
        const sx = (c / (this.cols - 1)) * this.width;
        const lngLat = this.map.unproject([sx, sy]);
        const s = sampleExtractedGridAtPoint(this.extractedGrid, lngLat.lat, lngLat.lng);
        const idx = r * this.cols + c;
        if (s) {
          this.uField[idx] = s.u;
          this.vField[idx] = s.v;
          if (this.mode === 'temp') this.scalarField[idx] = s.tempC;
          else if (this.mode === 'precip') this.scalarField[idx] = s.precipMm;
          else this.scalarField[idx] = s.windSpeedKmh;
        } else {
          this.uField[idx] = 0;
          this.vField[idx] = 0;
          this.scalarField[idx] = 0;
        }
      }
    }
  }

  sampleScreen(x, y) {
    const fx = Math.max(0, Math.min(this.cols - 1.001, (x / this.width) * (this.cols - 1)));
    const fy = Math.max(0, Math.min(this.rows - 1.001, (y / this.height) * (this.rows - 1)));
    const c0 = Math.floor(fx);
    const r0 = Math.floor(fy);
    const tx = fx - c0;
    const ty = fy - r0;

    const i00 = r0 * this.cols + c0;
    const i10 = i00 + 1;
    const i01 = i00 + this.cols;
    const i11 = i01 + 1;

    const u = (1 - tx) * (1 - ty) * this.uField[i00] + tx * (1 - ty) * this.uField[i10]
            + (1 - tx) * ty * this.uField[i01] + tx * ty * this.uField[i11];
    const v = (1 - tx) * (1 - ty) * this.vField[i00] + tx * (1 - ty) * this.vField[i10]
            + (1 - tx) * ty * this.vField[i01] + tx * ty * this.vField[i11];
    const val = (1 - tx) * (1 - ty) * this.scalarField[i00] + tx * (1 - ty) * this.scalarField[i10]
              + (1 - tx) * ty * this.scalarField[i01] + tx * ty * this.scalarField[i11];

    return { u, v, val };
  }

  speedToColor(speedKmh) {
    if (speedKmh < 12) return 'rgba(110, 231, 255, 0.72)';
    if (speedKmh < 25) return 'rgba(56, 217, 169, 0.82)';
    if (speedKmh < 40) return 'rgba(255, 212, 59, 0.88)';
    if (speedKmh < 60) return 'rgba(255, 146, 43, 0.92)';
    return 'rgba(255, 82, 82, 0.95)';
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.step();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
  }

  clear() {
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  step() {
    if (!this.grid) return;

    // Dissolvenza scia fluida senza costi di redraw completo
    this.ctx.globalCompositeOperation = 'destination-in';
    this.ctx.fillStyle = 'rgba(0, 0, 0, 0.88)';
    this.ctx.fillRect(0, 0, this.width, this.height);
    this.ctx.globalCompositeOperation = 'source-over';

    const zoomScale = Math.max(0.45, Math.min(1.6, (this.map.getZoom() || 7) / 8));
    this.ctx.lineWidth = 1.45;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (p.age >= p.maxAge || p.x < 0 || p.x > this.width || p.y < 0 || p.y > this.height) {
        this.particles[i] = this.randomParticle();
        continue;
      }

      const { u, v } = this.sampleScreen(p.x, p.y);
      const speed = Math.hypot(u, v);
      // In canvas Y cresce verso il basso, quindi -v
      const dx = (u / 18) * zoomScale;
      const dy = (-v / 18) * zoomScale;

      const nx = p.x + dx;
      const ny = p.y + dy;

      this.ctx.strokeStyle = this.speedToColor(speed);
      this.ctx.beginPath();
      this.ctx.moveTo(p.x, p.y);
      this.ctx.lineTo(nx, ny);
      this.ctx.stroke();

      p.x = nx;
      p.y = ny;
      p.age++;
    }
  }
}
