# /// script
# requires-python = ">=3.11"
# dependencies = ["duckdb==1.5.4", "numpy==2.4.0", "shapely==2.1.2", "pmtiles==3.8.2"]
# ///
"""Build the country and region boundary tiles, and the region names.

Source: the divisions theme of Overture Maps, mostly OpenStreetMap (ODbL).
Writes output/regions/regions-<release>.pmtiles and shared/region-names.json,
with its copy in the iOS app.

One zoom level of vector tiles, never simplified: a tile holds, clipped to its
square and a small margin, each region that touches it. Territorial waters
belong to their region. See docs/activity-regions.md.
"""

import functools
import gzip
import json
import math
import os
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import duckdb
import numpy as np
import shapely
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "output/regions"
CONFIG = json.loads((ROOT / "shared/regions.json").read_text())
ZOOM, EXTENT, MARGIN = CONFIG["zoom"], CONFIG["extent"], CONFIG["margin"]
SOURCE = (
    f"s3://overturemaps-us-west-2/release/{CONFIG['source']}"
    "/theme=divisions/type=division_area/*"
)
ATTRIBUTION = (
    '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, '
    '<a href="https://overturemaps.org">Overture Maps Foundation</a>'
)
# Below this median area (km²) a country's regions are municipalities, and
# only the country is told.
LEAST_REGION_KM2 = 500
# Overture gives disputed and dependent areas codes of its own. These have an
# ISO 3166-1 code; the others are left out: unknown rather than decided here.
ISO_CODES = {"XG": "PS", "XW": "PS", "XJ": "SJ", "XE": "BQ", "XS": "BQ"}
# Where the source lists another language before the usual name.
NAMES = {"IT-88": "Sardegna"}
LATIN = "".join(map(chr, [*range(0x20, 0x250), *range(0x1E00, 0x1F00)])) + "ʻʼ’‘–"


def read_source():
    """The areas that together cover all land and territorial waters."""
    cache = OUTPUT / f"overture-{CONFIG['source']}.parquet"
    db = duckdb.connect()
    db.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial")
    db.execute("SET s3_region='us-west-2'; SET geometry_always_xy=true")
    if not cache.exists():
        part = cache.with_suffix(".part")
        db.execute(
            f"""COPY (SELECT subtype, country, region, names.primary AS name,
              names.common['en'] AS english, is_land, is_territorial, geometry
            FROM read_parquet('{SOURCE}', hive_partitioning=true)
            WHERE subtype IN ('country', 'dependency', 'region'))
            TO '{part}' (FORMAT parquet)"""
        )
        part.rename(cache)
    return db.execute(
        f"""WITH area AS (SELECT * FROM '{cache}'),
          coarse AS (
            SELECT country FROM area WHERE subtype = 'region' AND is_land
            GROUP BY country
            HAVING median(ST_Area_Spheroid(geometry)) / 1e6 >= {LEAST_REGION_KM2})
        SELECT country, CASE WHEN subtype = 'region' THEN region END, name,
          english, ST_AsWKB(geometry)::BLOB
        FROM area WHERE is_territorial
          AND (subtype = 'region') = (country IN (FROM coarse))
        ORDER BY ALL"""
    ).fetchall()


def country_code(code):
    code = ISO_CODES.get(code, code)
    private = code[0] == "X" and code != "XK"  # XK (Kosovo) is in common use.
    return None if private or code == "CP" else code


def display_name(name, english):
    """The local name, or the English one where that is not in Latin script.
    Of a name in several languages, the English one or else the first."""
    if not all(character in LATIN for character in name):
        return english or name
    variants = [part.strip() for part in re.split(r"/| - ", name)]
    return english if english in variants else variants[0]


def varints(values):
    """Protocol buffer varints of non-negative integers."""
    values = np.asarray(values, dtype=np.uint64)
    length = np.ones(len(values), dtype=np.int64)
    for size in range(1, 10):
        length += values >= np.uint64(1) << np.uint64(7 * size)
    start = np.cumsum(length) - length
    out = np.zeros(int(length.sum()), dtype=np.uint8)
    for index in range(int(length.max(initial=0))):
        more = length > index
        byte = (values[more] >> np.uint64(7 * index)) & np.uint64(127)
        out[start[more] + index] = byte.astype(np.uint8)
        out[start[length > index + 1] + index] |= 128
    return out.tobytes()


def field(number, payload):
    return varints([number << 3 | 2, len(payload)]) + payload


def zigzag(values):
    return (values << 1) ^ (values >> 63)


def encode_rings(rings):
    """MVT polygon commands of closed integer rings."""
    commands, position = [], np.zeros((1, 2), dtype=np.int64)
    for ring in rings:
        points = ring[:-1]
        deltas = zigzag(np.diff(points, axis=0, prepend=position)).ravel()
        commands += [[9], deltas[:2], [(len(points) - 1) << 3 | 2], deltas[2:], [15]]
        position = points[-1:]
    return varints(np.concatenate(commands))


