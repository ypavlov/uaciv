#!/usr/bin/env python3
"""Build the offline Ukrainian geography layer from the inputs in data/raw/geo."""

from array import array
from collections import Counter, defaultdict
from csv import reader
import gzip
import json
from math import asin, atan2, ceil, cos, degrees, floor, hypot, radians, sin, sqrt
from pathlib import Path
import struct
from zipfile import ZipFile

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/raw/geo"
OUTPUT = ROOT / "web/data/map.json"
CITY_BOUNDARIES = ROOT / "data/raw/cities/ua-geo-city-boundaries.geojson.gz"
RADIUS = 5
WIDTH = sqrt(3) * RADIUS
HEIGHT = 1.5 * RADIUS
EARTH = 6371.0088
PARAMETERS = {"lat1": 45, "lat2": 52, "lat0": 49, "lon0": 31}
N = (sin(radians(PARAMETERS["lat1"])) + sin(radians(PARAMETERS["lat2"]))) / 2
C = cos(radians(PARAMETERS["lat1"])) ** 2 + 2 * N * sin(radians(PARAMETERS["lat1"]))
RHO0 = EARTH * sqrt(C - 2 * N * sin(radians(PARAMETERS["lat0"]))) / N
CENTERS = {
    "01": "Сімферополь", "05": "Вінниця", "07": "Луцьк", "12": "Дніпро",
    "14": "Донецьк", "18": "Житомир", "21": "Ужгород", "23": "Запоріжжя",
    "26": "Івано-Франківськ", "32": "Київ", "35": "Кропивницький",
    "44": "Луганськ", "46": "Львів", "48": "Миколаїв", "51": "Одеса",
    "53": "Полтава", "56": "Рівне", "59": "Суми", "61": "Тернопіль",
    "63": "Харків", "65": "Херсон", "68": "Хмельницький", "71": "Черкаси",
    "73": "Чернівці", "74": "Чернігів", "80": "Київ", "85": "Севастополь",
}
SOURCES = [
    {"name": "OCHA COD-AB Ukraine, ADM0 / ADM1", "url": "https://data.humdata.org/dataset/cod-ab-ukr"},
    {"name": "Natural Earth 1:10m", "url": "https://www.naturalearthdata.com/downloads/10m-physical-vectors/"},
    {"name": "ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium", "url": "https://esa-worldcover.org/en/data-access"},
    {"name": "NOAA ETOPO1", "url": "https://cwcgom.aoml.noaa.gov/erddap/griddap/etopo180.html"},
]
COVER = {10: "forest", 20: "grass", 30: "grass", 40: "cropland", 50: "built",
         60: "grass", 70: "mountain", 80: "water", 90: "wetland", 95: "wetland",
         100: "grass"}


def project(lon, lat):
    theta = N * radians(lon - PARAMETERS["lon0"])
    rho = EARTH * sqrt(C - 2 * N * sin(radians(lat))) / N
    return rho * sin(theta), RHO0 - rho * cos(theta)


def unproject(x, y):
    dy = RHO0 - y
    rho = hypot(x, dy)
    lat = asin((C - (rho * N / EARTH) ** 2) / (2 * N))
    lon = atan2(x, dy) / N
    return PARAMETERS["lon0"] + degrees(lon), degrees(lat)


def simplify(points, tolerance):
    # Iterative Ramer-Douglas-Peucker keeps the original shared border vertices.
    if len(points) < 3:
        return points
    keep = {0, len(points) - 1}
    parts = [(0, len(points) - 1)]
    while parts:
        first, last = parts.pop()
        ax, ay = points[first]
        bx, by = points[last]
        dx, dy = bx - ax, by - ay
        line_length = dx * dx + dy * dy
        max_error = tolerance * tolerance
        split = None
        for index in range(first + 1, last):
            x, y = points[index]
            t = min(1, max(0, ((x - ax) * dx + (y - ay) * dy) / line_length)) if line_length else 0
            error = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
            if error > max_error:
                max_error, split = error, index
        if split is not None:
            keep.add(split)
            parts.extend(((first, split), (split, last)))
    return [points[index] for index in sorted(keep)]


def polygons(geometry):
    if geometry["type"] == "Polygon":
        return [geometry["coordinates"]]
    return geometry["coordinates"]


def rounded(points):
    return [[round(x, 5), round(y, 5)] for x, y in points]


