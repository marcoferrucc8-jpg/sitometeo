/**
 * Gestione orari.
 *
 * Open-Meteo restituisce gli orari con timezone=Europe/Rome come stringhe
 * "2026-12-17T08:00" SENZA offset. Date.parse() le interpreta nel fuso del
 * browser: per chi guarda il sito da fuori Italia "Adesso", la fascia
 * "Storico/Previsione" e la ricerca dell'ora piu' vicina risultavano sfalsate.
 * Qui le stringhe vengono lette sempre come ora di Roma (con ora legale).
 */

const ROME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Rome',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23'
});

function romeOffsetMs(utcMs) {
  const parts = {};
  for (const p of ROME_FORMAT.formatToParts(new Date(utcMs))) parts[p.type] = Number(p.value);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * Converte una stringa oraria in millisecondi UTC.
 * - "YYYY-MM-DDTHH:mm" (senza offset) = ora di Roma
 * - stringhe con "Z" o offset esplicito = lette cosi' come sono
 * Restituisce NaN se la stringa non e' una data.
 */
// Le stesse stringhe orarie si ripetono per ogni punto della griglia: la cache
// evita migliaia di chiamate a Intl a ogni aggiornamento.
const parseCache = new Map();

export function parseRomeTime(value) {
  if (typeof value !== 'string') return Number.NaN;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(value)) return Date.parse(value);
  const cached = parseCache.get(value);
  if (cached !== undefined) return cached;
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return Number.NaN;
  const [, y, mo, d, h, mi] = m.map(Number);
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  let ms = naive - romeOffsetMs(naive);
  // Secondo passaggio: corregge i casi vicini al cambio ora legale.
  ms = naive - romeOffsetMs(ms);
  if (parseCache.size > 20000) parseCache.clear();
  parseCache.set(value, ms);
  return ms;
}

/** Indice dell'orario piu' vicino a targetMs (o a "adesso"). -1 se nessun orario e' valido. */
export function nearestTimeIndexMs(times, targetMs = Date.now()) {
  if (!Array.isArray(times)) return -1;
  let best = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < times.length; i++) {
    const ms = parseRomeTime(times[i]);
    if (!Number.isFinite(ms)) continue;
    const diff = Math.abs(ms - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  return best;
}
