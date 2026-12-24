"""Join OpenStreetMap golf features to courses, for a set of countries. OSM data only; nothing from any provider."""
import json,sys,collections,numpy as np,time
from shapely.geometry import Polygon,LineString,Point,MultiPolygon
from shapely.ops import polygonize,unary_union
from shapely.strtree import STRtree
from shapely import make_valid
T=time.time()
def say(*a): print(round(time.time()-T,1),*a,flush=True)
BOX=json.loads(sys.argv[1]); OUT=sys.argv[2]           # list of [w,s,e,n]
a=np.fromfile("nodes.bin",dtype=[("id","<i8"),("lat","<i4"),("lon","<i4")])
m=np.zeros(len(a),bool)
for w,s,e,n in BOX: m|=(a["lon"]>=w*1e7)&(a["lon"]<=e*1e7)&(a["lat"]>=s*1e7)&(a["lat"]<=n*1e7)
a=a[m]; a=a[np.argsort(a["id"])]; ids=a["id"]; say(len(a),"nodes in area")
def coords(refs):
    r=np.asarray(refs,dtype=np.int64); i=np.searchsorted(ids,r); i[i>=len(ids)]=0; ok=ids[i]==r
    if not ok.any(): return None
    i=i[ok]; return np.column_stack([a["lon"][i]/1e7,a["lat"][i]/1e7])
rels=[json.loads(l) for l in open("rels.jsonl")]
ways={}; feats=[]
KIND={"green":"green","tee":"tee","fairway":"fairway","bunker":"bunker","water_hazard":"water","lateral_water_hazard":"water","hole":"hole"}
for l in open("ways.jsonl"):
    d=json.loads(l); c=coords(d["refs"])
    if c is None or len(c)<2: continue
    ways[d["id"]]=c; t=d["tags"]
    if t.get("leisure")=="golf_course": feats.append(("edge","way/%d"%d["id"],t,c))
    elif t.get("golf") in KIND: feats.append((KIND[t["golf"]],"way/%d"%d["id"],t,c))
say(len(ways),"ways",len(feats),"features")
def poly(c):
    if len(c)<4: return None
    p=Polygon(c); p=p if p.is_valid else make_valid(p)
    if p.geom_type=="GeometryCollection": p=unary_union([g for g in p.geoms if g.geom_type in("Polygon","MultiPolygon")])
    return p if p.geom_type in("Polygon","MultiPolygon") and not p.is_empty else None
edges=[]; items=[]
def rings(mem): 
    ls=[LineString(c) for c in mem if c is not None and len(c)>1]
    return list(polygonize(unary_union(ls))) if ls else []
for r in rels:
    t=r["tags"]; isc=t.get("leisure")=="golf_course"; k=KIND.get(t.get("golf"))
    if not isc and k in(None,"hole"): continue
    outer=[ways.get(w) for w,ro in zip(r["ways"],r["roles"]) if ro!="inner"]; ps=rings(outer)
    if not ps: continue
    p=unary_union(ps)
    if isc: edges.append(("relation/%d"%r["id"],t,p))
    else: items.append((k,t,p))
for k,i,t,c in feats:
    if k=="edge":
        p=poly(c)
        if p is not None: edges.append((i,t,p))
    elif k=="hole": items.append((k,t,LineString(c)))
    else:
        p=poly(c)
        if p is not None: items.append((k,t,p))
say(len(edges),"course outlines",len(items),"items")
# A small outline inside a bigger one of the same venue: keep the biggest, so nothing counts twice.
edges.sort(key=lambda e:-e[2].area); tree=STRtree([e[2] for e in edges]); owner={}
keep=[]
for n,e in enumerate(edges):
    c=e[2].representative_point(); up=[int(j) for j in tree.query(c,predicate="within") if j<n and edges[int(j)][2].area>e[2].area]
    if up: owner[n]=min(up,key=lambda j:-edges[j][2].area)
    else: keep.append(n)
got=collections.defaultdict(list); loose=[]
pts=[g.interpolate(.5,normalized=True) if k=="hole" else g.representative_point() for k,_,g in items]
for (k,t,g),p in zip(items,pts):
    j=[int(x) for x in tree.query(p,predicate="within")]
    if not j:
        j=[int(x) for x in tree.query(p.buffer(.0012),predicate="intersects")]
    if j:
        n=min(j); n=owner.get(n,n); got[n].append((k,t,g))
    else: loose.append((k,t,g,p))
