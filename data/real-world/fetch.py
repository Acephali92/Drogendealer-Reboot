#!/usr/bin/env python3
"""
Abruf der realen Daten für ADR-025 / T-128 (nur Info im Spiel, kein Einfluss auf die Spielmechanik).

Lädt die Rohdaten von den Original-Quellen, filtert sie auf die Spielstädte bzw. deren Länder und
schreibt je Datensatz eine JSON-Datei mit Quelle, Lizenz, Abrufdatum und Bearbeitungshinweis.
Zur Laufzeit liest das Spiel nur diese Dateien, es fragt keine externe API ab.

    python3 data/real-world/fetch.py            # schreibt data/real-world/*.json

Nur Python-Standardbibliothek. Lizenzbelege: data/real-world/README.md.
"""
from __future__ import annotations

import csv
import datetime as dt
import hashlib
import io
import json
import pathlib
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
UA = {"User-Agent": "drogendealer-reboot-data-fetch/1.0 (non-commercial game project)"}

# Spielstädte: Schlüssel wie in docs/game-design/parameters.toml ([city.*]) und Eurostat-Code (urb_cpop1).
# Die acht neuen Städte aus T-127 tragen vorläufige Schlüssel; sie werden mit dem T-127-PR abgeglichen.
CITIES = [
    # key, Anzeigename, ISO-3166-Alpha-2, Eurostat-Stadtcode, vorläufig?
    ("berlin", "Berlin", "DE", "DE001C", False),
    ("hamburg", "Hamburg", "DE", "DE002C", False),
    ("muenchen", "München", "DE", "DE003C", False),
    ("koeln", "Köln", "DE", "DE004C", False),
    ("frankfurt", "Frankfurt am Main", "DE", "DE005C", False),
    ("leipzig", "Leipzig", "DE", "DE008C", False),
    ("amsterdam", "Amsterdam", "NL", "NL001C", False),
    ("rotterdam", "Rotterdam", "NL", "NL037C", False),
    ("mailand", "Mailand", "IT", "IT002C", False),
    ("paris", "Paris", "FR", "FR001C", False),
    ("wien", "Wien", "AT", "AT001C", False),
    ("barcelona", "Barcelona", "ES", "ES002C", False),
    ("antwerpen", "Antwerpen", "BE", "BE002C", False),
    ("prag", "Prag", "CZ", "CZ001C", False),
    ("lissabon", "Lissabon", "PT", "PT001C", False),
    ("kopenhagen", "Kopenhagen", "DK", "DK001C", False),
]

EURO_AREA = {"DE", "NL", "IT", "FR", "AT", "ES", "BE", "PT"}
BIG_MAC_ISO3 = {"CZ": "CZE", "DK": "DNK"}  # Euro-Länder stehen im Index nur gesammelt als "EUZ" (Euro area)

BIG_MAC_URL = "https://raw.githubusercontent.com/TheEconomist/big-mac-data/master/output-data/big-mac-full-index.csv"
# Fallback, wenn urb_cpop1 für eine Stadt nur alte Werte hat: NUTS-3-Region, die der Stadt entspricht.
NUTS3_FALLBACK = {
    "wien": "AT130",  # urb_cpop1 AT001C endet 2014; NUTS 3 AT130 "Wien" = Stadt Wien
    "kopenhagen": "DK011",  # urb_cpop1 DK001C endet 2013; NUTS 3 DK011 "Byen København" (Kernstadt mit Nachbargemeinden)
}
MIN_YEAR = 2018
EUROSTAT_NUTS3_URL = (
    "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_r_pjanaggr3"
    "?format=JSON&lang=EN&sex=T&age=TOTAL&sinceTimePeriod=2015"
)
EUROSTAT_URL = (
    "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/urb_cpop1"
    "?format=JSON&lang=EN&indic_ur=DE1001V" + "".join(f"&time={y}" for y in range(2015, 2026))
)


def get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read()


def meta(source: str, url: str, licence: str, licence_name: str, licence_url: str, attribution: str, notes: str, raw: bytes) -> dict:
    return {
        "source": source,
        "url": url,
        "license": licence,
        "license_name": licence_name,
        "license_url": licence_url,
        "attribution": attribution,
        "retrieved": dt.date.today().isoformat(),
        "raw_sha256": hashlib.sha256(raw).hexdigest(),
        "notes": notes,
        "game_mechanics": False,
    }


