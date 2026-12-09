#!/usr/bin/env python3
"""Extract compact, reviewable inputs from the pinned XLSX, CSV, and PDF sources."""

import argparse
import csv
import re
import subprocess
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw/cities"


def register_rows(filename):
    ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with ZipFile(filename) as workbook:
        strings = ET.fromstring(workbook.read("xl/sharedStrings.xml"))
        values = ["".join(t.text or "" for t in item.findall(".//s:t", ns)) for item in strings]
        sheet = ET.fromstring(workbook.read("xl/worksheets/sheet1.xml"))

    for row in sheet.findall(".//s:row", ns):
        cells = {}
        for cell in row.findall("s:c", ns):
            value = cell.findtext("s:v", namespaces=ns)
            if value is not None and cell.get("t") == "s":
                cells[cell.attrib["r"][0]] = values[int(value)].strip()
        if re.fullmatch(r"UA\d{17}", cells.get("A", "")):
            yield next(cells[key] for key in "EDCBA" if key in cells), cells


def write_csv(name, columns, rows):
    with (RAW / name).open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(columns)
        writer.writerows(rows)


def extract_register(register, geodata):
    official = dict(register_rows(register))
    with geodata.open(encoding="utf-8-sig", newline="") as file:
        coordinates = {row["code"]: row for row in csv.DictReader(file)}
    if official.keys() != coordinates.keys():
        raise ValueError("Official and ua-geo editions have different code inventories.")

    output = []
    regions = {}
    for code, cells in sorted(official.items()):
        name, category = cells["G"], cells["F"]
        if category in ("K", "O"):
            regions[code[2:4]] = name
        if category not in ("K", "M"):
            continue
        geo = coordinates[code]
        if (name, category) != (geo["name"], geo["category"]):
            raise ValueError(f"Official city entry disagrees with ua-geo for {code}.")
        district = (
            official[cells["B"]]["G"] + " район"
            if "B" in cells and official[cells["B"]]["F"] == "P" else ""
        )
        community = (
            coordinates[cells["C"]]["full_name"]
            if "C" in cells and official[cells["C"]]["F"] == "H" else ""
        )
        output.append((code, name, category, district, community, geo["lat"], geo["lon"]))
    write_csv("register.csv", ("code", "name", "category", "district", "community", "lat", "lon"), output)
    return regions


def pdf_text(path):
    return subprocess.check_output(["pdftotext", "-layout", str(path), "-"], text=True)


def extract_population_2022(filename, regions):
    text = pdf_text(filename)
    start = text.index("Population by regions, districts, cities and towns (by estimate)")
    end = text.index("6. Чисельність наявного населення в розрізі регіонів", start)
    names = {name + " область": id for id, name in regions.items() if id not in ("01", "80", "85")}
    rows = []
    region = ""
    district = ""
    for page, content in enumerate(text[:end].split("\f"), start=1):
        if page < text[:start].count("\f") + 1:
            continue
        content = re.sub(
            r"(?m)^\s*м\. Володимир +city Volodymyr\n +([0-9]+)\n +\(Володимир-Волинський\).*$",
            r"    м. Володимир    \1    city Volodymyr",
            content,
        )
        for line in content.splitlines():
            parts = re.split(r"\s{2,}", line.strip())
            if len(parts) < 2 or not parts[1].isdigit():
                continue
            name, value = parts[:2]
            if name in names:
                region, district = names[name], ""
                rows.append((region, "region", name, district, value, page))
            elif name.endswith(" район"):
                district = name
            elif name.replace(" ", "") == "м.Київ":
                rows.extend(("80", kind, "Київ", "", value, page) for kind in ("region", "city"))
            elif match := re.fullmatch(r"(м\.|смт)\s*(.+)", name):
                kind = "city" if match[1] == "м." else "town"
                if kind == "city" or (region, match[2], district) in {
                    ("07", "Олика", "Луцький район"),
                    ("63", "Слобожанське", "Чугуївський район"),
                }:
                    rows.append((region, kind, match[2], district, value, page))
    write_csv("population-2022.csv", ("region", "kind", "name", "district", "value", "page"), rows)
    print("2022 population rows", dict(Counter(row[1] for row in rows)))


def extract_population_2014(filename):
    pages = pdf_text(filename).split("\f")
    rows = []
    region = "85"
    for page in range(36, 40):
        for line in pages[page - 1].splitlines():
            parts = re.split(r"\s{2,}", line.strip())
            if len(parts) != 4 or not all(part.replace(" ", "").isdigit() for part in parts[1:]):
                continue
            name, value = parts[0], parts[3].replace(" ", "")
            if name == "Автономна Республіка Крим":
                region = "01"
            elif name == "Вінницька область":
                break
            if name in ("Автономна Республіка Крим", "Севастополь (міськрада)"):
                rows.append((region, "region", name, "", value, page))
            elif match := re.fullmatch(r"м\.\s*(.+)", name):
                if match[1] != "Київ":
                    rows.append((region, "city", match[1], "", value, page))
    write_csv("population-2014.csv", ("region", "kind", "name", "district", "value", "page"), rows)
    print("2014 population rows", dict(Counter(row[1] for row in rows)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("register", type=Path, help="Ministry register XLSX from 2026-07-07")
    parser.add_argument("geodata", type=Path, help="ua-geo data/out/katottg.csv")
    parser.add_argument("population_2022", type=Path)
    parser.add_argument("population_2014", type=Path)
    args = parser.parse_args()
    RAW.mkdir(parents=True, exist_ok=True)
    regions = extract_register(args.register, args.geodata)
    extract_population_2022(args.population_2022, regions)
    extract_population_2014(args.population_2014)


if __name__ == "__main__":
    main()
