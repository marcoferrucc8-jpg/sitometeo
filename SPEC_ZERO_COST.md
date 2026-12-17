# SPEC_ZERO_COST.md — Portale Meteorologico Sardegna (Budget 0,00 €/mese)

> **Direttiva Assoluta (Zero Costo)**
> Il progetto deve essere sviluppato e mantenuto con un budget obbligatorio di **0,00 € mensili**.
> È vietato introdurre dipendenze da servizi a pagamento, API a consumo, server VPS, database gestiti a pagamento o servizi AI commerciali.
> Ogni componente deve avere una soluzione gratuita alternativa. Se una funzionalità non è realizzabile gratuitamente, deve essere eseguita localmente sul computer dello sviluppatore oppure rinviata.
> Nessun servizio deve poter generare addebiti automatici o richiedere una carta di credito per la verifica dell'account.
> Se un servizio gratuito supera i propri limiti di utilizzo, il sistema deve ridurre la frequenza degli aggiornamenti o utilizzare dati in cache/fallback invece di acquistare risorse.

---

## 1. Principi Architetturali e Vincoli

1. **Niente server sempre acceso (Always-on)**: Il portale è un'applicazione web **100% statica** distribuita su **Cloudflare Pages Free** con recupero dati da API pubbliche e file statici pre-generati.
2. **Niente database gestito o costoso**:
   - Dati spaziali statici e semi-statici in **GeoJSON** (stazioni meteorologiche, spiagge e cale, 25 micro-zone della Sardegna).
   - Cataloghi e serie temporali in **JSON compresso** e dataset locali in **SQLite** (per elaborazioni offline su PC).
   - Campi grigliati e mappe raster come texture statiche ottimizzate (**WebP** / PNG) elaborate dalla GPU nel browser tramite WebGL.
3. **Niente AI cloud a consumo**: L'analisi meteorologica e i bollettini testuali per le 25 micro-zone sono generati da un **motore deterministico** basato su regole fisiche, soglie sinottiche e confronto multi-modello.
4. **Uso strettamente non commerciale**: Necessario per rispettare i termini del piano gratuito di Open-Meteo e delle fonti dati scientifiche.
5. **Elaborazione pesante offline/locale**: Calcoli DEM/DTM, WindNinja a 250 m e assimilazioni complesse vengono eseguiti localmente sul computer dello sviluppatore quando necessario.

---

## 2. Tabella delle Scelte Tecnologiche (Zero Costo)

| Componente originale | Soluzione Zero-Cost adottata | Note operative |
| :--- | :--- | :--- |
| Frontend web | **Next.js (Static Export `output: 'export'`)** + **MapLibre GL JS** + **WebGL** | Rendering mappe ed animazioni vento/onde a 60 FPS lato client GPU |
| Hosting | **Cloudflare Pages (Piano Free)** | Nessuna carta di credito, deploy automatico da GitHub |
| Object Storage (R2) | **Eliminato nella v1** | File statici nel repo/build; R2 valutabile solo in futuro se entro quota gratuita |
| VPS / Oracle Cloud / FastAPI | **Eliminati** | Nessun backend attivo 24/7 |
| PostgreSQL + PostGIS + Redis | **SQLite (locale) + GeoJSON / JSON statici** | Zero costi di hosting database |
| Celery / APScheduler | **GitHub Actions** (repo pubblico) + **script locali Python** | Rispetto dei limiti gratuiti di minuti e rate-limit API |
| API AI a pagamento | **Motore deterministico Python/TS** | Regole meteorologiche e confronto modelli; eventuale LLM locale futuro |
| Windy Webcams API | **Piano gratuito con link ed embed** | Nessun salvataggio massivo/archivio immagini |
| WindNinja / DTM 250m | **Esecuzione locale su PC** | Esportazione campi statici precalcolati in JSON/GeoJSON/WebP |

---

## 3. Fonti Dati e Condizioni d'Uso