def simplify_polygons(shape, tolerance=0.0012):
    result = []
    for polygon in polygons(shape):
        rings = []
        for i, ring in enumerate(polygon):
            simplified = rounded(simplify(ring, tolerance))
            if len(simplified) >= 4:
                rings.append(simplified)
            elif i == 0:
                break
        if rings:
            result.append(rings)
    return {"type": "MultiPolygon", "coordinates": result}


def read_cod(level):
    with gzip.open(RAW / f"ukr_admin{level}.geojson.gz", "rt", encoding="utf-8") as f:
        return json.load(f)["features"]


def shape_records(name):
    """Read Natural Earth's PolyLine/Polygon parts and DBF attributes."""
    with ZipFile(RAW / f"{name}.zip") as archive:
        shp = archive.read(f"{name}.shp")
        dbf = archive.read(f"{name}.dbf")
    dbf_head, dbf_size = struct.unpack_from("<HH", dbf, 8)
    fields = [
        (dbf[pos:pos + 11].split(b"\0", 1)[0].decode(), dbf[pos + 16])
        for pos in range(32, dbf_head - 1, 32)
    ]
    offset = 100
    row = 0
    while offset < len(shp):
        _, length = struct.unpack_from(">II", shp, offset)
        offset += 8
        stop = offset + length * 2
        if struct.unpack_from("<I", shp, offset)[0] in (3, 5):
            part_count, point_count = struct.unpack_from("<II", shp, offset + 36)
            data_start = offset + 44 + part_count * 4
            starts = list(struct.unpack_from(f"<{part_count}I", shp, offset + 44)) + [point_count]
            points = list(struct.iter_unpack("<dd", shp[data_start:stop]))
            parts = [points[start:end] for start, end in zip(starts, starts[1:])]
            attributes = {}
            pos = dbf_head + row * dbf_size + 1
            for field, size in fields:
                attributes[field] = dbf[pos:pos + size].decode("utf-8", "replace").strip("\0 ")
                pos += size
            yield parts, attributes
        offset = stop
        row += 1


def signed_area(ring):
    return sum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(ring, ring[1:])) / 2


def crop_ring(ring, limits):
    west, south, east, north = limits
    points = ring[:-1]
    for axis, boundary, sign in ((0, west, 1), (0, east, -1), (1, south, 1), (1, north, -1)):
        if not points:
            break
        clipped = []
        prev = points[-1]
        prev_in = sign * (prev[axis] - boundary) >= 0
        for point in points:
            inside = sign * (point[axis] - boundary) >= 0
            if inside != prev_in:
                ratio = (boundary - prev[axis]) / (point[axis] - prev[axis])
                intersection = [prev[d] + ratio * (point[d] - prev[d]) for d in (0, 1)]
                clipped.append(intersection)
            if inside:
                clipped.append(point)
            prev, prev_in = point, inside
        points = clipped
    return points + points[:1]


def neighboring_land():
    result = []
    for parts, _ in shape_records("ne_10m_land"):
        polygon = None
        for ring in parts:
            outer = signed_area(ring) < 0
            cropped = crop_ring(ring, (17, 41, 45, 56))
            ring = rounded(simplify(cropped, 0.008))
            if outer:
                polygon = [ring] if len(ring) >= 4 else None
                if polygon:
                    result.append(polygon)
            elif polygon and len(ring) >= 4:
                polygon.append(ring)
    return {"type": "MultiPolygon", "coordinates": result}


def river_features():
    features = []
    for source in ("ne_10m_rivers_lake_centerlines", "ne_10m_rivers_europe"):
        for parts, properties in shape_records(source):
            for points in parts:
                candidate = []
                for point in points + [(0, 0)]:
                    lon, lat = point
                    if 22 <= lon <= 41 and 44 <= lat <= 53:
                        candidate.append(point)
                        continue
                    if len(candidate) > 1:
                        name = properties.get("name_uk") or properties.get("name") or ""
                        features.append({
                            "name": name,
                            "rank": int(properties["scalerank"]),
                            "geometry": {"type": "LineString", "coordinates": rounded(simplify(candidate, 0.0025))},
                        })
                    candidate = []
    return features


