# /// script
# requires-python = ">=3.11"
# dependencies = ["pyproj==3.8.0", "shapely==2.2.0", "pmtiles==3.8.2", "mapbox-vector-tile==2.3.0"]
# ///
"""Rebuild the reviewed regional snapshots. Only PMTiles go to R2."""

import gzip
import hashlib
import json
import sqlite3
import subprocess
import tempfile
import zipfile
from pathlib import Path
from urllib.request import urlopen

import mapbox_vector_tile
import pyproj
import shapely
from pmtiles.reader import MmapSource, Reader, all_tiles

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "output/ski-routes"
CONFIG = json.loads((ROOT / "shared/ski-routes.json").read_text())
REV = "e0bb9fd4e90ec9e49ba614f81b44e5b26fef4df6"
RAW = f"https://raw.githubusercontent.com/skitourenguru/Routes/{REV}"
PUBLIC = "https://download.skitourenguru.com/public"
HASHES = {
    "Switzerland_Compositions.geojson": "fb9a44082892c368c83c55cfed0a3f19a0e43b2b7c4b6ac215e5dea663e8cf4e",
    "Switzerland_Segments.geojson": "b9ea26b5162066aeec8ecb5dd58becc4b3468604608d065a812b2ce4a1dde402",
    "Austria_Compositions.geojson": "913765d482a2fc237407f3e5b92781060ef8d37fe387b6e3d0929be45b2a8227",
    "Austria_Segments.geojson": "10d8864c6dc96c12d92183e70d0dd7726387058352d3d159f304e299ddc4e717",
    "France-Alps.zip": "048949d3a9ce9fea4c2df38bac71e31977d9565dd363c9950695c562c2ff9dfe",
    "France-Pyrenees.zip": "3f7a5371842ae8e11eafd852d1b2517a3a9e6e8f7a6bd36dc71c18d0049fbf94",
}
CC = '<a href="https://creativecommons.org/licenses/by-nd/4.0/">CC BY-ND 4.0</a>'
SOURCE = f"https://github.com/skitourenguru/Routes/tree/{REV}"
FRENCH = f'<a href="{PUBLIC}/License.html">Petzl Foundation and Skitourenguru GmbH</a> · {CC}'
CREDITS = {
    "ch": f'<a href="{SOURCE}/Switzerland">©swisstopo · SAC · Skitourenguru</a>',
    "at": f'<a href="{SOURCE}/Austria">© ÖAV, DAV, AVS – Ski Touring Routes for Austria, Germany and South Tyrol</a>, {CC}',
    "fr": FRENCH,
    "pyrenees": FRENCH,
}


def fetch(name, url):
    path = OUTPUT / name
    if not path.exists():
        with urlopen(url, timeout=90) as response:
            data = response.read()
    else:
        data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != HASHES[name]:
        raise ValueError(f"Unreviewed input: {name}")
    if not path.exists():
        path.write_bytes(data)
    return path


def allowed(props):
    # Only these pinned CH/AT releases omit publication flags. Never guess a
    # new target encoding or treat an explicit null as permission.
    if "target" in props:
        raise ValueError("Review target semantics before importing this snapshot")
    return props.get("publish", 0) == 0 and props.get("ski", 1) == 1


def selected_segments(segments, compositions):
    by_id = {f["properties"]["id"]: f for f in segments}
    if len(by_id) != len(segments):
        raise ValueError("Duplicate segment ID")
    selected = set()
    for route in compositions:
        props = route["properties"]
        ids = [int(v) for v in props["segments"].split(",")]
        if not allowed(props) or not all(allowed(by_id[i]["properties"]) for i in ids):
            continue
        selected.update(ids)
    for i in sorted(selected):
        feature = by_id[i]
        props = feature["properties"]
        kind = (
            "foot"
            if props.get("foot")
            else "caution"
            if props.get("caution")
            else "ski"
        )
        yield i, shapely.geometry.shape(feature["geometry"]), kind


def raw(region):
    country, crs = {"ch": ("Switzerland", 2056), "at": ("Austria", 31287)}[region]

    def read(layer):
        name = f"{country}_{layer}.geojson"
        doc = json.loads(fetch(name, f"{RAW}/{country}/{name}").read_bytes())
        if layer == "Segments" and not doc["crs"]["properties"]["name"].endswith(
            f"::{crs}"
        ):
            raise ValueError("Unexpected segment projection")
        return doc["features"]

    return crs, selected_segments(read("Segments"), read("Compositions"))


