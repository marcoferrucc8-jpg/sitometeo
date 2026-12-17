/**
 * Meteogramma grafico multi-modello 14 giorni su Canvas nativo (0 dipendenze esterne).
 * Mostra curve sovrapposte ECMWF IFS, ICON DWD e GFS NOAA per Temperatura (°C)
 * e barre di Precipitazione massima tra modelli (mm/h).
 */

export function renderMultiModelMeteogram(canvas, rawApiData) {
  if (!canvas || !rawApiData?.hourly?.time?.length) return;
  const ctx = canvas.getContext('2d');
  const h = rawApiData.hourly;
  const times = h.time;

  // Campioniamo ogni 3 ore per leggibilità su 14-16 giorni
  const step = Math.max(1, Math.floor(times.length / 110));
  const indices = [];
  for (let i = 0; i < times.length; i += step) indices.push(i);

  const w = canvas.clientWidth || 350;
  const height = 165;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.clearRect(0, 0, w, height);
  ctx.fillStyle = '#08101e';
  ctx.fillRect(0, 0, w, height);

  const padL = 30;
  const padR = 8;
  const padT = 18;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = height - padT - padB;

  const seriesDefs = [
    { key: 'ecmwf_ifs025', color: '#38bdf8', label: 'ECMWF' },
    { key: 'icon_seamless', color: '#facc15', label: 'ICON' },
    { key: 'gfs_seamless', color: '#f472b6', label: 'GFS' }
  ];

  let minT = Infinity;
  let maxT = -Infinity;
  let maxP = 2;

  for (const idx of indices) {
    for (const s of seriesDefs) {
      const tVal = h[`temperature_2m_${s.key}`]?.[idx];
      if (tVal !== null && tVal !== undefined) {
        if (tVal < minT) minT = tVal;
        if (tVal > maxT) maxT = tVal;
      }
      const pVal = h[`precipitation_${s.key}`]?.[idx];
      if (pVal !== null && pVal !== undefined && pVal > maxP) maxP = pVal;
    }
  }

  if (!Number.isFinite(minT)) {
    ctx.fillStyle = '#93a7c8';
    ctx.font = '11px sans-serif';
    ctx.fillText('Dati multi-modello non disponibili', 12, 30);
    return;
  }

  minT = Math.floor(minT - 2);
  maxT = Math.ceil(maxT + 2);
  const tSpan = Math.max(4, maxT - minT);

  // Griglia orizzontale
  ctx.strokeStyle = 'rgba(147, 167, 200, 0.14)';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#93a7c8';
  ctx.font = '10px sans-serif';

  for (let i = 0; i <= 3; i++) {
    const y = padT + (plotH * i) / 3;
    const tempVal = Math.round(maxT - (tSpan * i) / 3);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    ctx.fillText(`${tempVal}°`, 4, y + 3);
  }

  // Barre precipitazione (picco tra modelli)
  const barW = Math.max(1.5, plotW / indices.length - 1);
  indices.forEach((idx, pos) => {
    let pPeak = 0;
    for (const s of seriesDefs) {
      const v = h[`precipitation_${s.key}`]?.[idx] ?? 0;
      if (v > pPeak) pPeak = v;
    }
    if (pPeak > 0.05) {
      const bh = Math.min(plotH * 0.65, (pPeak / maxP) * (plotH * 0.6));
      const x = padL + (pos / Math.max(1, indices.length - 1)) * plotW;
      ctx.fillStyle = pPeak >= 10 ? 'rgba(239, 68, 68, 0.55)' : 'rgba(56, 189, 248, 0.42)';
      ctx.fillRect(x, padT + plotH - bh, barW, bh);
    }
  });

  // Curve Temperatura per modello
  for (const s of seriesDefs) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let started = false;

    indices.forEach((idx, pos) => {
      const val = h[`temperature_2m_${s.key}`]?.[idx];
      if (val === null || val === undefined) {
        started = false;
        return;
      }
      const x = padL + (pos / Math.max(1, indices.length - 1)) * plotW;
      const y = padT + ((maxT - val) / tSpan) * plotH;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
  }

  // Legenda e date asse X
  let lx = padL;
  ctx.font = '10px sans-serif';
  for (const s of seriesDefs) {
    ctx.fillStyle = s.color;
    ctx.fillRect(lx, 5, 10, 3);
    ctx.fillStyle = '#e6eefb';
    ctx.fillText(s.label, lx + 14, 10);
    lx += 62;
  }

  ctx.fillStyle = '#93a7c8';
  const ticks = [0, Math.floor(indices.length / 2), indices.length - 1];
  for (const ti of ticks) {
    const label = (times[indices[ti]] || '').slice(5, 10);
    const x = padL + (ti / Math.max(1, indices.length - 1)) * (plotW - 28);
    ctx.fillText(label, x, height - 6);
  }
}
