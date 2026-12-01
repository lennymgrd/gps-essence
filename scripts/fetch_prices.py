#!/usr/bin/env python3
"""Télécharge le flux instantané des prix carburants (data.economie.gouv.fr)
et produit un JSON compact pour le site : public/data/stations.json

Format de sortie :
{
  "updated": 1764577200,              # timestamp de génération (s)
  "stations": [
    {"i": 75001001, "la": 48.86, "lo": 2.35, "a": "1 rue ...", "v": "Paris",
     "c": "75001", "h": 1,             # automate 24/24
     "p": {"gazole": [1.789, 1764500000], ...}}   # [prix, maj (s)]
  ]
}
Aucune dépendance externe : stdlib uniquement.
"""
import json
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

FUELS = ["gazole", "e10", "sp95", "sp98", "e85", "gplc"]
# Noms utilisés dans le champ "carburants_rupture_temporaire"
FUEL_LABELS = {"gazole": "Gazole", "e10": "E10", "sp95": "SP95",
               "sp98": "SP98", "e85": "E85", "gplc": "GPLc"}
MAX_AGE_DAYS = 30  # au-delà, on considère le prix comme mort

FIELDS = ["id", "adresse", "ville", "cp", "geom", "horaires_automate_24_24",
          "carburants_rupture_temporaire"]
FIELDS += [f"{f}_prix" for f in FUELS] + [f"{f}_maj" for f in FUELS]

URL = ("https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/"
       "prix-des-carburants-en-france-flux-instantane-v2/exports/json?select="
       + ",".join(FIELDS))

OUT = Path(__file__).resolve().parent.parent / "public" / "data" / "stations.json"


def download(url, attempts=3):
    for n in range(1, attempts + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "gps-essence/1.0"})
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            print(f"Tentative {n}/{attempts} échouée : {e}", file=sys.stderr)
            if n == attempts:
                raise
            time.sleep(10 * n)


def to_ts(iso):
    return int(datetime.fromisoformat(iso).timestamp())


def main():
    raw = download(URL)
    now = int(time.time())
    min_ts = now - MAX_AGE_DAYS * 86400
    stations = []

    for r in raw:
        geom = r.get("geom") or {}
        lat, lon = geom.get("lat"), geom.get("lon")
        # Quelques stations ont des coordonnées absentes ou aberrantes
        if lat is None or lon is None or not (-90 <= lat <= 90) or lat == 0:
            continue
        ruptures = set((r.get("carburants_rupture_temporaire") or "").split(";"))
        prices = {}
        for f in FUELS:
            prix, maj = r.get(f"{f}_prix"), r.get(f"{f}_maj")
            if not prix or not maj or FUEL_LABELS[f] in ruptures:
                continue
            ts = to_ts(maj)
            if ts < min_ts:
                continue
            prices[f] = [round(float(prix), 3), ts]
        if not prices:
            continue
        stations.append({
            "i": r["id"],
            "la": round(lat, 5),
            "lo": round(lon, 5),
            "a": (r.get("adresse") or "").strip(),
            "v": (r.get("ville") or "").strip(),
            "c": r.get("cp") or "",
            "h": 1 if r.get("horaires_automate_24_24") == "Oui" else 0,
            "p": prices,
        })

    if len(stations) < 1000:
        sys.exit(f"Seulement {len(stations)} stations valides : flux suspect, abandon.")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"updated": now, "stations": stations},
                              ensure_ascii=False, separators=(",", ":")))
    print(f"{len(stations)} stations écrites dans {OUT} ({OUT.stat().st_size // 1024} Ko)")


if __name__ == "__main__":
    main()
