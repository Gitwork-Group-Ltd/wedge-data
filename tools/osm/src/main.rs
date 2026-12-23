// Streams the public OSM planet from S3 in ranges and keeps only golf objects. Nothing else touches disk.
// golfplanet find | relations OUT | ways RELS OUT | nodes WAYS OUT OUT_TAGGED
use std::{collections::HashSet, fs, io::{BufWriter, Read, Write}, process::{Command, Stdio}, sync::{atomic::{AtomicU64, AtomicUsize, Ordering::Relaxed}, Mutex}, time::Instant};
type R<T> = Result<T, String>;
const CHUNK: u64 = 64 << 20;
fn env(k: &str) -> String { std::env::var(k).unwrap_or_else(|_| panic!("set {k}")) }
fn fetch(a: u64, b: u64) -> Vec<u8> { // [a,b)
    let (url, etag) = (env("URL"), env("ETAG"));
    for t in 0..8u64 {
        let mut c = Command::new("curl").args(["-sSf", "-m", "180", "-H", &format!("If-Match: {etag}"), "-r", &format!("{}-{}", a, b - 1), &url]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
        let mut v = Vec::with_capacity((b - a) as usize);
        let ok = c.stdout.take().unwrap().read_to_end(&mut v).is_ok() & c.wait().unwrap().success();
        if ok && v.len() as u64 == b - a { return v; }
        std::thread::sleep(std::time::Duration::from_secs(1 << t.min(5)));
    }
    eprintln!("FAILED range {a}-{b}"); std::process::exit(3)
}
struct P<'a> { b: &'a [u8], i: usize }
impl<'a> P<'a> {
    fn new(b: &'a [u8]) -> Self { P { b, i: 0 } }
    #[inline] fn var(&mut self) -> R<u64> { let (mut r, mut s) = (0u64, 0); loop { let c = *self.b.get(self.i).ok_or("eof")?; self.i += 1; r |= ((c & 127) as u64) << s; if c < 128 { return Ok(r); } s += 7; if s > 63 { return Err("varint".into()); } } }
    fn bytes(&mut self) -> R<&'a [u8]> { let n = self.var()? as usize; let e = self.i.checked_add(n).ok_or("len")?; let r = self.b.get(self.i..e).ok_or("short")?; self.i = e; Ok(r) }
    fn next(&mut self) -> R<Option<(u64, u64)>> { if self.i >= self.b.len() { return Ok(None); } let k = self.var()?; Ok(Some((k >> 3, k & 7))) }
    fn skip(&mut self, w: u64) -> R<()> { match w { 0 => { self.var()?; } 1 => self.i += 8, 2 => { self.bytes()?; } 5 => self.i += 4, _ => return Err(format!("wire {w}")) } Ok(()) }
}
#[inline] fn zz(v: u64) -> i64 { ((v >> 1) as i64) ^ -((v & 1) as i64) }
/// Blob header at `i`: (offset of blob, blob size)
fn header(b: &[u8], i: usize) -> Option<(usize, usize)> {
    let n = u32::from_be_bytes(b.get(i..i + 4)?.try_into().ok()?) as usize;
    if n < 11 || n > 64 { return None; }
    let h = b.get(i + 4..i + 4 + n)?; if !h.starts_with(b"\x0a\x07OSMData\x18") { return None; }
    let mut p = P::new(&h[9..]); let mut size = None;
    while let Ok(Some((f, w))) = p.next() { if f == 3 { size = p.var().ok(); } else { p.skip(w).ok()?; } }
    Some((i + 4 + n, size? as usize))
}
fn sync(b: &[u8]) -> Option<usize> { b.get(4..)?.windows(10).position(|w| w == b"\x0a\x07OSMData\x18").filter(|&i| header(b, i).is_some()) }
fn inflate(blob: &[u8]) -> R<Vec<u8>> {
    let (mut p, mut raw, mut z) = (P::new(blob), 0usize, None);
    while let Some((f, w)) = p.next()? { match f { 1 => return Ok(p.bytes()?.to_vec()), 2 => raw = p.var()? as usize, 3 => z = Some(p.bytes()?), 4..=7 => return Err(format!("compression {f}")), _ => p.skip(w)? } }
    let mut o = vec![0; raw]; let n = libdeflater::Decompressor::new().zlib_decompress(z.ok_or("no data")?, &mut o).map_err(|e| format!("{e:?}"))?; if n != raw { return Err("size".into()); } Ok(o)
}
struct Block<'a> { st: Vec<&'a [u8]>, groups: Vec<&'a [u8]>, gran: i64, lat0: i64, lon0: i64 }
fn block(b: &[u8]) -> R<Block> {
    let mut r = Block { st: vec![], groups: vec![], gran: 100, lat0: 0, lon0: 0 }; let mut p = P::new(b);
    while let Some((f, w)) = p.next()? { match f { 1 => { let mut q = P::new(p.bytes()?); while let Some((_, _)) = q.next()? { r.st.push(q.bytes()?); } } 2 => r.groups.push(p.bytes()?), 17 => r.gran = p.var()? as i64, 19 => r.lat0 = p.var()? as i64, 20 => r.lon0 = p.var()? as i64, _ => p.skip(w)? } }
    Ok(r)
}
fn kind(g: &[u8]) -> u64 { P::new(g).next().ok().flatten().map(|x| x.0).unwrap_or(0) } // 1,2 nodes 3 ways 4 relations
fn js(s: &[u8]) -> String { let mut o = String::from("\""); for c in String::from_utf8_lossy(s).chars() { match c { '"' => o += "\\\"", '\\' => o += "\\\\", c if (c as u32) < 32 => o += &format!("\\u{:04x}", c as u32), c => o.push(c) } } o + "\"" }
fn tags(b: &Block, k: &[u8], v: &[u8]) -> R<String> { let (mut a, mut c, mut o) = (P::new(k), P::new(v), vec![]); while a.i < k.len() { o.push(format!("{}:{}", js(b.st[a.var()? as usize]), js(b.st[c.var()? as usize]))); } Ok(format!("{{{}}}", o.join(","))) }
fn is_golf(b: &Block, gk: Option<u64>, lk: Option<u64>, gc: Option<u64>, k: &[u8], v: &[u8]) -> R<bool> { let (mut a, mut c) = (P::new(k), P::new(v)); while a.i < k.len() { let (x, y) = (Some(a.var()?), Some(c.var()?)); if x == gk || (x == lk && y == gc) { return Ok(true); } } let _ = b; Ok(false) }
fn idx(b: &Block, s: &[u8]) -> Option<u64> { b.st.iter().position(|x| *x == s).map(|i| i as u64).or(Some(u64::MAX)) }
fn size() -> u64 { env("SIZE").parse().unwrap() }
/// Runs f over every block whose header starts in [from,to), 3 cores, more streams than cores.
fn run<F: Fn(&Block) -> R<()> + Sync>(from: u64, to: u64, f: F) {
    let next = AtomicU64::new(from); let (done, blocks) = (AtomicU64::new(0), AtomicUsize::new(0)); let t0 = Instant::now(); let cpu = (Mutex::new(3u32), std::sync::Condvar::new());
    std::thread::scope(|s| for _ in 0..10 { s.spawn(|| loop {
        let a = next.fetch_add(CHUNK, Relaxed); if a >= to { break; } let e = (a + CHUNK).min(to);
        let mut buf = fetch(a, e); let lim = buf.len();
        { let mut n = cpu.0.lock().unwrap(); while *n == 0 { n = cpu.1.wait(n).unwrap(); } *n -= 1; }
        let mut i = match sync(&buf) { Some(i) => i, None => { eprintln!("no blob in chunk at {a}"); std::process::exit(4) } };
        // A header can straddle the end: the next chunk syncs past it, so this chunk owns it.
        loop {
            if i >= lim { break; }
            if i + 4096 > buf.len() && a + (buf.len() as u64) < size() { let n = a + buf.len() as u64; buf.extend(fetch(n, (n + 65536).min(size()))); }
            let Some((o, n)) = header(&buf, i) else { eprintln!("bad header at {}", a + i as u64); std::process::exit(4) };
            if o + n > buf.len() { let x = a + buf.len() as u64; buf.extend(fetch(x, a + (o + n) as u64)); }
            let r = inflate(&buf[o..o + n]).and_then(|d| block(&d).and_then(|b| f(&b)));
            if let Err(m) = r { eprintln!("block at {}: {m}", a + i as u64); std::process::exit(4) }
            blocks.fetch_add(1, Relaxed); i = o + n;
        }
        *cpu.0.lock().unwrap() += 1; cpu.1.notify_one();
        let d = done.fetch_add(e - a, Relaxed) + e - a; if (d / CHUNK) % 40 == 0 { eprintln!("{:.1}% {} blocks {:.0} MB/s", d as f64 * 100. / (to - from) as f64, blocks.load(Relaxed), d as f64 / 1e6 / t0.elapsed().as_secs_f64()); }
    }); });
    eprintln!("finished {} blocks in {:.0}s", blocks.load(Relaxed), t0.elapsed().as_secs_f64());
}
fn kind_at(x: u64) -> u64 { let mut n = 1 << 20; loop { let b = fetch(x, (x + n).min(size())); if let Some(i) = sync(&b) { let (o, l) = header(&b, i).unwrap(); let blob = if o + l <= b.len() { b[o..o + l].to_vec() } else { fetch(x + o as u64, x + (o + l) as u64) }; let d = inflate(&blob).unwrap(); let bl = block(&d).unwrap(); return kind(bl.groups[0]).max(2); } n *= 4; } }
fn deltas(b: &[u8]) -> R<Vec<i64>> { let (mut p, mut x, mut o) = (P::new(b), 0, vec![]); while p.i < b.len() { x += zz(p.var()?); o.push(x); } Ok(o) }
fn list(v: &[i64]) -> String { v.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(",") }
fn main() {
    let a: Vec<String> = std::env::args().collect(); let at = |k: &str| env(k).parse::<u64>().unwrap();
    match a[1].as_str() {
        "find" => for k in [3u64, 4] { let (mut lo, mut hi) = (1 << 20, size() - (1 << 20)); while hi - lo > 1 << 20 { let m = (lo + hi) / 2; if kind_at(m) >= k { hi = m } else { lo = m } } println!("{}={}", if k == 3 { "WAYS" } else { "RELS" }, lo.saturating_sub(CHUNK)); },
        m @ ("ways" | "relations") => {
            let want: HashSet<i64> = if m == "ways" { fs::read_to_string(&a[2]).unwrap().lines().flat_map(|l| { let x = l.split("\"ways\":[").nth(1).unwrap().split(']').next().unwrap().to_string(); x.split(',').filter(|s| !s.is_empty()).map(|s| s.parse().unwrap()).collect::<Vec<i64>>() }).collect() } else { HashSet::new() };
            let out = Mutex::new(BufWriter::new(fs::File::create(&a[if m == "ways" { 3 } else { 2 }]).unwrap())); let g = if m == "ways" { 3 } else { 4 };
            let (from, to) = if m == "ways" { (at("WAYS"), (at("RELS") + 2 * CHUNK + (2 << 20)).min(size())) } else { (at("RELS"), size()) };
            run(from, to, |b| { let (gk, lk, gc) = (idx(b, b"golf"), idx(b, b"leisure"), idx(b, b"golf_course")); let mut o = String::new();
                for gr in &b.groups { let mut p = P::new(gr); while let Some((f, w)) = p.next()? { if f != g { p.skip(w)?; continue; } let mut q = P::new(p.bytes()?); let (mut id, mut k, mut v, mut refs, mut roles, mut types): (i64, &[u8], &[u8], &[u8], &[u8], &[u8]) = (0, &[], &[], &[], &[], &[]);
                    while let Some((f, w)) = q.next()? { match f { 1 => id = q.var()? as i64, 2 => k = q.bytes()?, 3 => v = q.bytes()?, 8 if g == 3 => refs = q.bytes()?, 8 => roles = q.bytes()?, 9 if g == 4 => refs = q.bytes()?, 10 if g == 4 => types = q.bytes()?, _ => q.skip(w)? } }
                    let golf = is_golf(b, gk, lk, gc, k, v)?; if !golf && !want.contains(&id) { continue; }
                    let r = deltas(refs)?;
                    if g == 3 { o += &format!("{{\"id\":{id},\"golf\":{golf},\"tags\":{},\"refs\":[{}]}}\n", tags(b, k, v)?, list(&r)); }
                    else { let (mut t, mut l, mut ws, mut rs) = (P::new(types), P::new(roles), vec![], vec![]); for x in r { let (ty, ro) = (t.var()?, l.var()? as usize); if ty == 1 { ws.push(x); rs.push(js(b.st[ro])); } } o += &format!("{{\"id\":{id},\"tags\":{},\"roles\":[{}],\"ways\":[{}]}}\n", tags(b, k, v)?, rs.join(","), list(&ws)); }
                } } if !o.is_empty() { out.lock().unwrap().write_all(o.as_bytes()).unwrap(); } Ok(()) });
        }
        "nodes" => {
            let mut bits = vec![0u64; 1 << 28]; // ids below 17 billion
            for l in fs::read_to_string(&a[2]).unwrap().lines() { for s in l.rsplit("\"refs\":[").next().unwrap().trim_end_matches("]}").split(',').filter(|s| !s.is_empty()) { let n: u64 = s.parse().unwrap(); bits[(n >> 6) as usize] |= 1 << (n & 63); } }
            let (o1, o2) = (Mutex::new(BufWriter::new(fs::File::create(&a[3]).unwrap())), Mutex::new(BufWriter::new(fs::File::create(&a[4]).unwrap())));
            run(0, at("WAYS") + 2 * CHUNK + (2 << 20), |b| { let gk = idx(b, b"golf"); let (mut n, mut t) = (Vec::<u8>::new(), String::new());
                for gr in &b.groups { let mut p = P::new(gr); while let Some((f, w)) = p.next()? { if f == 1 { return Err("plain nodes not handled".into()); } if f != 2 { p.skip(w)?; continue; }
                    let mut q = P::new(p.bytes()?); let (mut i, mut la, mut lo, mut kv): (&[u8], &[u8], &[u8], &[u8]) = (&[], &[], &[], &[]);
                    while let Some((f, w)) = q.next()? { match f { 1 => i = q.bytes()?, 8 => la = q.bytes()?, 9 => lo = q.bytes()?, 10 => kv = q.bytes()?, _ => q.skip(w)? } }
                    let (mut pi, mut pa, mut po, mut pk) = (P::new(i), P::new(la), P::new(lo), P::new(kv)); let (mut id, mut x, mut y) = (0i64, 0i64, 0i64);
                    while pi.i < i.len() { id += zz(pi.var()?); x += zz(pa.var()?); y += zz(po.var()?); let mut golf = false; let s = pk.i;
                        while pk.i < kv.len() { let k = pk.var()?; if k == 0 { break; } pk.var()?; if Some(k) == gk { golf = true; } }
                        let (lat, lon) = (((b.lat0 + b.gran * x) / 100) as i32, ((b.lon0 + b.gran * y) / 100) as i32);
                        if bits[(id as u64 >> 6) as usize] >> (id & 63) & 1 == 1 { n.extend(id.to_le_bytes()); n.extend(lat.to_le_bytes()); n.extend(lon.to_le_bytes()); }
                        if golf { let mut r = P::new(&kv[s..]); let mut g = vec![]; loop { let k = r.var()?; if k == 0 { break; } g.push(format!("{}:{}", js(b.st[k as usize]), js(b.st[r.var()? as usize]))); } t += &format!("{{\"id\":{id},\"lat\":{:.7},\"lon\":{:.7},\"tags\":{{{}}}}}\n", lat as f64 / 1e7, lon as f64 / 1e7, g.join(",")); }
                    } } }
                if !n.is_empty() { o1.lock().unwrap().write_all(&n).unwrap(); } if !t.is_empty() { o2.lock().unwrap().write_all(t.as_bytes()).unwrap(); } Ok(()) });
        }
        _ => panic!("mode"),
    }
}
