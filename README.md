# SardegnaMeteo Zero (0,00 €/mese)

Portale meteorologico per la **Sardegna** (con vista estesa sull'**Europa**) progettato secondo la direttiva in [SPEC_ZERO_COST.md](./SPEC_ZERO_COST.md): **nessun server sempre acceso, nessun database a pagamento, nessuna API a consumo, nessuna carta di credito**.

## Architettura Implementata

- **Frontend 100% statico** (`public/`): HTML5 + CSS + ES Modules + **MapLibre GL JS** + overlay particelle vento **60 FPS** su Canvas.
- **Dati GeoJSON / JSON** (`public/data/`):
  - `stations_sardegna.geojson` — Stazioni di riferimento Sardegna (pronte per assimilazione ARPAS)
  - `microzones_sardegna.geojson` — 25 micro-zone orografiche Sardegna
  - `beaches_sardegna.geojson` — Spiagge e cale con azimuth di esposizione per calcolo **Indice di Riparabilità**
  - `webcams_sardegna.json` — Catalogo webcam con soli link diretti gratuiti
  - `snapshot_sardegna.json` — Fallback offline aggiornato automaticamente da GitHub Actions
- **Motore Deterministico** (`public/js/meteo-engine.js`):
  - Confronto multi-modello **ECMWF IFS**, **ICON DWD**, **GFS NOAA**
  - Indice **Venturi Bocche di Bonifacio**, **Stau & Föhn**, **Rischio Calima**, **Sentinella Idrologica 24h**
  - Generazione automatica dei **25 bollettini** senza AI a pagamento
  - **Macchina del Tempo**: slider orario tra storico recente e previsione +7 giorni
- **Script locali e CI** (`scripts/` e `.github/workflows/update-data.yml`):
  - `scripts/update_snapshot.py` — Aggiorna snapshot statico (e archivio SQLite locale con `--sqlite`)
  - `scripts/fetch_arpas.py` — Importa CSV locali ARPAS/SIRA in JSON + SQLite
  - `scripts/local_windninja_dem.py` — Pipeline locale su PC per DTM ufficiale Sardegna e WindNinja 250 m
  - `scripts/generate_bulletins.py` — Generazione batch dei 25 bollettini

## Avvio Locale (Windows)

Non serve installare Node.js o Python per vedere il sito in locale: puoi servire la cartella `public/` con qualunque server HTTP statico (es. estensione *Live Server* di VS Code, `npx serve public`, `python -m http.server 8080 -d public`, oppure PowerShell).

## Deploy Gratuito su Cloudflare Pages Free (0,00 €/mese)

1. Carica il repository su GitHub (repository pubblico per usare GitHub Actions senza limiti).
2. Su **Cloudflare Pages** crea un nuovo progetto collegando il repository:
   - **Framework preset**: `None`
   - **Build command**: *(lascia vuoto)*
   - **Build output directory**: `public`
3. Nessuna carta di credito richiesta, nessuna variabile a pagamento.
