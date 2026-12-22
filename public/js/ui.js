import { renderMultiModelMeteogram } from './charts.js';

/**
 * Rendering pannelli laterali, legenda grafica a barra continua,
 * meteogramma 14 giorni, quadro PRETEMP, onde dettagliate e terremoti INGV.
 */

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderLegend(container, layerConfig) {
  if (!container || !layerConfig) return;
  const gradientColors = layerConfig.legend.map(([, hex]) => hex).join(', ');
  const labelsHtml = layerConfig.legend
    .map(([lbl]) => `<span>${esc(lbl)}</span>`)
    .join('');

  container.innerHTML = `
    <div class="legend-title">
      <strong>${esc(layerConfig.icon || '')} ${esc(layerConfig.label)}</strong>
      <span class="muted small">${esc(layerConfig.unit)}</span>
    </div>
    <div class="legend-bar" style="background: linear-gradient(90deg, ${gradientColors});"></div>
    <div class="legend-labels">${labelsHtml}</div>
  `;
}

export function renderPointInspector(container, info) {
  if (!info) {
    container.innerHTML = '<p class="muted">Clicca un punto qualsiasi sulla mappa, una stazione, una spiaggia o un terremoto per vedere dati triangolati, onde, PRETEMP e meteogramma a 14 giorni.</p>';
    return;
  }

  const { title, subtitle, lat, lon, weather, marine, shelter, multiModel, rawMultiModel, extraHtml } = info;
  const rowsHtml = multiModel?.rows?.length
    ? `
      <div class="card">
        <div class="card-head">
          <strong>Triangolazione Modelli</strong>
          <span class="pill ${multiModel.confidence === 'Alta' ? 'good' : multiModel.confidence === 'Media' ? 'warn' : 'danger'}">
            Accordo: ${esc(multiModel.confidence)}
          </span>
        </div>
        <table class="mini-table">
          <thead>
            <tr><th>Modello</th><th>Temp</th><th>Vento</th><th>Pioggia</th><th>CAPE</th></tr>
          </thead>
          <tbody>
            ${multiModel.rows.map((r) => `
              <tr>
                <td>${esc(r.name)}</td>
                <td>${r.temp != null ? `${r.temp}°` : '—'}</td>
                <td>${r.wind != null ? `${r.wind}` : '—'}</td>
                <td>${r.precip != null ? `${r.precip}` : '—'}</td>
                <td>${r.cape != null ? `${Math.round(r.cape)}` : '—'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <p class="muted small">Spread: ΔT ${multiModel.tempSpread}°C · ΔVento ${multiModel.windSpread} km/h</p>
      </div>
    `
    : '';

  const meteogramHtml = rawMultiModel
    ? `
      <div class="card">
        <div class="card-head">
          <strong>Meteogramma 14 Giorni (ECMWF / ICON / GFS)</strong>
        </div>
        <canvas id="point-meteogram-canvas" style="width:100%;height:165px;border-radius:8px;"></canvas>
      </div>
    `
    : '';

  container.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div>
          <h3>${esc(title)}</h3>
          <p class="muted small">${esc(subtitle)} (${lat.toFixed(3)}, ${lon.toFixed(3)})</p>
        </div>
      </div>
      ${weather ? `
        <div class="kpi-grid">
          <div class="kpi"><span>Temperatura</span><strong>${weather.tempC}°C</strong></div>
          <div class="kpi"><span>Vento</span><strong>${weather.windCompass} ${weather.windSpeedKmh} km/h</strong></div>
          <div class="kpi"><span>Raffiche</span><strong>${weather.windGustKmh} km/h</strong></div>
          <div class="kpi"><span>Pressione</span><strong>${weather.mslpHpa} hPa</strong></div>
          <div class="kpi"><span>Pioggia</span><strong>${weather.precipMm} mm/h</strong></div>
          <div class="kpi"><span>Umidità</span><strong>${weather.rhPct != null ? `${weather.rhPct}%` : '—'}</strong></div>
          <div class="kpi"><span>Nuvolosità</span><strong>${weather.cloudPct != null ? `${weather.cloudPct}%` : '—'}</strong></div>
          <div class="kpi"><span>CAPE / Shear</span><strong>${weather.cape ?? 0} / ${weather.shearMs ?? 0} m/s</strong></div>
        </div>
        <p class="muted small data-provenance">Previsione del modello interpolata sul punto selezionato. Vento in km/h e precipitazione oraria in mm/h; non è una misura diretta della stazione.</p>
      ` : ''}
      ${marine ? `
        <div class="marine-box">
          <strong>🌊 Mare &amp; Onde (${esc(marine.douglas?.label || '')}):</strong><br/>
          Altezza totale: <strong>${marine.waveHeightM} m</strong> · Swell: ${marine.swellWaveM} m · Onda viva: ${marine.windWaveM} m<br/>
          Periodo: ${marine.wavePeriodS} s · Lunghezza d'onda: ~${marine.wavelengthM} m · Dir: ${esc(marine.waveCompass)} (${marine.waveDirDeg}°)
        </div>
      ` : ''}
      ${shelter ? `
        <div class="shelter-box">
          <span class="pill ${esc(shelter.badgeClass)}">Indice Riparabilità: ${shelter.score}/100 (${esc(shelter.status)})</span>
          <p class="muted small">${shelter.isOffshoreWind ? 'Vento da terra (offshore): mare più ordinato sottocosta.' : 'Vento orientato verso il settore della spiaggia.'}</p>
        </div>
      ` : ''}
      ${extraHtml || ''}
    </div>
    ${meteogramHtml}
    ${rowsHtml}
  `;

  if (rawMultiModel) {
    const canvas = container.querySelector('#point-meteogram-canvas');
    renderMultiModelMeteogram(canvas, rawMultiModel);
  }
}

export function renderIndicesAndBulletins(container, indices, bulletins, onSelectMicrozone) {
  const idxHtml = indices ? `
    <div class="card">
          <h4>Indici meteo e segnale convettivo</h4>
      <ul class="index-list">
        <li>
          <span>Indicatore convettivo sperimentale (non PRETEMP ufficiale)</span>
          <span class="pill ${esc(indices.pretemp.tone)}">${esc(indices.pretemp.label)}</span>
        </li>
        <li>
          <span>Cicloni / Medicanes / Minimi Barici</span>
          <span class="pill ${esc(indices.cyclone.tone)}">${esc(indices.cyclone.label)}</span>
        </li>
        <li>
          <span>Tendenza Settimana 2 (7–14 giorni)</span>
          <span class="pill ${esc(indices.week2.tone)}">${esc(indices.week2.summary)}</span>
        </li>
        <li>
          <span>Bocche di Bonifacio (Venturi)</span>
          <span class="pill ${indices.venturi.active ? 'warn' : 'good'}">${esc(indices.venturi.label)}</span>
        </li>
        <li>
          <span>Stau &amp; Föhn Orografico</span>
          <span class="pill ${indices.stauFoehn.level === 'warn' ? 'warn' : 'info'}">${esc(indices.stauFoehn.label)}</span>
        </li>
        <li>
          <span>Flusso da Sud (indizio Calima, stimato dal vento) / Idrologia</span>
          <span class="pill ${esc(indices.hydro.tone === 'ok' ? 'good' : indices.hydro.tone)}">${esc(indices.calima.label)} · ${esc(indices.hydro.status)}</span>
        </li>
      </ul>
    </div>
  ` : '';

  const listHtml = `
    <div class="card">
      <div class="card-head">
        <h4>25 Micro-zone Sardegna</h4>
        <input id="mz-filter" class="search-input" type="search" placeholder="Filtra zona..." />
      </div>
      <div id="mz-list" class="scroll-list">
        ${bulletins.map((b) => `
          <button class="list-item" data-lat="${b.lat}" data-lon="${b.lon}" data-name="${esc(b.name)}">
            <div class="list-item-top">
              <strong>${esc(b.id)} · ${esc(b.name)}</strong>
              <span class="badge">${b.tempC != null ? `${b.tempC}°C` : '—'}</span>
            </div>
            <p class="muted small">${esc(b.summary)}</p>
            ${b.modelForecasts?.length ? `<div class="model-agreement"><span>Modelli temporali (${esc(b.modelAgreement)})</span>${b.modelForecasts.map((m) => `<span class="model-chip">${esc(m.model)}: ${m.level == null ? 'N/D' : `L${m.level}`}</span>`).join('')}</div>` : ''}
          </button>
        `).join('')}
      </div>
    </div>
  `;

  // Il pannello viene ridisegnato a ogni cambio d'ora: si conservano filtro,
  // posizione di scorrimento e focus, altrimenti si perdevano mentre si scriveva.
  const prevFilterEl = container.querySelector('#mz-filter');
  const prevFilter = prevFilterEl?.value || '';
  const hadFocus = !!prevFilterEl && document.activeElement === prevFilterEl;
  const prevScroll = container.scrollTop;

  container.innerHTML = idxHtml + listHtml;

  const filterEl = container.querySelector('#mz-filter');
  const items = Array.from(container.querySelectorAll('.list-item'));
  const applyFilter = () => {
    const q = (filterEl?.value || '').trim().toLowerCase();
    for (const el of items) {
      el.style.display = !q || el.textContent.toLowerCase().includes(q) ? 'block' : 'none';
    }
  };
  filterEl?.addEventListener('input', applyFilter);
  if (filterEl && prevFilter) {
    filterEl.value = prevFilter;
    applyFilter();
    if (hadFocus) filterEl.focus();
  }
  container.scrollTop = prevScroll;
  for (const el of items) {
    el.addEventListener('click', () => {
      onSelectMicrozone?.(Number(el.dataset.lon), Number(el.dataset.lat), el.dataset.name);
    });
  }
}

export function renderPretempGuide(container) {
  if (!container) return;
  const levels = [
    ['0', 'Giallo', 'Possibilità di temporali generici. È il livello base di attenzione temporalesca.', '#facc15'],
    ['1', 'Arancione', 'Possibilità di temporali forti. Cresce il potenziale di fenomeni intensi.', '#fb923c'],
    ['2', 'Rosso', 'Possibilità più elevata di temporali forti e di fenomeni organizzati o più severi.', '#ef4444'],
    ['3', 'Viola', 'Possibilità di temporali molto forti, con potenziali fenomeni estremi.', '#c084fc']
  ];
  container.innerHTML = `
    <article class="card">
      <h3>Come leggere i livelli PRETEMP</h3>
      <p class="muted">PRETEMP pubblica previsioni sperimentali e probabilistiche per i temporali. Il livello descrive il potenziale previsto nell’area, non garantisce che un fenomeno si verifichi in ogni località.</p>
      <div class="pretemp-guide-grid">
        ${levels.map(([n, color, desc, css]) => `<section class="pretemp-level-card" style="--level-color:${css}"><h3>Livello ${n} · ${color}</h3><p>${desc}</p></section>`).join('')}
      </div>
      <div class="pretemp-guide-note"><strong>Nota su questa app</strong><br/>L’indice calcolato qui usa parametri dei modelli (CAPE, vento in quota, indice Lifted e precipitazione) come indicatore didattico. Non è il bollettino ufficiale PRETEMP e non sostituisce le allerte della Protezione Civile.</div>
      <p class="small muted">Riferimento: guida alle previsioni PRETEMP. I livelli e le spiegazioni sono consultabili qui, senza uscire dall'app.</p>
    </article>`;
}

export function renderBeachesList(container, scoredBeaches, onSelectBeach) {
  const sorted = [...scoredBeaches].sort((a, b) => (b.shelter.score ?? -1) - (a.shelter.score ?? -1));
  const prevScroll = container.scrollTop;
  container.innerHTML = `
    <div class="card">
      <h4>Spiagge più ridossate nell'ora selezionata</h4>
      <p class="muted small">Calcolo basato su esposizione costiera, vento, altezza onda e swell.</p>
      <div class="scroll-list">
        ${sorted.map((item) => `
          <button class="list-item" data-id="${esc(item.id)}">
            <div class="list-item-top">
              <strong>${esc(item.name)}</strong>
          <span class="pill ${esc(item.shelter.badgeClass)}">${item.shelter.score == null ? 'N/D' : `${item.shelter.score}/100`}</span>
            </div>
            <p class="muted small">${esc(item.area)} · ${esc(item.shelter.status)} · Vento ${esc(item.weather?.windCompass || '—')} ${item.weather?.windSpeedKmh ?? '—'} km/h · Onda ${item.marine?.waveHeightM ?? '—'} m (${item.marine?.wavePeriodS ?? '—'}s)</p>
          </button>
        `).join('')}
      </div>
    </div>
  `;

  container.scrollTop = prevScroll;

  for (const btn of container.querySelectorAll('.list-item')) {
    btn.addEventListener('click', () => {
      const found = sorted.find((b) => b.id === btn.dataset.id);
      if (found) onSelectBeach?.(found);
    });
  }
}

export function renderEarthquakesList(container, eqState, onSelectQuake) {
  const features = eqState?.geojson?.features || [];
  const tsunamiRisk = features.some((f) => f.properties.tsunamiWatch);

  container.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h4>Sismicità Mediterraneo (Ultimi 7 giorni)</h4>
        <span class="pill ${features.length ? 'info' : 'warn'}">${esc(eqState?.source || 'INGV')}</span>
      </div>
      ${tsunamiRisk ? '<div class="pill danger" style="margin-bottom:8px;">⚠️ Rilevato sisma superficiale M ≥ 5.5 nel bacino: consulta i comunicati ufficiali (INGV · CAT)</div>' : '<p class="muted small">Nessun sisma superficiale M ≥ 5.5 recente nel bacino. Questo elenco non sostituisce i comunicati ufficiali INGV/CAT.</p>'}
      <div class="scroll-list">
        ${features.length === 0 ? '<p class="muted small">Nessun terremoto M ≥ 2.0 rilevato negli ultimi 7 giorni nell\'area o sorgente offline.</p>' : features.map((f) => {
          const p = f.properties;
          const [lon, lat] = f.geometry.coordinates;
          return `
            <button class="list-item" data-lat="${lat}" data-lon="${lon}" data-id="${esc(p.id)}">
              <div class="list-item-top">
                <strong>M ${p.mag} · ${esc(p.place)}</strong>
                <span class="pill ${esc(p.tone)}">${p.depthKm} km</span>
              </div>
              <p class="muted small">${esc(p.timeIso.replace('T', ' ').slice(0, 16))} UTC · ${esc(p.depthLabel)} · Distanza Sardegna: ${p.distSardegnaKm} km</p>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;

  for (const btn of container.querySelectorAll('.list-item')) {
    btn.addEventListener('click', () => {
      const found = features.find((f) => f.properties.id === btn.dataset.id);
      if (found) onSelectQuake?.(found);
    });
  }
}

export function renderWebcamsList(container, webcams, onSelectWebcam) {
  container.innerHTML = `
    <div class="card">
      <h4>Webcam live in Sardegna</h4>
      <p class="muted small">Anteprime video riprodotte qui, senza aprire altre schede. La disponibilità dipende dal canale che trasmette.</p>
      <div class="scroll-list">
        ${webcams.map((cam) => `
          <div class="cam-item">
            <div class="list-item-top">
              <strong>${esc(cam.name)}</strong>
              <span class="badge">${esc(cam.area)}</span>
            </div>
            <p class="muted small">${esc(cam.provider)} · Categoria: ${esc(cam.category)}</p>
            ${/^[A-Za-z0-9_-]{11}$/.test(String(cam.youtube_video_id || '')) ? `
              <div class="cam-preview">
                <img src="https://i.ytimg.com/vi/${esc(cam.youtube_video_id)}/hqdefault.jpg" alt="Anteprima ${esc(cam.name)}" loading="lazy" />
                <iframe title="Webcam live ${esc(cam.name)}" data-src="https://www.youtube-nocookie.com/embed/${esc(cam.youtube_video_id)}?rel=0" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen hidden></iframe>
              </div>
            ` : '<p class="muted small">Il canale non fornisce un video incorporabile.</p>'}
            <div class="cam-actions">
              <button class="btn-mini" data-lon="${cam.lon}" data-lat="${cam.lat}">Centra mappa</button>
              ${/^[A-Za-z0-9_-]{11}$/.test(String(cam.youtube_video_id || '')) ? '<button class="btn-mini cam-play" type="button">Riproduci qui</button>' : ''}
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  for (const btn of container.querySelectorAll('button[data-lon]')) {
    btn.addEventListener('click', () => {
      onSelectWebcam?.(Number(btn.dataset.lon), Number(btn.dataset.lat));
    });
  }
  for (const btn of container.querySelectorAll('.cam-play')) {
    btn.addEventListener('click', () => {
      const card = btn.closest('.cam-item');
      const iframe = card?.querySelector('iframe[data-src]');
      if (!iframe) return;
      iframe.src = iframe.dataset.src;
      iframe.hidden = false;
      const poster = card.querySelector('.cam-preview img');
      if (poster) poster.hidden = true;
      btn.textContent = 'In riproduzione';
      btn.disabled = true;
    });
  }
}