# Holes drawn with no course outline: group whatever sits within about 250 m of each other.
par=list(range(len(loose)))
def find(x):
    while par[x]!=x: par[x]=par[par[x]]; x=par[x]
    return x
if loose:
    lt=STRtree([x[3] for x in loose])
    for i,j in zip(*lt.query([x[3].buffer(.0035) for x in loose],predicate="intersects")): par[find(int(i))]=find(int(j))
groups=collections.defaultdict(list)
for i,x in enumerate(loose): groups[find(i)].append(x[:3])
say(len(keep),"courses with an outline",len([g for g in groups.values() if sum(k=="hole" for k,_,_ in g)>=3]),"without")
def enc(cs):
    o=[]; pa=pb=0
    for x,y in cs:
        for v in (round(y*1e5),round(x*1e5)):
            pass
        la,lo=round(y*1e5),round(x*1e5)
        for v in (la-pa,lo-pb):
            v=~(v<<1) if v<0 else v<<1
            while v>=32: o.append(chr((32|(v&31))+63)); v>>=5
            o.append(chr(v+63))
        pa,pb=la,lo
    return "".join(o)
TOL={"edge":.00004,"fairway":.00003,"green":.000012,"tee":.000012,"bunker":.000015,"water":.00003}
def lines(k,g):
    g=g.simplify(TOL[k]); gs=g.geoms if g.geom_type=="MultiPolygon" else [g]
    return [enc(p.exterior.coords) for p in gs if p.geom_type=="Polygon" and not p.is_empty]
def num(v,lo,hi):
    try: n=int(str(v).strip()); return n if lo<=n<=hi else None
    except Exception: return None
def course(i,t,g,its):
    holes=[]; sh=collections.defaultdict(list); c=collections.Counter(k for k,_,_ in its)
    for k,tt,x in its:
        if k=="hole":
            holes.append({"n":num(tt.get("ref"),1,99),"ref":tt.get("ref"),"par":num(tt.get("par"),3,6),"si":num(tt.get("handicap"),1,18),"course":tt.get("golf:course:name") or tt.get("course") or None,"line":enc(x.simplify(.00001).coords)})
        else: sh[k]+=lines(k,x)
    if g is not None: sh["edge"]+=lines("edge",g)
    p=(g if g is not None else unary_union([x for _,_,x in its]).convex_hull).representative_point()
    holes.sort(key=lambda h:(h["course"] or "",h["n"] or 999))
    grade="A" if len(holes)>=9 and c["green"]>=len(holes)*.8 else "B" if len(holes)>=9 else "C" if holes or c["green"] else "D"
    return {"id":i,"name":t.get("name"),"alt":[t[k] for k in("alt_name","official_name","old_name","name:en") if t.get(k)],"website":t.get("website") or t.get("contact:website"),"lat":round(p.y,6),"lon":round(p.x,6),"grade":grade,"holes":len(holes),"holes_par":sum(h["par"] is not None for h in holes),"holes_si":sum(h["si"] is not None for h in holes),"greens":c["green"],"tees":c["tee"],"bunkers":c["bunker"],"holes_list":holes,"shapes":dict(sh)}
n=0; g=collections.Counter(); size=0; tot=collections.Counter()
with open(OUT,"w") as f:
    def put(d):
        global n,size
        s=json.dumps(d,separators=(",",":"),ensure_ascii=False); f.write(s+"\n"); n+=1; size+=len(s); g[d["grade"]]+=1
        for k in("holes","holes_par","holes_si","greens","tees","bunkers"): tot[k]+=d[k]
    for k in keep: put(course(edges[k][0],edges[k][1],edges[k][2],got.get(k,[])))
    for q,its in groups.items():
        if sum(k=="hole" for k,_,_ in its)>=3: put(course("group/%.5f,%.5f"%(its[0][2].centroid.y,its[0][2].centroid.x),{},None,its))
say(n,"courses",dict(g),dict(tot),round(size/1e6,1),"MB")
