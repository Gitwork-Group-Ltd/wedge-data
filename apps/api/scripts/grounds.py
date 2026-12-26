"""Golf course outlines and entrances in Great Britain, from OS Open Greenspace (Open Government Licence).

  python3 grounds.py opgrsp_gb.gpkg out.json      needs shapely and pyproj

Writes half-degree squares of [name or null, hectares, outline to about 5 m, gates], as services/grounds.ts reads them.
A course cut in two by a road is several sites on the map, so pieces with the same name go together, and so does
an unnamed piece right beside exactly one named course.
"""
import json, re, sqlite3, struct, sys
from collections import defaultdict
from math import floor
from pyproj import Transformer
from shapely import wkb
from shapely.ops import transform, unary_union
from shapely.strtree import STRtree

SAME_NAME_M, BESIDE_M, DETAIL_M, SMALLEST_HA, SIDE, NEAR = 1500, 30, 5, 1.5, 0.5, 0.005
to_wgs = Transformer.from_crs(27700, 4326, always_xy=True)

def shape(blob):
    """A GeoPackage geometry is a short header, then ordinary WKB."""
    skip = 8 + {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(blob[3] >> 1) & 7]
    return wkb.loads(blob[skip:])

key = lambda n: re.sub(r"[^a-z0-9 ]", "", n.lower().replace("&", "and")).strip()

def loop(r):
    """Whole hundred-thousandths of a degree: the first point, then each step. A third of the size of plain figures."""
    out, a, o = [], 0, 0
    for x, y in r.coords:
        b, q = round(y * 1e5), round(x * 1e5); out += [b - a, q - o]; a, o = b, q
    return out
def square(a, o):
    """The same name for a square as blockOf in services/places.ts."""
    f = lambda v: str(int(v)) if v == int(v) else str(v)
    return f"{f(a * SIDE)},{f(o * SIDE)}"

def main(src, out):
    db = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
    sites = [(i, shape(g), n) for i, g, n in db.execute("SELECT id, geometry, distinctive_name_1 FROM greenspace_site WHERE function = 'Golf Course'")]
    gates = defaultdict(list)
    for ref, kind, g in db.execute("SELECT a.ref_to_greenspace_site, a.access_type, a.geometry FROM access_point a JOIN greenspace_site s ON s.id = a.ref_to_greenspace_site WHERE s.function = 'Golf Course'"):
        gates[ref].append((shape(g), "Motor" in kind))
    # First the named pieces, by name and nearness. Then the unnamed ones that touch only one of them.
    groups, by_name = [], defaultdict(list)
    for s in sites:
        if not s[2]: continue
        near = next((g for g in by_name[key(s[2])] if any(p[1].distance(s[1]) <= SAME_NAME_M for p in g)), None)
        if near is None: near = []; by_name[key(s[2])].append(near); groups.append(near)
        near.append(s)
    named = [(g, p[1]) for g in groups for p in g]
    tree, extra = STRtree([p for _, p in named]), []
    for s in sites:
        if s[2]: continue
        beside = {id(named[i][0]): named[i][0] for i in tree.query(s[1].buffer(BESIDE_M)) if named[i][1].distance(s[1]) <= BESIDE_M}
        if len(beside) == 1: extra.append((next(iter(beside.values())), s))
        else: groups.append([s])
    for g, s in extra: g.append(s)

    blocks, n, named_n, gate_n = defaultdict(list), 0, 0, 0
    for g in groups:
        whole = unary_union([p[1] for p in g])
        ha = round(whole.area / 10_000, 1)
        if ha < SMALLEST_HA: continue
        flat = transform(to_wgs.transform, whole.simplify(DETAIL_M))
        pieces = [[loop(p.exterior), *map(loop, p.interiors)] for p in getattr(flat, "geoms", [flat]) if not p.is_empty]
        points = {(round(y, 5), round(x, 5), 1 if car else 0) for p in g for q, car in gates[p[0]] for x, y in [to_wgs.transform(q.x, q.y)]}
        ground = [next((p[2] for p in g if p[2]), None), ha, pieces, sorted(points)]
        w, s, e, n_ = flat.bounds
        # In every square it touches, with room for a clubhouse over the road.
        for a in range(floor((s - NEAR) / SIDE), floor((n_ + NEAR) / SIDE) + 1):
            for o in range(floor((w - 2 * NEAR) / SIDE), floor((e + 2 * NEAR) / SIDE) + 1): blocks[square(a, o)].append(ground)
        n += 1; named_n += bool(ground[0]); gate_n += len(points)
    json.dump(blocks, open(out, "w"), ensure_ascii=False, separators=(",", ":"))
    print(f"{len(sites)} pieces, {n} courses, {named_n} named, {gate_n} entrances, {len(blocks)} squares")

if __name__ == "__main__": main(*sys.argv[1:3])
