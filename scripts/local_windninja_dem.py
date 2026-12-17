#!/usr/bin/env python3
"""
Pipeline locale per la Fase 3 (Sardegna ad alta risoluzione — 0 €/mese):
Elabora sul computer dello sviluppatore il DTM ufficiale della Sardegna con
WindNinja CLI (risoluzione ~250 m) e converte gli output ASCII (.asc) di velocità
e direzione in un campo JSON compatto pronto per il frontend statico.

Prerequisiti locali opzionali:
- WindNinja CLI installato sul PC (https://www.firelab.org/project/windninja)
- DTM Sardegna (.tif / .asc) scaricato dal Geoportale Sardegna
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "public" / "data" / "windninja_sardegna_250m.json"


def parse_esri_ascii(asc_path: Path) -> tuple[dict, list[list[float]]]:
    lines = asc_path.read_text(encoding="utf-8").splitlines()
    header: dict[str, float] = {}
    data_start = 0
    for idx, line in enumerate(lines[:10]):
        parts = line.strip().split()
        if len(parts) == 2 and parts[0].lower() in {
            "ncols",
            "nrows",
            "xllcorner",
            "yllcorner",
            "cellsize",
            "nodata_value",
        }:
            header[parts[0].lower()] = float(parts[1])
            data_start = idx + 1

    rows = []
    for line in lines[data_start:]:
        if line.strip():
            rows.append([float(v) for v in line.strip().split()])
    return header, rows


def run_windninja_cli(dtm_path: Path, wind_speed_ms: float, wind_dir_deg: float, out_dir: Path) -> None:
    cli = shutil.which("WindNinja_cli")
    if not cli:
        raise FileNotFoundError(
            "WindNinja_cli non trovato nel PATH. Installalo localmente per eseguire simulazioni a 250 m."
        )
    out_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        cli,
        "--num_threads",
        "4",
        "--elevation_file",
        str(dtm_path),
        "--initialization_method",
        "domainAverageInitialization",
        "--input_speed",
        str(wind_speed_ms),
        "--input_speed_units",
        "mps",
        "--input_direction",
        str(wind_dir_deg),
        "--output_wind_height",
        "10",
        "--units_output_wind_height",
        "m",
        "--mesh_resolution",
        "250",
        "--units_mesh_resolution",
        "m",
        "--write_ascii_output",
        "true",
        "--output_path",
        str(out_dir),
    ]
    subprocess.run(cmd, check=True)


def export_ascii_pair(vel_asc: Path, ang_asc: Path, step_downsample: int = 4) -> None:
    header, vel_rows = parse_esri_ascii(vel_asc)
    _, ang_rows = parse_esri_ascii(ang_asc)
    nodata = header.get("nodata_value", -9999.0)

    samples = []
    for r in range(0, len(vel_rows), step_downsample):
        for c in range(0, len(vel_rows[r]), step_downsample):
            spd = vel_rows[r][c]
            ang = ang_rows[r][c]
            if spd == nodata or ang == nodata:
                continue
            rad = math.radians(ang + 180.0)
            samples.append(
                {
                    "r": r,
                    "c": c,
                    "speed_kmh": round(spd * 3.6, 1),
                    "dir": int(round(ang)),
                    "u_ms": round(spd * math.sin(rad), 2),
                    "v_ms": round(spd * math.cos(rad), 2),
                }
            )

    payload = {
        "source": "WindNinja_250m_local",
        "header": header,
        "downsample": step_downsample,
        "count": len(samples),
        "samples": samples,
    }
    OUT_PATH.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Esportato campo orografico compatto in {OUT_PATH} ({len(samples)} punti).")


def main() -> int:
    parser = argparse.ArgumentParser(description="Esegue/esporta WindNinja 250 m locale per Sardegna")
    parser.add_argument("--dtm", type=Path, help="File DTM della Sardegna (.tif o .asc)")
    parser.add_argument("--speed", type=float, default=12.0, help="Velocità sinottica (m/s)")
    parser.add_argument("--dir", type=float, default=315.0, help="Direzione vento (gradi, es. 315 Maestrale)")
    parser.add_argument("--vel-asc", type=Path, help="File ASCII velocità già generato da WindNinja")
    parser.add_argument("--ang-asc", type=Path, help="File ASCII direzione già generato da WindNinja")
    args = parser.parse_args()

    if args.vel_asc and args.ang_asc:
        export_ascii_pair(args.vel_asc, args.ang_asc)
        return 0

    if args.dtm:
        out_dir = ROOT / "scripts" / "windninja_out"
        run_windninja_cli(args.dtm, args.speed, args.dir, out_dir)
        print(f"Simulazione completata in {out_dir}. Usa --vel-asc e --ang-asc per esportare il JSON.")
        return 0

    parser.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
