#!/usr/bin/env python3
"""
Aggiorna gli snapshot statici gratuiti da Open-Meteo (uso non commerciale):
1. public/data/snapshot_sardegna.json (fallback leggero immediato)
2. public/data/multimodel_14d_sardegna.json e multimodel_14d_europa.json
   (griglia triangolata 14 giorni ECMWF+ICON+GFS campionata ogni 3 ore
   per mantenere i file compatti e garantire 0 chiamate API per visitatore).

Regola Zero-Cost: in caso di HTTP 429 o rete assente, esce con codice 0 preservando i dati precedenti.
"""

from __future__ import annotations

import argparse
import json
import math
import sqlite3
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "public" / "data"
SNAPSHOT_PATH = DATA_DIR / "snapshot_sardegna.json"
SQLITE_PATH = ROOT / "scripts" / "meteo_archive.sqlite"

GRID_POINTS = [
    (39.20, 9.10),
    (39.20, 8.50),
    (39.90, 8.50),
    (40.60, 8.30),
    (41.20, 9.20),
    (40.90, 9.50),
    (40.00, 9.30),
    (39.90, 9.70),
]


def build_scope_points(scope: str) -> list[tuple[float, float]]:
    pts = []
    if scope == "europa":
        for lat in range(33, 73, 3):
            for lon in range(-12, 46, 3):
                pts.append((float(lat), float(lon)))
        return pts
    for i_lat in range(9):
        lat = 38.6 + i_lat * 0.35
        for i_lon in range(7):
            lon = 8.0 + i_lon * 0.35
            pts.append((round(lat, 2), round(lon, 2)))
    return pts


def wind_to_uv_ms(speed_kmh: float, dir_from_deg: float) -> tuple[float, float]:
    speed_ms = speed_kmh / 3.6
    rad = math.radians(dir_from_deg + 180.0)
    return round(speed_ms * math.sin(rad), 2), round(speed_ms * math.cos(rad), 2)


def fetch_json(url: str) -> object:
    req = urllib.request.Request(url, headers={"User-Agent": "SardegnaMeteoZero/2.0 (non-commercial)"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def num(value, default: float) -> float:
    """Usa il default solo se il dato manca: 0 (es. 0 gradi) e' un valore valido."""
    return default if value is None else float(value)


def save_sqlite(records: list[dict], generated_at: str) -> None:
    conn = sqlite3.connect(SQLITE_PATH)
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                generated_at TEXT NOT NULL,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                u REAL, v REAL, temp REAL, mslp REAL, precip REAL,
                wave_h REAL, wave_dir REAL, wave_per REAL
            )
            """
        )
        for r in records:
            conn.execute(
                """
                INSERT INTO snapshots (generated_at, lat, lon, u, v, temp, mslp, precip, wave_h, wave_dir, wave_per)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    generated_at, r["lat"], r["lon"], r["u"], r["v"],
                    r["temp"], r["mslp"], r["precip"], r["wave_h"], r["wave_dir"], r["wave_per"],
                ),
            )
        conn.commit()
    finally:
        conn.close()


def downsample_hourly(hourly: dict, step: int = 3) -> dict:
    """Riduce la serie oraria a passo 3-orario per mantenere JSON statici leggeri su GitHub."""
    out = {}
    for k, arr in hourly.items():
        if isinstance(arr, list):
            out[k] = arr[::step]
        else:
            out[k] = arr
    return out