def integer_rings(shape, x, y):
    """The polygon rings of a clipped shape in tile coordinates: rounded,
    without repeated points, outer rings first and positive in area."""
    for part in shapely.get_parts(shape):
        if part.geom_type != "Polygon":
            continue
        for index, ring in enumerate(shapely.get_rings(part)):
            points = np.rint(
                (shapely.get_coordinates(ring) - (x, y)) * EXTENT
            ).astype(np.int64)
            keep = np.append(True, np.any(np.diff(points, axis=0) != 0, axis=1))
            points = points[keep]
            if len(points) < 4:
                if index == 0:
                    break  # The part is smaller than a grid cell.
                continue
            a, b = points[:-1], points[1:]
            area = int((a[:, 0] * b[:, 1] - b[:, 0] * a[:, 1]).sum())
            if area == 0:
                if index == 0:
                    break
                continue
            yield points if (area > 0) == (index == 0) else points[::-1]


def tiles_of(area):
    """One region in every tile it touches, as (tile ID, encoded rings)."""
    code, wkb = area
    size = 2**ZOOM

    def project(points):
        latitude = np.radians(np.clip(points[:, 1], -85.05, 85.05))
        return np.column_stack(
            (
                (points[:, 0] / 360 + 0.5) * size,
                (0.5 - np.arcsinh(np.tan(latitude)) / (2 * math.pi)) * size,
            )
        )

    shape = shapely.transform(shapely.from_wkb(wkb), project)
    if not shape.is_valid:
        shape = shapely.make_valid(shape, method="structure", keep_collapsed=False)
    margin = MARGIN / EXTENT
    found = []

    def split(piece, x, y, width):
        """Clip by halves, so that no tile is cut from the whole region."""
        box = (x - margin, y - margin, x + width + margin, y + width + margin)
        piece = shapely.clip_by_rect(piece, *box)
        if piece.is_empty:
            return
        if width > 1:
            half = width // 2
            for dx in (0, half):
                for dy in (0, half):
                    split(piece, x + dx, y + dy, half)
            return
        rings = list(integer_rings(piece, x, y))
        if rings:
            found.append((zxy_to_tileid(ZOOM, x, y), encode_rings(rings)))

    split(shape, 0, 0, size)
    return code, found


@functools.lru_cache(maxsize=4096)  # Most tiles lie wholly inside one region.
def encode_tile(layer, features):
    """One MVT tile whose features carry their region as `code`."""
    body = field(1, layer.encode())
    for index, (_, geometry) in enumerate(features):
        tags = field(2, varints([0, index]))
        body += field(2, tags + varints([3 << 3, 3]) + field(4, geometry))
    body += field(3, b"code")
    for code, _ in features:
        body += field(4, field(1, code.encode()))
    body += varints([5 << 3, EXTENT, 15 << 3, 2])
    return gzip.compress(field(3, body), mtime=0)


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    names, areas = {}, []
    for country, region, name, english, wkb in read_source():
        country = country_code(country)
        if country is None:
            continue
        # A few regions have no ISO 3166-2 code: there only the country is known.
        areas.append((region or country, bytes(wkb)))
        if region:
            if region.split("-")[0] != country or region in names:
                raise ValueError(f"Unexpected region {region} in {country}")
            names[region] = NAMES.get(region) or display_name(name, english)
    print(len(areas), "areas,", len(names), "named regions", flush=True)

    tiles = {}
    areas.sort(key=lambda area: -len(area[1]))
    with ProcessPoolExecutor(max(1, (os.cpu_count() or 2) - 2)) as pool:
        for code, found in pool.map(tiles_of, areas):
            for tile, geometry in found:
                tiles.setdefault(tile, []).append((code, geometry))

    path = OUTPUT / f"regions-{CONFIG['release']}.pmtiles"
    part = path.with_suffix(".part")
    largest = 0
    with part.open("wb") as stream:
        writer = Writer(stream)
        for tile in sorted(tiles):
            data = encode_tile(CONFIG["layer"], tuple(sorted(tiles[tile])))
            largest = max(largest, len(data))
            writer.write_tile(tile, data)
        writer.finalize(
            {
                "tile_type": TileType.MVT,
                "tile_compression": Compression.GZIP,
                "min_zoom": ZOOM,
                "max_zoom": ZOOM,
                "min_lon_e7": -1800000000,
                "max_lon_e7": 1800000000,
                "min_lat_e7": -850000000,
                "max_lat_e7": 850000000,
                "center_zoom": ZOOM,
                "center_lon_e7": 83000000,
                "center_lat_e7": 468000000,
            },
            {
                "name": f"regions-{CONFIG['release']}",
                "attribution": ATTRIBUTION,
                "vector_layers": [
                    {
                        "id": CONFIG["layer"],
                        "fields": {"code": "String"},
                        "minzoom": ZOOM,
                        "maxzoom": ZOOM,
                    }
                ],
            },
        )
    part.replace(path)
    text = json.dumps(dict(sorted(names.items())), ensure_ascii=False, indent=2) + "\n"
    for target in (
        "shared/region-names.json",
        "ios/ActivityMap/ActivityMap/Resources/RegionNames.json",
    ):
        (ROOT / target).write_text(text)
    print(
        f"{path.name}: {len(tiles)} tiles, {path.stat().st_size} bytes,"
        f" largest tile {largest} bytes"
    )


if __name__ == "__main__":
    sys.exit(main())
