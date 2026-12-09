#!/usr/bin/env python3
"""Build static city and regional population JSON from the checked-in source extracts."""

import csv
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw/cities"
OUTPUT = ROOT / "web/data"
SOURCE = "https://stat.gov.ua/sites/default/files/2026-09/"
COORDINATES = {"UA01160330010074014": (44.95, 34.10)}  # UNGEGN city 1190.
MISSING = {"UA32000000010085013", "UA32000000020050699"}  # Dashes in the 2022 table.
# Different geography in the historical publication and one printed spelling/OCR variant.
POPULATION_KEYS = {
    "UA01020210010017308": ("85", "Інкерман"),
    "UA12020210010051215": ("12", "Підгородне"),
    "UA18040250010085012": ("18", "Короcтишів"),
}


def read_csv(name):
    with (RAW / name).open(encoding="utf-8", newline="") as file:
        return list(csv.DictReader(file))


def key(region, name):
    return region, name.replace("’", "'").casefold()


def write_json(path, rows):
    if isinstance(rows, list):
        lines = [json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in rows]
        path.write_text("[\n" + ",\n".join(lines) + "\n]\n", encoding="utf-8")
    else:
        path.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main():
    aliases = defaultdict(list)
    for row in read_csv("aliases.csv"):
        aliases[row["code"]].append(row["alias"])

    city_population = {}
    region_population = {}
    for year in (2014, 2022):
        for row in read_csv(f"population-{year}.csv"):
            population = {
                "value": int(row["value"]),
                "date": f"{year}-01-01",
                "source": f"{SOURCE}zb_chnas_{year % 100:02d}.pdf#page={row['page']}",
            }
            if row["kind"] == "region":
                index, lookup = region_population, row["region"]
            else:
                index, lookup = city_population, key(row["region"], row["name"])
            if lookup in index:
                raise ValueError(f"Duplicate population record {lookup}.")
            index[lookup] = population

    cities = []
    used_population = set()
    ids = set()
    for row in read_csv("register.csv"):
        id, name = row["code"], row["name"]
        region = id[2:4]
        if id in ids or not re.fullmatch(r"UA\d{17}", id):
            raise ValueError(f"Invalid or repeated city code {id}.")
        ids.add(id)
        if id in COORDINATES:
            lat, lon = COORDINATES[id]
        else:
            lat, lon = float(row["lat"]), float(row["lon"])
        if not (44.3 <= lat <= 52.5 and 22 <= lon <= 40.3):
            raise ValueError(f"Coordinates outside the Ukraine extent for {id}.")

        candidates = [key(region, label) for label in [name, *aliases[id]]]
        if id in POPULATION_KEYS:
            candidates.insert(0, key(*POPULATION_KEYS[id]))
        matched = next((candidate for candidate in candidates if candidate in city_population), None)
        if matched and matched in used_population:
            raise ValueError(f"Population record reused for {id}.")
        if matched:
            used_population.add(matched)
        population = city_population.get(matched)
        if population is None and id not in MISSING:
            raise ValueError(f"Unexpected missing population for {id} {name}.")
        cities.append({
            "id": id, "name": name, "regionId": region, "lat": lat, "lon": lon,
            "district": row["district"] or None, "community": row["community"] or None,
            "aliases": aliases[id], "population": population,
        })

    if len(cities) != 463 or len(region_population) != 27:
        raise ValueError("Unexpected counts for the pinned register edition.")
    if {city["regionId"] for city in cities} != region_population.keys():
        raise ValueError("City and population regions disagree.")
    if city_population.keys() - used_population:
        raise ValueError(f"Unmatched population rows {city_population.keys() - used_population}.")

    OUTPUT.mkdir(parents=True, exist_ok=True)
    write_json(OUTPUT / "cities.json", cities)
    write_json(OUTPUT / "population.json", dict(sorted(region_population.items())))
    city_dates = Counter(city["population"]["date"] if city["population"] else "missing" for city in cities)
    region_dates = Counter(population["date"] for population in region_population.values())
    print(f"{len(cities)} cities across {len(region_population)} regions")
    print("City population coverage", dict(sorted(city_dates.items())))
    print("Region population coverage", dict(sorted(region_dates.items())))


if __name__ == "__main__":
    main()
