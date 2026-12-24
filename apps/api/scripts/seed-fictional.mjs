/**
 * Fills a LOCAL hub with clearly fictional data, through the public routes only.
 * Refuses any host other than localhost, so fixtures can't reach a real database.
 */
import { readFileSync } from "node:fs";

const base = process.env.HUB_API_URL ?? "http://localhost:8787";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) throw new Error("Fictional fixtures are for localhost only");
const jwts = JSON.parse(readFileSync(".wrangler/dev-jwt.json", "utf8"));

async function call(path, { method = "POST", body, as, token } = {}) {
  const headers = { "content-type": "application/json" };
  if (as) headers["cf-access-jwt-assertion"] = jwts[as];
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const fixture = (name, over = {}) => ({
  name, kind: "fixture", licence: "Fictional test data", terms_url: "https://example.test/terms", date_checked: "2026-12-23",
  attribution: "Fictional data, not a real course", can_store: true, can_redistribute: true, can_use_with_ai: true, share_alike: false, max_cache_days: null, ...over,
});

for (const role of ["reviewer", "viewer"]) await call(`/admin/api/users/${role}@example.test`, { method: "PUT", as: "admin", body: { role, active: true } });
const pipeline = (await call("/admin/api/tokens", { as: "admin", body: { name: "Local pipeline", scope: "pipeline" } })).token;
const read = (await call("/admin/api/tokens", { as: "admin", body: { name: "Local read key", scope: "read_api" } })).token;

const records = [];
for (const name of ["Fictional club website", "Fictional printed scorecard"]) {
  const s = await call("/admin/api/sources", { as: "admin", body: fixture(name) });
  await call(`/admin/api/sources/${s.id}/review`, { as: "admin", body: { status: "approved" } });
  records.push((await call("/pipeline/source-records", { token: pipeline, body: { source_id: s.id, url: "https://example.test/scorecard", title: `${name}: scorecard`, fetched_at: "2026-12-20T09:00:00Z", idempotency_key: `seed-${name}` } })).id);
}
await call("/admin/api/sources", { as: "admin", body: fixture("Fictional provider (not reviewed)", { can_store: false, can_redistribute: false }) });

const claim = (target, field, value, unit, rec = 0) => ({ target, field, value, ...(unit ? { unit } : {}), source_record_id: records[rec], observed_at: "2026-12-20T09:00:00Z" });
const venue = await call("/pipeline/proposals", {
  token: pipeline,
  body: { idempotency_key: "seed-venue", title: "Fictional Links Golf Club", root_type: "venue", claims: [claim({ type: "venue" }, "name", "Fictional Links Golf Club"), claim({ type: "venue" }, "country_code", "GB"), claim({ type: "venue" }, "locality", "Nowhere-on-Sea")] },
});
await call(`/admin/api/proposals/${venue.id}/publish`, { as: "admin", body: { approve_all: true } });

const pars = [4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const si = [7, 15, 3, 1, 11, 17, 5, 9, 13, 8, 2, 16, 10, 4, 12, 18, 6, 14];
const yards = [388, 164, 512, 431, 362, 148, 402, 495, 377, 395, 440, 171, 521, 418, 356, 139, 530, 384];
function course(name) {
  const out = [claim({ type: "course" }, "name", name), claim({ type: "course" }, "holes_count", 18), claim({ type: "course" }, "par_total", pars.reduce((a, b) => a + b))];
  for (const [key, label, delta, slope, rating] of [["white-men", "White", 0, 128, 71.4], ["yellow-men", "Yellow", -22, 123, 69.8]]) {
    const len = yards.map((y) => y + delta);
    const t = { type: "tee_set", tee_key: key };
    out.push(claim(t, "name", label), claim(t, "length_total", len.reduce((a, b) => a + b), "yards"), claim(t, "slope_rating", slope), claim(t, "course_rating", rating));
    pars.forEach((_, i) => out.push(claim({ type: "hole_tee", hole: i + 1, tee_key: key }, "stroke_index", si[i]), claim({ type: "hole_tee", hole: i + 1, tee_key: key }, "length", len[i], "yards")));
  }
  pars.forEach((p, i) => out.push(claim({ type: "hole", hole: i + 1 }, "par", p)));
  return out;
}
const submit = (key, title, claims, root_id, root_type = "course") => call("/pipeline/proposals", { token: pipeline, body: { idempotency_key: key, title, root_type, venue_id: root_type === "course" ? venue.root_id : undefined, root_id, claims } });

const first = await submit("seed-c1", "Fictional Links: Old Course", course("Fictional Old Course"));
await call(`/admin/api/proposals/${first.id}/publish`, { as: "admin", body: { approve_all: true, note: "Seed" } });
await submit("seed-c1-b", "Fictional Links: Old Course update", [
  claim({ type: "tee_set", tee_key: "white-men" }, "slope_rating", 130, undefined, 0),
  claim({ type: "tee_set", tee_key: "white-men" }, "slope_rating", 126, undefined, 1),
  claim({ type: "hole_tee", hole: 4, tee_key: "white-men" }, "stroke_index", 1, undefined, 1),
  claim({ type: "course" }, "name", "Fictional Old Links", undefined, 1),
], first.root_id);
await submit("seed-c2", "Fictional Links: New Course", course("Fictional New Course"));
const partial = course("Fictional Short Course").filter((c) => !(c.field === "stroke_index" && c.target.hole > 16));
await submit("seed-c3", "Fictional Links: Short Course (incomplete card)", partial);
// A made-up set of irons: one version live, and a change with a loft that needs a reason.
const irons = (lofts) => [
  claim({ type: "equipment_model" }, "brand", "Fictional Forge"), claim({ type: "equipment_model" }, "name", "Testmaker Irons"), claim({ type: "equipment_model" }, "category", "irons"),
  ...Object.entries(lofts).flatMap(([club, loft], i) => [["club", club], ["loft_deg", loft], ["lie_deg", 61 + i / 2], ["length_in", 38 - i / 2], ["offset_mm", Math.max(0, 4 - i)], ["handedness", "both"]]
    .map(([field, value]) => claim({ type: "equipment_variant", variant_key: club.toLowerCase() }, field, value))),
];
const set = await submit("seed-e1", "Fictional Forge Testmaker Irons", irons({ 5: 24, 6: 27, 7: 31, 8: 35, 9: 40, PW: 45 }), undefined, "equipment");
await call(`/admin/api/proposals/${set.id}/publish`, { as: "admin", body: { approve_all: true, note: "Seed" } });
await submit("seed-e2", "Fictional Forge Testmaker Irons: new lofts", irons({ 5: 24, 6: 27, 7: 3.1, 8: 34, 9: 40, PW: 45, SW: 54 }), undefined, "equipment");
// Connections of each kind, switched off. The addresses are fictional, so testing one here says it can't connect.
const web = await call("/admin/api/sources", { as: "admin", body: fixture("Fictional Heath website") });
await call(`/admin/api/sources/${web.id}/review`, { as: "admin", body: { status: "approved" } });
const provider = await call("/admin/api/sources", { as: "admin", body: fixture("Fictional provider, compare only", { can_store: false, can_redistribute: false, can_use_with_ai: false }) });
await call(`/admin/api/sources/${provider.id}/review`, { as: "admin", body: { status: "approved" } });
const integrations = {};
for (const [key, body] of Object.entries({
  page: { name: "Fictional Heath scorecard", kind: "page", source_id: web.id, url: "https://heath.example.test/", provides: "Pars, lengths and stroke index", every_hours: 720 },
  rss: { name: "Fictional Heath news", kind: "rss", source_id: web.id, url: "https://heath.example.test/feed.xml", provides: "Course changes", every_hours: 24 },
  api: { name: "Fictional tee times API", kind: "api", purpose: "import", source_id: web.id, url: "https://api.example.test/courses", auth_type: "none", every_hours: 168 },
  compare: { name: "Fictional provider", kind: "api", purpose: "compare", source_id: provider.id, url: "https://provider.example.test/v1", auth_type: "bearer", secret_name: "INTEGRATION_FICTIONAL_KEY" },
  push: { name: "Fictional app scorecards", kind: "push", source_id: web.id, provides: "Cards sent by players" },
})) integrations[key] = (await call("/admin/api/integrations", { as: "admin", body })).id;
const agent = (await call("/admin/api/tokens", { as: "admin", body: { name: "Local Ollama reader", scope: "agent" } })).token;
console.log(JSON.stringify({ integrations, agent, courseId: first.root_id, read }));
