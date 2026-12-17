#!/usr/bin/env python3
"""
Script di assimilazione locale ARPAS Sardegna (Fase 1 & Fase 3).
Non tutte le serie ARPAS sono esposte via API real-time automatizzabili:
questo script supporta sia l'importazione da CSV scaricati localmente dal
portale Sardegna SIRA / ARPAS, sia la normalizzazione su public/data/arpas_observations.json
e sull'archivio SQLite locale.
"""

from __future__ import annotations

import argparse
import csv
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATIONS_PATH = ROOT / "public" / "data" / "stations_sardegna.geojson"
OUT_JSON_PATH = ROOT / "public" / "data" / "arpas_observations.json"
SQLITE_PATH = ROOT / "scripts" / "meteo_archive.sqlite"


def import_csv(csv_path: Path) -> list[dict]:
    """
    Attende un CSV esportato da ARPAS/SIRA con colonne flessibili:
    station_id/stazione, timestamp/data, temp_c, wind_kmh, wind_dir, rain_mm
    """
    rows = []
    with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for raw in reader:
            norm = {k.strip().lower(): (v.strip() if v else "") for k, v in raw.items() if k}
            rows.append(
                {
                    "station": norm.get("station_id") or norm.get("stazione") or "unknown",
                    "timestamp": norm.get("timestamp") or norm.get("data") or "",
                    "temp_c": _to_float(norm.get("temp_c") or norm.get("temperatura")),
                    "wind_kmh": _to_float(norm.get("wind_kmh") or norm.get("vento_kmh")),
                    "wind_dir": _to_float(norm.get("wind_dir") or norm.get("direzione")),
                    "rain_mm": _to_float(norm.get("rain_mm") or norm.get("pioggia_mm")),
                }
            )
    return rows


def _to_float(val: str | None) -> float | None:
    if not val:
        return None
    try:
        return float(val.replace(",", "."))
    except ValueError:
        return None


def store_sqlite(observations: list[dict]) -> None:
    conn = sqlite3.connect(SQLITE_PATH)
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS arpas_observations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                station TEXT NOT NULL,
                timestamp TEXT,
                temp_c REAL,
                wind_kmh REAL,
                wind_dir REAL,
                rain_mm REAL
            )
            """
        )
        for o in observations:
            conn.execute(
                """
                INSERT INTO arpas_observations (station, timestamp, temp_c, wind_kmh, wind_dir, rain_mm)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (o["station"], o["timestamp"], o["temp_c"], o["wind_kmh"], o["wind_dir"], o["rain_mm"]),
            )
        conn.commit()
    finally:
        conn.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Importa e normalizza dati stazioni ARPAS Sardegna")
    parser.add_argument("--csv", type=Path, help="Percorso CSV esportato localmente da ARPAS/SIRA")
    args = parser.parse_args()

    stations_geo = json.loads(STATIONS_PATH.read_text(encoding="utf-8"))
    station_count = len(stations_geo.get("features", []))

    observations: list[dict] = []
    mode = "metadata_only"
    if args.csv and args.csv.exists():
        observations = import_csv(args.csv)
        store_sqlite(observations)
        mode = "local_csv_assimilated"

    output = {
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "mode": mode,
        "registered_stations": station_count,
        "observations_count": len(observations),
        "observations": observations[-200:],
    }
    OUT_JSON_PATH.write_text(json.dumps(output, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"ARPAS output salvato in {OUT_JSON_PATH} ({mode}, {len(observations)} record).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