- **Open-Meteo** (Non commerciale): Previsioni meteorologiche multi-modello (ECMWF, ICON, GFS), dati marini/onde e archivio storico (ERA5 on-demand). Richiede gestione cache e riduzione chiamate in caso di rate-limit.
- **Copernicus Marine Service**: Dati oceanografici e moto ondoso gratuiti previa registrazione senza carta di credito.
- **ARPAS Sardegna**: Rete di monitoraggio meteorologico regionale. Importazione tramite script Python locali con fallback graceful (non tutte le serie sono disponibili via API real-time).
- **RainViewer / Radar OPERA**: Integrazione esclusiva di layer accessibili e redistribuibili secondo i rispettivi termini.
- **Windy Webcams**: Catalogo geolocalizzato con link alla fonte originale e widget embed consentiti dal piano gratuito.

---

## 4. Roadmap di Sviluppo in 5 Fasi

### FASE 1 – Fondamenta *(Priorità massima — In corso)*
- Inizializzazione progetto **Next.js (Static Export)** con TypeScript, Tailwind CSS e **MapLibre GL JS**.
- Struttura dati geografici **GeoJSON**:
  - Confini/inquadramento Europa e focus **Sardegna**.
  - Rete iniziale stazioni di riferimento (ARPAS / punti di controllo Sardegna).
  - Dataset iniziale micro-zone Sardegna.
- Client **Open-Meteo** client-side + caching locale/browser e fallback offline.
- Script Python in `scripts/` per importazione/normalizzazione dati **ARPAS Sardegna** e generazione file JSON/GeoJSON.
- Configurazione **GitHub Actions** per aggiornamento periodico sicuro dei dataset statici e build/deploy compatibile con **Cloudflare Pages Free**.

### FASE 2 – Motore meteorologico
- Particelle di vento animate su WebGL (60 FPS nel browser su layer MapLibre).
- Layer precipitazioni, pressione isobarica/fronti, temperature e copertura nuvolosa.
- Modulo onde e mare (altezza, periodo, direzione da Open-Meteo Marine / Copernicus).
- Pipeline di generazione texture meteorologiche **WebP** e **Macchina del Tempo** (storico 30 giorni in JSON compresso + confronto modello vs osservazione).

### FASE 3 – Sardegna ad alta risoluzione
- Integrazione DTM ufficiale Sardegna (elaborazione locale).
- Workflow locale **WindNinja** (risoluzione ~250 m) per campi di vento orografici.
- Analisi accelerazioni locali (effetto Venturi nelle vallate, Bocche di Bonifacio, passi montani) e validazione incrociata con stazioni ARPAS.

### FASE 4 – Webcam e spiagge
- Catalogo webcam geolocalizzato (`data/webcams.json`) con link ed embed verso le fonti ufficiali.
- Database GeoJSON delle spiagge e cale della Sardegna (`data/beaches.geojson`) con orientamento costa e morfologia.
- Calcolo deterministico dell'**Indice di Riparabilità / Ridossamento** (esposizione a vento e moto ondoso per ciascuna spiaggia).

### FASE 5 – Intelligenza meteorologica (Deterministica)
- Confronto automatico multi-modello (**ECMWF**, **ICON**, **GFS**) con indice di confidenza/spread.
- Indici mesoscala specifici per la Sardegna: **Stau** e **Föhn** (es. Maestrale su rilievi occidentali vs versante tirrenico, Levante/Scirocco su Ogliastra/Sarrabus).
- Rilevamento **Calima** (trasporto polveri sahariane) e **Sentinella Idrologica** (accumuli pioggia e criticità bacini).
- Generazione deterministica di **25 bollettini orari/giornalieri** per le 25 micro-zone della Sardegna.

---

## 5. Struttura Prevista del Repository

```text
sitometeo/
├── SPEC_ZERO_COST.md          # Questo documento (direttiva e architettura)
├── package.json               # Frontend Next.js static export + MapLibre GL JS
├── next.config.ts             # Configurazione static export (images.unoptimized, output: 'export')
├── src/
│   ├── app/                   # Pagine Next.js App Router
│   ├── components/            # Mappa MapLibre, controlli layer, pannelli meteo/stazioni
│   └── lib/                   # Client Open-Meteo, helper GeoJSON, motore deterministico
├── public/
│   └── data/                  # GeoJSON e JSON statici serviti dal frontend
├── scripts/                   # Script Python locali e per GitHub Actions (ARPAS, dataset)
└── .github/
    └── workflows/             # Automazione aggiornamento dati gratuiti & verifica build
```