def smoothed(region, work):
    folder = {"fr": "France-Alps", "pyrenees": "France-Pyrenees"}[region]
    archive = fetch(
        folder + ".zip", f"{PUBLIC}/{folder}/France-Ski-2026.12.24-{REV}.zip"
    )
    db = work / "segments.sqlite"
    with zipfile.ZipFile(archive) as z:
        db.write_bytes(
            z.read(folder + "-Segments-Smoothed-FootSectionsIncluded.sqlite")
        )
    table = folder.lower().replace("-", "_") + "_segments_smoothed_footsectionsincluded"
    with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as conn:
        crs = conn.execute(
            "SELECT srtext FROM spatial_ref_sys WHERE srid=50000"
        ).fetchone()[0]
        rows = conn.execute(
            f'SELECT ogc_fid, geometry, foot FROM "{table}" ORDER BY ogc_fid'
        ).fetchall()
    return crs, (
        (i, shapely.from_wkb(g), {0: "ski", 1: "foot"}[foot]) for i, g, foot in rows
    )


def verify(path, expected):
    # Decode every top-level-detail tile to catch loss from clipping or quantization.
    seen = set()
    with path.open("rb") as stream:
        source = MmapSource(stream)
        reader = Reader(source)
        if not reader.metadata().get("attribution"):
            raise ValueError("Missing source credit")
        for (z, _, _), data in all_tiles(source):
            if z == CONFIG["maxZoom"]:
                layer = mapbox_vector_tile.decode(gzip.decompress(data))[
                    CONFIG["layer"]
                ]
                for f in layer["features"]:
                    if expected.get(f["id"]) != f["properties"]["kind"]:
                        raise ValueError(
                            f"{path.name}: changed line kind for {f['id']}"
                        )
                    seen.add(f["id"])
    if seen != expected.keys():
        raise ValueError(
            f"{path.name}: feature IDs changed: {sorted(seen ^ expected.keys())[:20]}"
        )


def build(region, work):
    name = f"ski-{region}-{CONFIG['release']}"
    crs, features = raw(region) if region in ("ch", "at") else smoothed(region, work)
    transform = pyproj.Transformer.from_crs(crs, 4326, always_xy=True)
    kinds = {}
    geo = work / "segments.geojsonl"
    with geo.open("w") as out:
        for i, shape, kind in features:
            if (
                i in kinds
                or shape.is_empty
                or shape.geom_type not in ("LineString", "MultiLineString")
            ):
                raise ValueError(f"Invalid segment {i}")
            # This pinned 1 cm Austrian connector collapses to one MVT coordinate.
            # Never manufacture a longer line to make it render.
            if region == "at" and i == 12590 and shape.length < 0.011:
                continue
            kinds[i] = kind
            line = shapely.transform(shape, transform.transform, interleaved=False)
            w, s, e, n = line.bounds
            if not (line.is_valid and -2 < w <= e < 17 and 41 < s <= n < 51):
                raise ValueError(f"Invalid projected geometry {i}")
            print(
                json.dumps(
                    {
                        "type": "Feature",
                        "id": i,
                        "properties": {"kind": kind},
                        "geometry": line.__geo_interface__,
                    }
                ),
                file=out,
            )
    path = work / f"{name}.pmtiles"
    subprocess.run(
        [
            "tippecanoe",
            "--quiet",
            "--no-line-simplification",
            "--drop-rate=1",
            "--minimum-zoom=" + str(CONFIG["minZoom"]),
            "--maximum-zoom=" + str(CONFIG["maxZoom"]),
            "--layer=" + CONFIG["layer"],
            "--name=" + name,
            "--attribution=" + CREDITS[region],
            "--description=Skitourenguru, 2026-12-24. Reprojected and tiled. No guarantee of accuracy or completeness.",
            "-o",
            path,
            geo,
        ],
        check=True,
    )
    verify(path, kinds)
    print(name, len(kinds), "segments,", path.stat().st_size, "bytes", flush=True)
    return path


if __name__ == "__main__":
    OUTPUT.mkdir(parents=True, exist_ok=True)
    if not CONFIG["release"].startswith(REV[:8] + "-"):
        raise ValueError("Release does not match pinned revision")
    with tempfile.TemporaryDirectory(dir=OUTPUT) as temp:
        files = [build(region, Path(temp)) for region in CONFIG["regions"]]
        for file in files:
            file.replace(OUTPUT / file.name)
