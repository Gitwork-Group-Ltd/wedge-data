"""Ground height at points in England, from the Environment Agency's 1 m lidar survey (Open Government Licence v3).

  pip install pyproj tifffile imagecodecs numpy
  python heights.py points.json out.json

points.json is a list of {"id", "lat", "lon"} for one course. One request covers the whole course.
Positions that came from OpenStreetMap make the result OSM-derived, so it belongs in the OSM database.
"""
import io, json, sys, urllib.request
import numpy as np, tifffile
from pyproj import Transformer

BASE = "https://environment.data.gov.uk/spatialdata/lidar-composite-digital-terrain-model-dtm-1m/wcs"
LAYER = "13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m"
MAX_SIDE = 2500  # metres. A course is well inside this; anything bigger is a mistake.

def heights(points):
    grid = Transformer.from_crs(4326, 27700, always_xy=True)
    xy = [grid.transform(p["lon"], p["lat"]) for p in points]
    x0, x1 = int(min(x for x, _ in xy)) - 10, int(max(x for x, _ in xy)) + 10
    y0, y1 = int(min(y for _, y in xy)) - 10, int(max(y for _, y in xy)) + 10
    if max(x1 - x0, y1 - y0) > MAX_SIDE: raise ValueError("Those points are too far apart to be one course")
    url = f"{BASE}?service=WCS&version=2.0.1&request=GetCoverage&coverageId={LAYER}&format=image/tiff&subset=E({x0},{x1})&subset=N({y0},{y1})"
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "golf-data-hub"}), timeout=50) as r: raw = r.read()
    z = tifffile.imread(io.BytesIO(raw)).astype(float)
    z[(z < -50) | (z > 1400)] = np.nan  # the survey's "no data" value
    sy, sx = z.shape[0] / (y1 - y0), z.shape[1] / (x1 - x0)
    out = []
    for p, (x, y) in zip(points, xy):
        r, c = int((y1 - y) * sy), int((x - x0) * sx)
        near = z[max(r - 1, 0):r + 2, max(c - 1, 0):c + 2]  # 3 m square, so one odd reading can't decide it
        out.append({"id": p["id"], "height_m": None if np.isnan(near).all() else round(float(np.nanmedian(near)), 2)})
    return out

if __name__ == "__main__":
    json.dump(heights(json.load(open(sys.argv[1]))), open(sys.argv[2], "w"))