def grid_cells(outline, min_x, max_y):
    # Intersect the polygon exterior and holes with the horizontal rows of hex centers.
    crossings = {}
    for polygon in polygons(outline):
        intersections = {}
        for ring in polygon:
            projected = [project(lon, lat) for lon, lat in ring]
            for (x1, y1), (x2, y2) in zip(projected, projected[1:]):
                if y1 == y2:
                    continue
                start = ceil((max_y - max(y1, y2)) / HEIGHT)
                stop = ceil((max_y - min(y1, y2)) / HEIGHT)
                for row in range(start, stop):
                    t = (max_y - row * HEIGHT - y1) / (y2 - y1)
                    intersections.setdefault(row, []).append(x1 + (x2 - x1) * t)
        for row, xs in intersections.items():
            xs.sort()
            offset = 0.5 * (row & 1)
            spans = zip(xs[::2], xs[1::2])
            for lo, hi in spans:
                first_col = ceil((lo - min_x) / WIDTH - offset)
                last_col = floor((hi - min_x) / WIDTH - offset)
                crossings.setdefault(row, set()).update(range(first_col, last_col + 1))
    return [(row, col) for row, cols in sorted(crossings.items()) for col in sorted(cols)]


def hex_sample_rows():
    # Equal-area point lattice inside the hexagon, at 500 m spacing.
    for iy in range(-9, 10):
        dy = iy * 0.5
        half_width = min(WIDTH / 2, sqrt(3) * (RADIUS - abs(dy)))
        limit = floor(half_width / 0.5)
        yield dy, tuple(ix * 0.5 for ix in range(-limit, limit + 1))


HEX_SAMPLE_ROWS = tuple(hex_sample_rows())
HEX_SAMPLE_COUNT = sum(len(xs) for _, xs in HEX_SAMPLE_ROWS)


def horizontal_spans(polygon, y):
    intersections = []
    for ring in polygon:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
            if y1 <= y < y2 or y2 <= y < y1:
                intersections.append(x1 + (x2 - x1) * (y - y1) / (y2 - y1))
    intersections.sort()
    return zip(intersections[::2], intersections[1::2])


def city_footprint(geometries, country_cells, min_x, max_y):
    centers = {cell for shape in geometries for cell in grid_cells(shape, min_x, max_y)}
    selected = centers & country_cells
    projected = [[[project(*point) for point in ring] for ring in polygon]
                 for shape in geometries for polygon in polygons(shape)]
    xs, ys = zip(*(point for polygon in projected for point in polygon[0]))
    west, east = min(xs) - WIDTH / 2, max(xs) + WIDTH / 2
    south, north = min(ys) - RADIUS, max(ys) + RADIUS
    spans_by_y = {}
    for row, col in country_cells:
        if (row, col) in selected:
            continue
        x = min_x + WIDTH * (col + 0.5 * (row & 1))
        y = max_y - HEIGHT * row
        if not (west <= x <= east and south <= y <= north):
            continue
        covered = 0
        for dy, offsets in HEX_SAMPLE_ROWS:
            sample_y = y + dy
            if sample_y not in spans_by_y:
                spans_by_y[sample_y] = [span for polygon in projected for span in horizontal_spans(polygon, sample_y)]
            spans = spans_by_y[sample_y]
            covered += sum(any(lo <= x + dx <= hi for lo, hi in spans) for dx in offsets)
        # Keep substantial overlaps even when the city boundary misses the hex center.
        if covered * 4 >= HEX_SAMPLE_COUNT:
            selected.add((row, col))
    return sorted(selected)


def city_cells(country_cells, min_x, max_y):
    with gzip.open(CITY_BOUNDARIES, "rt", encoding="utf-8") as source:
        features = json.load(source)["features"]
    geometries = defaultdict(list)
    for feature in features:
        props = feature["properties"]
        geometries[props.get("cityCode", props["code"])].append(feature["geometry"])
    result = {}
    for code, shapes in sorted(geometries.items()):
        cells = city_footprint(shapes, country_cells, min_x, max_y)
        if cells:
            result[code] = cells
    return result


def worldcover_tiles():
    rasters = {}
    for path in sorted((RAW / "worldcover").glob("N*E*.png")):
        with Image.open(path) as img:
            rasters[int(path.stem[1:3]), int(path.stem[4:])] = (img.width, img.tobytes())
    if not rasters:
        raise ValueError("No ESA WorldCover tile overviews")
    return rasters


def cover_at(lon, lat, rasters):
    tile_lat, tile_lon = 3 * floor(lat / 3), 3 * floor(lon / 3)
    width, pixels = rasters[tile_lat, tile_lon]
    col = min(width - 1, floor((lon - tile_lon) * width / 3))
    row = min(width - 1, floor((tile_lat + 3 - lat) * width / 3))
    return COVER.get(pixels[row * width + col])


