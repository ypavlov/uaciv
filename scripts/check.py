"""Check the saved UACiv release against the July 2026 city register."""
import collections
import csv
import json
import math
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "web/data"
REGIONS = set("01 05 07 12 14 18 21 23 26 32 35 44 46 48 51 53 56 59 61 63 65 68 71 73 74 80 85".split())


def read(name):
    return json.loads((DATA / f"{name}.json").read_text())


def check_population(record):
    if record is None:
        return "missing"
    assert isinstance(record["value"], int) and record["value"] > 0, record
    assert record["date"], record
    assert urlparse(record["source"]).scheme in {"https", "http"}, record
    return record["date"]


def main():
    atlas, cities, totals = read("map"), read("cities"), read("population")
    regions = atlas["regions"]
    assert len(regions) == 27 and {r["id"] for r in regions} == REGIONS
    assert atlas["grid"]["radius"] == 5
    for region in regions:
        geom = region["geometry"]
        assert geom["type"] in {"MultiPolygon", "Polygon"} and geom["coordinates"], region["id"]
        assert region["name"], region["id"]
    cells = atlas["cells"]
    cell_coords = {(c["row"], c["col"]) for c in cells}
    assert len(cells) >= 8500 and len(cell_coords) == len(cells)
    assert {cell["regionId"] for cell in cells} == REGIONS, "Hexes must cover all 27 regions"
    assert atlas["rivers"]
    assert len(cities) == 463, "Expected July 2026 KATOTTG city coverage"
    ids = [c["id"] for c in cities]
    assert len(set(ids)) == len(ids)
    footprints = read("city-cells")
    assert footprints.keys() <= set(ids), "Unknown city in the hex footprints"
    for id, coords in footprints.items():
        unique = {tuple(coord) for coord in coords}
        assert unique and len(unique) == len(coords) and unique <= cell_coords, id
    with (ROOT / "data/raw/cities/register.csv").open(encoding="utf-8", newline="") as file:
        expected = {row["code"]: row["name"] for row in csv.DictReader(file)}
    assert {c["id"]: c["name"] for c in cities} == expected, "City register mismatch"
    coverage = collections.Counter()
    for city in cities:
        assert city["id"].startswith("UA") and len(city["id"]) == 19, city
        assert city["regionId"] in REGIONS and city["name"]
        assert 21 < city["lon"] < 41 and 44 < city["lat"] < 53, city
        assert all(math.isfinite(city[k]) for k in ("lon", "lat")), city
        coverage[check_population(city["population"])] += 1
    by_name = {(c["name"], c["regionId"]): c for c in cities}
    for key in [("Київ","80"), ("Севастополь","85"), ("Сімферополь","01"),
                ("Ялта","01"), ("Керч","01"), ("Донецьк","14"), ("Луганськ","44")]:
        assert key in by_name, key
    assert "Кіровоград" in by_name["Кропивницький", "35"]["aliases"]
    for key in [("Одеса", "51"), ("Київ", "80"), ("Львів", "46"), ("Харків", "63")]:
        assert len(footprints.get(by_name[key]["id"], [])) > 1, key
    simferopol = by_name["Сімферополь", "01"]["id"]
    assert footprints.get(simferopol) == [[110, 104], [111, 103], [111, 104]], "Simferopol city hexes"
    assert set(totals) == REGIONS
    for record in totals.values():
        check_population(record)
    print(f"{len(regions)} regions, {len(cities)} cities, {len(cells)} hexes, {len(atlas['rivers'])} river geometries")
    print("Cities by population date:", dict(sorted(coverage.items())))


if __name__ == "__main__":
    main()
