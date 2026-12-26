"""Golf course outlines and entrances from national maps with an open licence and no share-alike.

  python3 grounds.py gb opgrsp_gb.gpkg out.json        OS Open Greenspace, the only one with entrances
  python3 grounds.py fr golf-1.json [more] out.json    BD TOPO, "Golf" areas asked for as GeoJSON
  python3 grounds.py nl areas.json [more] out.json     TOP10NL, "golfterrein" areas as GeoJSON
  python3 grounds.py fi page-1.json [more] out.json    LIPAS, type 1650
  python3 grounds.py us golf.json out.json             US Census TIGER/Line area landmarks, code K2561, as GeoJSON
  python3 grounds.py ca golf.json out.json             CanVec leisure areas, "Golf Course", as GeoJSON. Drawn decades ago, so the year is kept
  python3 grounds.py no golf.json out.json             N50 Kartdata, "Golfbane" areas in latitude and longitude, as GeoJSON. No names
                                                       needs shapely and pyproj

Writes half-degree squares of [name or null, hectares, outline to about 5 m, gates, year if old], as services/grounds.ts reads them.
A course cut in two by a road is several sites on the map, so pieces with the same name go together, and so does
an unnamed piece right beside exactly one named course.
"""
import json, re, sqlite3, struct, sys
from collections import defaultdict
from math import floor
from pyproj import Transformer
from shapely import make_valid, wkb
from shapely.geometry import shape as from_json
from shapely.ops import transform, unary_union
from shapely.strtree import STRtree

SAME_NAME_M, BESIDE_M, JOIN_M, DETAIL_M, SMALLEST_HA, SIDE, NEAR = 1500, 30, 150, 5, 1.5, 0.5, 0.005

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

def greenspace(src):
    db = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
    gates = defaultdict(list)
    for ref, kind, g in db.execute("SELECT a.ref_to_greenspace_site, a.access_type, a.geometry FROM access_point a JOIN greenspace_site s ON s.id = a.ref_to_greenspace_site WHERE s.function = 'Golf Course'"):
        gates[ref].append((shape(g), "Motor" in kind))
    yield 27700, [(i, shape(g), n) for i, g, n in db.execute("SELECT id, geometry, distinctive_name_1 FROM greenspace_site WHERE function = 'Golf Course'")], gates

def joined(features):
    """Norway's map cuts a course up wherever trees or a road cross it, without a name to go by, so pieces close together are one."""
    pieces = [x["geometry"] for x in features if x["properties"]["objtype"] == "Golfbane"]
    metres = Transformer.from_crs(4326, 25833, always_xy=True).transform
    flat = [make_valid(transform(metres, from_json(g))) for g in pieces]
    for n, spread in enumerate(unary_union([g.buffer(JOIN_M / 2) for g in flat]).geoms):
        yield {"properties": {"course": n, "pieces": [g for g, m in zip(pieces, flat) if spread.intersects(m)]}}

def areas(country, files):
    """Each file's golf courses, in metres. A site is measured in its own UTM zone, so overseas ones come out right too."""
    zones, seen = defaultdict(list), set()
    for f in files:
        d = json.load(open(f))
        for x in joined(d["features"]) if country == "no" else d if isinstance(d, list) else d.get("items") or d["features"]:
            p = x.get("properties", {})
            if country == "fr":
                # A box drawn round a pin isn't an outline, and neither is a range or a mini golf.
                if p["nature_detaillee"] or p["fictif"] or p["etat_de_l_objet"] != "En service": continue
                i, name, shapes = p["cleabs"], p["toponyme"], [x["geometry"]]
            elif country == "nl":
                # A campsite or a marina can have golf in its name.
                if p["typefunctioneelgebied"] != "golfterrein": continue
                i, name, shapes = p["lokaal_id"], p["naamnl"] or p["naamfries"], [x["geometry"]]
            elif country == "us": i, name, shapes = p["AREAID"], p["FULLNAME"], [x["geometry"]]
            elif country == "no": i, name, shapes = p["course"], None, p["pieces"]
            elif country == "ca":
                if p["dsc"] != "Golf Course": continue
                i, name, shapes = p["id"], None, [x["geometry"]]
            else: i, name, shapes = x["lipas-id"], x["name"], [g["geometry"] for g in x["location"]["geometries"]["features"]]
            if i in seen: continue
            seen.add(i); g = make_valid(unary_union([make_valid(from_json(s)) for s in shapes]))
            c = g.centroid; epsg = (32600 if c.y >= 0 else 32700) + floor((c.x + 180) / 6) + 1
            zones[epsg].append((i, make_valid(transform(Transformer.from_crs(4326, epsg, always_xy=True).transform, g)), name, int(p["max"][:4]) if country == "ca" else None))
    for epsg, sites in zones.items(): yield epsg, sites, defaultdict(list)

def main(country, *paths):
    *files, out = paths
    blocks, tally = defaultdict(list), [0, 0, 0, 0]
    for epsg, sites, gates in greenspace(files[0]) if country == "gb" else areas(country, files):
        add(blocks, tally, sites, gates, Transformer.from_crs(epsg, 4326, always_xy=True))
    json.dump(blocks, open(out, "w"), ensure_ascii=False, separators=(",", ":"))
    print("{} pieces, {} courses, {} named, {} entrances".format(*tally), len(blocks), "squares")

def add(blocks, tally, sites, gates, to_wgs):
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

    for g in groups:
        whole = unary_union([p[1] for p in g])
        ha = round(whole.area / 10_000, 1)
        if ha < SMALLEST_HA: continue
        flat = transform(to_wgs.transform, whole.simplify(DETAIL_M))
        pieces = [[loop(p.exterior), *map(loop, p.interiors)] for p in getattr(flat, "geoms", [flat]) if p.geom_type == "Polygon" and not p.is_empty]
        points = {(round(y, 5), round(x, 5), 1 if car else 0) for p in g for q, car in gates[p[0]] for x, y in [to_wgs.transform(q.x, q.y)]}
        ground = [next((p[2] for p in g if p[2]), None), ha, pieces, sorted(points)]
        if g[0][3:] and g[0][3]: ground.append(max(p[3] for p in g))
        w, s, e, n_ = flat.bounds
        # In every square it touches, with room for a clubhouse over the road.
        for a in range(floor((s - NEAR) / SIDE), floor((n_ + NEAR) / SIDE) + 1):
            for o in range(floor((w - 2 * NEAR) / SIDE), floor((e + 2 * NEAR) / SIDE) + 1): blocks[square(a, o)].append(ground)
        for k, v in enumerate((0, 1, bool(ground[0]), len(points))): tally[k] += v
    tally[0] += len(sites)

if __name__ == "__main__": main(*sys.argv[1:])