def elevation_samples(cells, min_x, max_y):
    stats = {pair: array("h") for pair in cells}
    with gzip.open(RAW / "etopo1.csv.gz", "rt") as source:
        rows = reader(source)
        next(rows)
        next(rows)
        for latitude, longitude, elevation in rows:
            x, y = project(float(longitude), float(latitude))
            x, y = x - min_x, max_y - y
            row = round(y / HEIGHT)
            # The nearest hex center lies in this row or one of the two neighboring rows.
            candidates = []
            for candidate_row in (row - 1, row, row + 1):
                offset = 0.5 * (candidate_row & 1)
                col = round(x / WIDTH - offset)
                distance = (x - (col + offset) * WIDTH) ** 2 + (y - candidate_row * HEIGHT) ** 2
                candidates.append((distance, candidate_row, col))
            _, row, col = min(candidates)
            if (row, col) in stats:
                stats[row, col].append(int(elevation))
    return stats


def terrain_at(x, y, raster, heights):
    counts = Counter()
    for dy, offsets in HEX_SAMPLE_ROWS:
        for dx in offsets:
            counts[cover_at(*unproject(x + dx, y + dy), raster)] += 1
    counts.pop(None, None)
    n = counts.total()
    if not n or not heights:
        raise ValueError(f"Raster coverage is incomplete at {unproject(x, y)}")
    terrain = counts.most_common(1)[0][0]
    land_heights = [height for height in heights if height >= 0]
    heights = (land_heights or heights) if terrain != "water" else heights
    average = sum(heights) / len(heights)
    relief = max(heights) - min(heights)
    if terrain != "water":
        if counts["built"] / n >= 0.25:
            terrain = "built"
        elif counts["wetland"] / n >= 0.24:
            terrain = "wetland"
        elif average >= 650 or average >= 350 and relief >= 400:
            terrain = "mountain"
        elif average >= 320 or average >= 180 and relief >= 130:
            terrain = "hill"
    return terrain, round(average)


def main():
    country = read_cod(0)[0]["geometry"]
    outline = simplify_polygons(country)
    positions = [project(*point) for polygon in polygons(outline) for ring in polygon for point in ring]
    min_x = floor(min(x for x, _ in positions)) - RADIUS
    max_y = ceil(max(y for _, y in positions)) + RADIUS
    index = grid_cells(country, min_x, max_y)
    country_cells = set(index)
    cell_regions = {}
    features = []
    for feature in read_cod(1):
        props = feature["properties"]
        region_id = props["adm1_srcid"].removeprefix("UA")
        geometry = feature["geometry"]
        for cell in grid_cells(geometry, min_x, max_y):
            if cell not in country_cells:
                continue
            if cell in cell_regions:
                raise ValueError(f"Hex {cell} belongs to both {cell_regions[cell]} and {region_id}")
            cell_regions[cell] = region_id
        name = props["adm1_name1"]
        if region_id not in ("01", "80", "85"):
            name += " область"
        features.append({
            "id": region_id,
            "name": name,
            "centerName": CENTERS[region_id],
            "geometry": simplify_polygons(geometry),
        })
    if {f["id"] for f in features} != CENTERS.keys() or len(features) != 27:
        raise ValueError("The map requires 27 unique ADM1 boundaries")
    if missing := country_cells - cell_regions.keys():
        raise ValueError(f"{len(missing)} hexes have no ADM1 region, including {min(missing)}")
    if set(cell_regions.values()) != CENTERS.keys():
        raise ValueError("The hex grid must cover all 27 ADM1 regions")
    raster = worldcover_tiles()
    dem = elevation_samples(index, min_x, max_y)
    cells = []
    for row, col in index:
        x, y = min_x + WIDTH * (col + 0.5 * (row & 1)), max_y - HEIGHT * row
        terrain, elevation = terrain_at(x, y, raster, dem[row, col])
        cells.append({"row": row, "col": col, "terrain": terrain, "elevation": elevation,
                      "regionId": cell_regions[row, col]})
    rivers = river_features()
    result = {
        "grid": {"radius": RADIUS, "minX": min_x, "maxY": max_y, **PARAMETERS},
        "regions": features,
        "outline": outline,
        "land": neighboring_land(),
        "rivers": rivers,
        "cells": cells,
        "sources": SOURCES,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    footprints = city_cells(country_cells, min_x, max_y)
    OUTPUT.with_name("city-cells.json").write_text(json.dumps(footprints, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(features)} regions, {len(rivers)} river segments, {len(cells)} hexes")
    print(f"{len(footprints)} cities with hexes covered by their boundaries")
    print(dict(Counter(cell["terrain"] for cell in cells)))


if __name__ == "__main__":
    main()