def update_multimodel_scope(scope: str, now_iso: str) -> None:
    pts = build_scope_points(scope)
    grid = []
    variables = ",".join([
        "temperature_2m", "dew_point_2m", "pressure_msl", "precipitation",
        "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m",
        "wind_speed_500hPa", "wind_direction_500hPa",
        "cape", "lifted_index", "cloud_cover",
    ])
    # Blocchi limitati per tenere le richieste affidabili anche sulla griglia
    # europea estesa. Non scrive il file finché tutti i blocchi non sono validi.
    for start in range(0, len(pts), 40):
        chunk = pts[start:start + 40]
        qs = urllib.parse.urlencode({
            "latitude": ",".join(str(p[0]) for p in chunk),
            "longitude": ",".join(str(p[1]) for p in chunk),
            "hourly": variables,
            "models": "ecmwf_ifs025,icon_seamless,gfs_seamless",
            "wind_speed_unit": "kmh",
            "timezone": "Europe/Rome",
            "past_days": "3",
            "forecast_days": "14",
        })
        raw = fetch_json(f"https://api.open-meteo.com/v1/forecast?{qs}")
        items = raw if isinstance(raw, list) else [raw]
        if len(items) != len(chunk):
            raise ValueError(f"Risposta incompleta Open-Meteo: {len(items)} di {len(chunk)} punti")
        for idx, item in enumerate(items):
            lat, lon = chunk[idx]
            grid.append({
                "lat": item.get("latitude", lat),
                "lon": item.get("longitude", lon),
                "hourly": downsample_hourly(item.get("hourly", {}), step=3),
            })

    out_path = DATA_DIR / f"multimodel_14d_{scope}.json"
    out_path.write_text(
        json.dumps({"generated_at": now_iso, "scope": scope, "step_hours": 3, "grid": grid}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Griglia 14g multi-modello salvata: {out_path} ({len(grid)} punti).")


def main() -> int:
    parser = argparse.ArgumentParser(description="Aggiorna snapshot gratuito Open-Meteo Sardegna/Europa")
    parser.add_argument("--sqlite", action="store_true", help="Salva anche nello storico SQLite locale")
    parser.add_argument("--multimodel", action="store_true", help="Genera anche griglie multi-modello 14 giorni")
    parser.add_argument("--scopes", default="sardegna,europa",
                        help="Griglie da generare con --multimodel (es. 'sardegna')")
    args = parser.parse_args()

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    lats = ",".join(str(p[0]) for p in GRID_POINTS)
    lons = ",".join(str(p[1]) for p in GRID_POINTS)

    forecast_qs = urllib.parse.urlencode({
        "latitude": lats,
        "longitude": lons,
        "current": "temperature_2m,pressure_msl,precipitation,wind_speed_10m,wind_direction_10m",
        "wind_speed_unit": "kmh",
        "timezone": "UTC",
    })
    marine_qs = urllib.parse.urlencode({
        "latitude": lats,
        "longitude": lons,
        "current": "wave_height,wave_direction,wave_period",
        "timezone": "UTC",
    })

    try:
        forecast_raw = fetch_json(f"https://api.open-meteo.com/v1/forecast?{forecast_qs}")
        marine_raw = fetch_json(f"https://marine-api.open-meteo.com/v1/marine?{marine_qs}")
        f_list = forecast_raw if isinstance(forecast_raw, list) else [forecast_raw]
        m_list = marine_raw if isinstance(marine_raw, list) else [marine_raw]

        sample_wind_field = []
        for idx, (lat, lon) in enumerate(GRID_POINTS):
            f_cur = f_list[idx].get("current", {}) if idx < len(f_list) else {}
            m_cur = m_list[idx].get("current", {}) if idx < len(m_list) else {}
            speed = num(f_cur.get("wind_speed_10m"), 0.0)
            wdir = num(f_cur.get("wind_direction_10m"), 0.0)
            u, v = wind_to_uv_ms(speed, wdir)
            sample_wind_field.append({
                "lat": f_list[idx].get("latitude", lat) if idx < len(f_list) else lat,
                "lon": f_list[idx].get("longitude", lon) if idx < len(f_list) else lon,
                "u": u, "v": v,
                "temp": round(num(f_cur.get("temperature_2m"), 15.0), 1),
                "mslp": round(num(f_cur.get("pressure_msl"), 1015.0), 1),
                "precip": round(float(f_cur.get("precipitation") or 0.0), 2),
                "wave_h": round(float(m_cur.get("wave_height") or 0.0), 2),
                "wave_dir": int(round(float(m_cur.get("wave_direction") or 0.0))),
                "wave_per": round(float(m_cur.get("wave_period") or 0.0), 1),
            })

        payload = {
            "generated_at": now_iso,
            "mode": "open_meteo_non_commercial_snapshot",
            "note": "Snapshot statico aggiornato automaticamente a costo zero.",
            "grid": {"lat_min": 38.5, "lat_max": 41.6, "lon_min": 7.8, "lon_max": 10.2, "step": 0.5},
            "sample_wind_field": sample_wind_field,
        }
        SNAPSHOT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Snapshot aggiornato: {SNAPSHOT_PATH}")

        if args.sqlite:
            save_sqlite(sample_wind_field, now_iso)

        if args.multimodel:
            for scope in args.scopes.split(","):
                if scope.strip() in ("sardegna", "europa"):
                    update_multimodel_scope(scope.strip(), now_iso)

    except urllib.error.HTTPError as exc:
        print(f"HTTP {exc.code} Open-Meteo: mantengo dati esistenti (regola 0 €).", file=sys.stderr)
        return 0
    except Exception as exc:
        print(f"Errore rete ({exc}): mantengo dati esistenti.", file=sys.stderr)
        return 0

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