def big_mac() -> dict:
    raw = get(BIG_MAC_URL)
    rows = list(csv.DictReader(io.StringIO(raw.decode("utf-8"))))
    latest = max(r["date"] for r in rows)
    by_iso = {r["iso_a3"]: r for r in rows if r["date"] == latest}
    data = {}
    for country in sorted({c[2] for c in CITIES}):
        iso3 = "EUZ" if country in EURO_AREA else BIG_MAC_ISO3[country]
        r = by_iso[iso3]
        # Nur von The Economist erzeugte Werte (CC BY 4.0): Preis in US-Dollar und Abweichung zum Euro.
        # Lokale Preise (McDonald's) und Wechselkurse (Drittanbieter) bleiben bewusst weg.
        data[country] = {
            "index_entity": r["name"],
            "date": latest,
            "dollar_price": round(float(r["dollar_price"]), 2),
            "eur_raw_valuation": round(float(r["EUR_raw"]), 4),
        }
    return {
        **meta(
            "The Economist, Big Mac index",
            "https://github.com/TheEconomist/big-mac-data",
            "CC BY 4.0 (Daten von The Economist); Software MIT",
            "CC BY 4.0",
            "https://creativecommons.org/licenses/by/4.0/",
            "Quelle: The Economist, Big-Mac-Index (CC BY 4.0), Auszug und Rundung durch das Projekt",
            "Neuester Stand je Land. Euro-Länder stehen im Index nur als 'Euro area'. Übernommen sind nur von "
            "The Economist erzeugte Werte (dollar_price = Big-Mac-Preis in US-Dollar, eur_raw_valuation = "
            "Über-/Unterbewertung gegenüber dem Euro). Lokalpreise und Wechselkurse sind Drittdaten und fehlen bewusst.",
            raw,
        ),
        "data": data,
    }


def nuts3_latest(geo: str) -> tuple[int, int, bytes]:
    raw = get(f"{EUROSTAT_NUTS3_URL}&geo={geo}")
    js = json.loads(raw)
    inv = {v: k for k, v in js["dimension"]["time"]["category"]["index"].items()}
    ntime = js["size"][-1]
    year, pop = max((int(inv[int(pos) % ntime]), v) for pos, v in js["value"].items())
    return year, int(pop), raw


def city_population() -> dict:
    raw = get(EUROSTAT_URL)
    js = json.loads(raw)
    raws = [raw]
    dims = js["id"]
    size = js["size"]
    idx = {d: js["dimension"][d]["category"]["index"] for d in dims}
    labels = js["dimension"]["cities"]["category"]["label"]
    years = sorted(idx["time"], key=lambda y: idx["time"][y])

    def value(city: str, year: str):
        pos = 0
        for d, n in zip(dims, size):
            i = {"cities": idx["cities"][city], "time": idx["time"][year]}.get(d, 0)
            pos = pos * n + i
        return js["value"].get(str(pos))

    data = {}
    for key, name, country, code, provisional in CITIES:
        found = [(int(y), int(value(code, y))) for y in years if value(code, y) is not None]
        entry = {"name": name, "country": country, "provisional_key": provisional}
        if found and found[-1][0] >= MIN_YEAR:
            year, pop = found[-1]
            entry |= {"population": pop, "year": year, "eurostat_dataset": "urb_cpop1", "eurostat_code": code, "eurostat_label": labels[code]}
        elif key in NUTS3_FALLBACK:
            year, pop, r = nuts3_latest(NUTS3_FALLBACK[key])
            raws.append(r)
            geo = NUTS3_FALLBACK[key]
            label = json.loads(r)["dimension"]["geo"]["category"]["label"][geo]
            entry |= {"population": pop, "year": year, "eurostat_dataset": "demo_r_pjanaggr3", "eurostat_code": geo,
                      "eurostat_label": f"NUTS 3 {geo} {label}"}
        else:
            raise SystemExit(f"Eurostat urb_cpop1: kein aktueller Wert (>= {MIN_YEAR}) für {code} ({name}) und kein Fallback")
        data[key] = entry
    return {
        **meta(
            "Eurostat, Population on 1 January by age groups and sex – cities and greater cities (urb_cpop1)",
            "https://ec.europa.eu/eurostat/databrowser/view/urb_cpop1/default/table",
            "Wiederverwendung mit Quellenangabe erlaubt (Eurostat-Copyright, Beschluss 2011/833/EU)",
            "Eurostat-Copyright",
            "https://ec.europa.eu/eurostat/web/main/help/copyright-notice",
            "Quelle: Eurostat (urb_cpop1), Auszug durch das Projekt",
            "Einwohner am 1. Januar, Indikator DE1001V, jeweils neuestes verfügbares Jahr ab 2018. "
            "Abgrenzung je nach Stadt verschieden: Stadtgrenze oder 'greater city' (siehe eurostat_label), die Werte "
            "sind deshalb nur bedingt vergleichbar. Für Wien (urb_cpop1 bis 2014) und Kopenhagen (bis 2013) stammt "
            "der Wert aus der NUTS-3-Region in demo_r_pjanaggr3 (Wien = Stadt; Byen København = Kernstadt mit "
            "Nachbargemeinden).",
            b"".join(raws),
        ),
        "updated_at_source": js.get("updated"),
        "data": data,
    }


def main() -> None:
    for name, build in (("big-mac-index.json", big_mac), ("city-population.json", city_population)):
        out = HERE / name
        out.write_text(json.dumps(build(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"geschrieben: {out.relative_to(HERE.parent.parent)}")


if __name__ == "__main__":
    main()
