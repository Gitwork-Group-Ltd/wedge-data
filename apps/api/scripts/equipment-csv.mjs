/** Turns a sourced equipment CSV into hub proposals. Pure functions, so they can be tested. */

/** Small CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text) {
  const rows = [[""]];
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const row = rows[rows.length - 1];
    if (quoted) {
      if (s[i] !== '"') row[row.length - 1] += s[i];
      else if (s[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else quoted = false;
    } else if (s[i] === '"') quoted = true;
    else if (s[i] === ",") row.push("");
    else if (s[i] === "\n") rows.push([""]);
    else if (s[i] !== "\r") row[row.length - 1] += s[i];
  }
  const [head, ...body] = rows.filter((r) => r.length > 1 || r[0]);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

const CATEGORY = { driver: "driver", "fairway wood": "fairway_wood", hybrid: "hybrid", irons: "irons", wedge: "wedge", putter: "putter", set: "set" };
const HAND = { rh: "right", lh: "left", "rh/lh": "both", right: "right", left: "left", "right & left": "both" };
/** A number only counts if it is followed by its own unit. 38° in a length column is not a length. */
const MEASURES = { loft: ["loft_deg", /^(\d+(?:\.\d+)?)°/], lie: ["lie_deg", /^(\d+(?:\.\d+)?)°/], length: ["length_in", /^(\d+(?:\.\d+)?)["”″]/], bounce: ["bounce_deg", /^(\d+(?:\.\d+)?)°/], offset: ["offset_mm", /^(\d+(?:\.\d+)?)mm/], head_volume: ["head_volume_cc", /^(\d+)\s*cc/], head_weight: ["head_weight_g", /^(\d+(?:\.\d+)?)g/] };
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export function toProposals(rows) {
  const problems = [];
  const models = new Map();
  for (const r of rows) {
    const k = `${r.brand}|${r.model}|${r.source_url}`;
    models.set(k, [...(models.get(k) ?? []), r]);
  }
  const proposals = [...models.values()].map((list) => {
    const [first] = list;
    const category = CATEGORY[first.category];
    if (!category) { problems.push(`${first.model}: unknown category "${first.category}"`); return null; }
    const claims = [["brand", first.brand], ["name", first.model], ["category", category]].map(([field, value]) => ({ target: { type: "equipment_model" }, field, value }));
    const makeup = list.find((r) => r.set_makeup);
    if (makeup) claims.push({ target: { type: "equipment_model" }, field: "set_makeup", value: makeup.set_makeup, evidence: makeup.quote });

    // Shortest key that is unique within the model: club, then loft, then length.
    const keys = [["club"], ["club", "loft"], ["club", "loft", "length"]].map((parts) => list.map((r) => slug(parts.map((p) => r[p]).filter(Boolean).join(" "))));
    const key = (i) => (keys.find((ks) => ks[i] && ks.filter((x) => x === ks[i]).length === 1) ?? [])[i];
    list.forEach((r, i) => {
      const values = [];
      for (const [col, [field, re]] of Object.entries(MEASURES)) {
        if (!r[col]) continue;
        const m = re.exec(r[col]);
        if (m) values.push([field, Number(m[1])]);
        else problems.push(`${r.model}: left out ${col} "${r[col]}"`);
      }
      if (r.club) values.push(["club", r.club]);
      if (r.hand) {
        const hand = HAND[r.hand.toLowerCase()];
        if (hand) values.push(["handedness", hand]); else problems.push(`${r.model}: left out hand "${r.hand}"`);
      }
      if (r.hosel) values.push(["hosel", r.hosel]);
      if (r.face_angle) values.push(["face_angle", r.face_angle]);
      if (!values.length) return;
      const variant_key = key(i);
      if (!variant_key) { problems.push(`${r.model}: can't tell this row from another, left out: ${r.quote}`); return; }
      for (const [field, value] of values) claims.push({ target: { type: "equipment_variant", variant_key }, field, value, evidence: r.quote });
    });
    return { brand: first.brand, title: `${first.brand} ${first.model}`, url: first.source_url, fetched_at: first.fetched_at, claims };
  });
  return { proposals: proposals.filter(Boolean), problems };
}
