#!/usr/bin/env python3
"""
Generatore deterministico dei 25 bollettini delle micro-zone della Sardegna (Fase 5).
Nessuna AI a consumo: utilizza interpolazione IDW sullo snapshot attuale e
regole fisiche orografiche (Stau, Föhn, Venturi Bocche di Bonifacio).
"""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MICROZONES_PATH = ROOT / "public" / "data" / "microzones_sardegna.geojson"
SNAPSHOT_PATH = ROOT / "public" / "data" / "snapshot_sardegna.json"
OUT_PATH = ROOT / "public" / "data" / "bulletins_25.json"

DIRS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"]


# Sigle italiane (O = Ovest) e inglesi (W): le micro-zone usano quelle inglesi.
LABEL_DEG = {
    "N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5, "E": 90, "ESE": 112.5, "SE": 135, "SSE": 157.5,
    "S": 180, "SSW": 202.5, "SSO": 202.5, "SW": 225, "SO": 225, "WSW": 247.5, "OSO": 247.5,
    "W": 270, "O": 270, "WNW": 292.5, "ONO": 292.5, "NW": 315, "NO": 315, "NNW": 337.5, "NNO": 337.5,
}


def wind_matches(from_deg: float, label: str, tolerance: float = 30.0) -> bool:
    target = LABEL_DEG.get(str(label or "").strip().upper())
    if target is None:
        return False
    return abs((from_deg - target + 540.0) % 360.0 - 180.0) <= tolerance


def deg_to_compass(deg: float) -> str:
    return DIRS[round(((deg % 360) / 22.5)) % 16]


def sample_idw(cells: list[dict], lat: float, lon: float) -> dict:
    w_sum = u_sum = v_sum = t_sum = p_sum = 0.0
    for c in cells:
        d2 = (c["lat"] - lat) ** 2 + (c["lon"] - lon) ** 2
        w = 1e6 if d2 < 1e-6 else 1.0 / d2
        w_sum += w
        u_sum += w * float(c.get("u", 0.0)) * 3.6
        v_sum += w * float(c.get("v", 0.0)) * 3.6
        t_sum += w * float(c.get("temp", 15.0))
        p_sum += w * float(c.get("precip", 0.0))

    u = u_sum / w_sum
    v = v_sum / w_sum
    speed = math.hypot(u, v)
    to_deg = (math.degrees(math.atan2(u, v)) + 360.0) % 360.0
    from_deg = (to_deg + 180.0) % 360.0
    return {
        "temp_c": round(t_sum / w_sum, 1),
        "wind_kmh": round(speed, 1),
        "wind_compass": deg_to_compass(from_deg),
        "wind_from_deg": round(from_deg),
        "precip_mm": round(p_sum / w_sum, 2),
    }


def main() -> int:
    mz_geo = json.loads(MICROZONES_PATH.read_text(encoding="utf-8"))
    snap = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
    cells = snap.get("sample_wind_field", [])

    bulletins = []
    for feat in mz_geo.get("features", []):
        props = feat["properties"]
        lon, lat = feat["geometry"]["coordinates"]
        s = sample_idw(cells, lat, lon)

        note = "Condizioni regolari sul settore."
        deg = s["wind_from_deg"]
        along_strait = 245 <= deg <= 340 or 60 <= deg <= 140
        if props.get("orography") == "stretto_venturi" and s["wind_kmh"] >= 22 and along_strait:
            note = "Effetto Venturi sulle Bocche di Bonifacio con raffiche accentuate."
        elif wind_matches(deg, props.get("stau_wind")) and s["wind_kmh"] >= 18:
            note = f"Flusso da {s['wind_compass']} con sollevamento orografico (Stau)."
        elif wind_matches(deg, props.get("foehn_wind")) and s["wind_kmh"] >= 20:
            note = f"Vento di caduta sottovento (Föhn da {s['wind_compass']})."

        bulletins.append(
            {
                "id": props["id"],
                "name": props["name"],
                "sector": props["sector"],
                **s,
                "bulletin": f"{s['temp_c']}°C, vento {s['wind_compass']} {s['wind_kmh']} km/h, pioggia {s['precip_mm']} mm/h. {note}",
            }
        )

    payload = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "engine": "deterministic_rules_v1",
        "count": len(bulletins),
        "bulletins": bulletins,
    }
    OUT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Generati {len(bulletins)} bollettini deterministici in {OUT_PATH}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
