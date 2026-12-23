"""Pulls golf places from the public Overture Maps release into JSON lines.

  pip install pyarrow
  python places.py out.jsonl --box -11 49.1 2.2 61 --release 2026-12-16.0

Only names, addresses, phones, websites and position are read. Emails and social links never are.
Overture's places hold no OpenStreetMap data, so they may go in the main database.
"""
import argparse, json, os, time
from concurrent.futures import ThreadPoolExecutor
import pyarrow.compute as pc, pyarrow.parquet as pq
from pyarrow import fs

a = argparse.ArgumentParser()
a.add_argument("out"); a.add_argument("--release", required=True)
a.add_argument("--box", nargs=4, type=float, default=[-180, -90, 180, 90], metavar=("W", "S", "E", "N"))
o = a.parse_args(); W, S, E, N = o.box
extra = {}
if os.environ.get("HTTPS_PROXY"): extra["proxy_options"] = os.environ["HTTPS_PROXY"]
if os.environ.get("SSL_CERT_FILE"): extra["tls_ca_file_path"] = os.environ["SSL_CERT_FILE"]
s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", request_timeout=60, **extra)
root = f"overturemaps-us-west-2/release/{o.release}/theme=places/type=place/"
COLS = ["id", "names", "websites", "phones", "addresses", "sources", "confidence", "operating_status", "bbox", "taxonomy"]

def groups(path):
    """Row groups that touch the box, from the file's own index."""
    m = pq.read_metadata(path, filesystem=s3)
    at = {m.row_group(0).column(j).path_in_schema: j for j in range(m.num_columns)}
    for g in range(m.num_row_groups):
        st = {k: m.row_group(g).column(at[f"bbox.{k}"]).statistics for k in ("xmin", "xmax", "ymin", "ymax")}
        if any(s is None or not s.has_min_max for s in st.values()) or (st["xmin"].min < E and st["xmax"].max > W and st["ymin"].min < N and st["ymax"].max > S):
            yield path, g

def rows(job):
    path, g = job
    for attempt in range(4):
        try:
            f = pq.ParquetFile(path, filesystem=s3, pre_buffer=True)
            kind = pc.fill_null(pc.struct_field(f.read_row_group(g, columns=["taxonomy"]).combine_chunks()["taxonomy"], "primary"), "")
            keep = pc.or_(pc.equal(kind, "golf_course"), pc.equal(kind, "golf_club"))
            return f.read_row_group(g, columns=COLS).filter(keep).to_pylist() if pc.any(keep).as_py() else []
        except OSError:
            if attempt == 3: raise
            time.sleep(2 * (attempt + 1))

files = [f.path for f in s3.get_file_info(fs.FileSelector(root)) if f.path.endswith("parquet")]
with ThreadPoolExecutor(6) as ex:
    jobs = [j for r in ex.map(lambda p: list(groups(p)), files) for j in r]
    n = 0
    with open(o.out, "w") as out:
        for batch in ex.map(rows, jobs):
            for r in batch:
                b = r["bbox"]
                if not (W <= b["xmin"] <= E and S <= b["ymin"] <= N): continue
                ad = (r["addresses"] or [{}])[0]
                out.write(json.dumps({"id": r["id"], "name": (r["names"] or {}).get("primary"), "lat": b["ymin"], "lon": b["xmin"], "confidence": r["confidence"], "status": r["operating_status"],
                    "address": ad.get("freeform"), "locality": ad.get("locality"), "region": ad.get("region"), "postcode": ad.get("postcode"), "country": ad.get("country"),
                    "phone": (r["phones"] or [None])[0], "website": (r["websites"] or [None])[0], "from": sorted({s["dataset"] for s in r["sources"] or []})}, ensure_ascii=False) + "\n"); n += 1
print(n, "golf places")
