import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript, no types
import { parseCsv, toProposals } from "../scripts/equipment-csv.mjs";
import { ADMIN, fixtureSource, harness, post, REVIEWER, VIEWER, type Harness } from "./helpers.js";

// Every brand, model and number here is made up.
const CSV = `brand,model,category,club,loft,hand,lie,length,bounce,offset,set_makeup,quote,source_url,fetched_at
Fictional Forge,"Testmaker ""One"" Irons",irons,7,31°,RH,62.5°,"37""",,4mm,,"7 | 31° | 62.5° | 4mm | 37""",https://example.test/irons,2026-12-20T00:00:00Z
Fictional Forge,"Testmaker ""One"" Irons",irons,PW,44°,RH/LH,64°,38°,,0mm,,PW | 44° | 64° | 0mm | 38°,https://example.test/irons,2026-12-20T00:00:00Z
Fictional Forge,Testmaker Driver,driver,,9°,Right,58°,"45.5""",,,,"9° | 45.5""",https://example.test/driver,2026-12-20T00:00:00Z
Fictional Forge,Testmaker Driver,driver,,10.5°,Right & Left,58°,"45.5""",,,,"10.5° | 45.5""",https://example.test/driver,2026-12-20T00:00:00Z
`;

describe("equipment file", () => {
  it("reads units, keeps a real zero and leaves out a value with the wrong unit", () => {
    const { proposals, problems } = toProposals(parseCsv(CSV));
    expect(proposals.map((p: any) => p.title)).toEqual(['Fictional Forge Testmaker "One" Irons', "Fictional Forge Testmaker Driver"]);
    const pw = proposals[0].claims.filter((c: any) => c.target.variant_key === "pw");
    expect(Object.fromEntries(pw.map((c: any) => [c.field, c.value]))).toEqual({ loft_deg: 44, lie_deg: 64, offset_mm: 0, club: "PW", handedness: "both" });
    expect(problems).toEqual(['Testmaker "One" Irons: left out length "38°"']);
    expect([...new Set(proposals[1].claims.map((c: any) => c.target.variant_key))]).toEqual([undefined, "9", "10-5"]);
  });
});

describe("equipment through review", () => {
  let h: Harness;
  let sourceId: string;
  let recordId: string;
  let modelId: string;
  let server: Server;

  const claim = (target: unknown, field: string, value: unknown, evidence?: string) => ({ target, field, value, evidence, source_record_id: recordId, observed_at: "2026-12-20T00:00:00Z" });
  const model = (field: string, value: unknown) => claim({ type: "equipment_model" }, field, value);
  const variant = (key: string, field: string, value: unknown) => claim({ type: "equipment_variant", variant_key: key }, field, value, "7 | 31°");
  const identity = () => [model("brand", "Fictional Forge"), model("name", "Testmaker Irons"), model("category", "irons")];
  const submit = (key: string, claims: unknown[], over = {}) => h.json("/pipeline/proposals", { ...post({ idempotency_key: key, title: key, root_type: "equipment", claims, ...over }), token: h.tokens.pipeline });
  const publish = (id: string, body = {}, as = REVIEWER) => h.json(`/admin/api/proposals/${id}/publish`, { ...post({ approve_all: true, ...body }), as });

  beforeAll(async () => {
    h = await harness();
    sourceId = (await h.json("/admin/api/sources", { ...post({ ...fixtureSource, name: "Fictional Forge" }), as: ADMIN })).body.id;
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const r = await h.fetch(req.url!, { method: req.method, headers: req.headers as Record<string, string>, body: Buffer.concat(chunks).toString() });
      res.writeHead(r.status, { "content-type": "application/json" }).end(await r.text());
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  });
  afterAll(async () => { server.close(); await h.stop(); });

  it("the importer is refused until the source is approved, then sends each model once", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "equipment-")), "fictional.csv");
    writeFileSync(file, CSV);
    const run = () => promisify(execFile)(process.execPath, [fileURLToPath(new URL("../scripts/import-equipment.mjs", import.meta.url).href), file, "--send", `Fictional Forge=${sourceId}`],
      { env: { ...process.env, NODE_USE_ENV_PROXY: "", HUB_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}`, HUB_PIPELINE_TOKEN: h.tokens.pipeline } });
    await expect(run()).rejects.toThrow(/answered 4\d\d/);
    expect((await h.json("/admin/api/equipment", { as: VIEWER })).body.equipment).toHaveLength(0);

    await h.json(`/admin/api/sources/${sourceId}/review`, { ...post({ status: "approved" }), as: ADMIN });
    expect((await run()).stdout).toMatch(/sent for review/);
    expect((await run()).stdout).toMatch(/already sent/);
    const list = (await h.json("/admin/api/equipment?q=testmaker driver", { as: VIEWER })).body.equipment;
    expect(list).toMatchObject([{ status: "proposed", brand: "Fictional Forge", category: "driver", variants: 2, version: null }]);
    // People who sign in see what's waiting, but no unapproved value is written to the model itself.
    expect(await h.db.first("SELECT brand, name FROM equipment_models WHERE id = ?", [list[0].id])).toEqual({ brand: null, name: null });
    expect((await h.json("/v1/equipment", { token: h.tokens.read_api })).body.data).toEqual([]);
  });

  it("reviews, publishes and serves a model with provenance", async () => {
    recordId = (await h.json("/pipeline/source-records", { ...post({ source_id: sourceId, url: "https://example.test/x", fetched_at: "2026-12-20T00:00:00Z", idempotency_key: "eq-rec" }), token: h.tokens.pipeline })).body.id;
    const p = await submit("eq-1", [...identity(), variant("7", "club", "7"), variant("7", "loft_deg", 31), variant("7", "offset_mm", 0), variant("pw", "loft_deg", 44)]);
    expect(p.status).toBe(201);
    modelId = p.body.root_id;
    const d = (await h.json(`/admin/api/proposals/${p.body.id}`, { as: REVIEWER })).body;
    expect(d.issues).toEqual([]);
    expect(new Set(d.claims.map((c: any) => c.label))).toEqual(new Set(["Model", "7", "pw"]));
    expect(d.claims.find((c: any) => c.field === "loft_deg").evidence).toBe("7 | 31°");
    expect((await publish(p.body.id, {}, VIEWER)).status).toBe(403);
    expect((await publish(p.body.id)).status).toBe(201);

    const read = { token: h.tokens.read_api };
    const got = await h.json(`/v1/equipment/${modelId}`, read);
    expect(got.body.values).toEqual({ brand: "Fictional Forge", name: "Testmaker Irons", category: "irons" });
    expect(got.body.variants[0]).toMatchObject({ key: "7", values: { club: "7", loft_deg: 31, offset_mm: 0 } });
    expect(got.body.variants[0].provenance.loft_deg).toMatchObject({ source_name: "Fictional Forge" });
    expect(got.body.variants[0].provenance.loft_deg.approved_by).toBeUndefined();
    expect(got.body.attribution).toHaveLength(1);
    expect((await h.json("/v1/equipment?category=irons&brand=fictional forge&q=testmaker", read)).body.data).toMatchObject([{ id: modelId, name: "Testmaker Irons" }]);
    expect((await h.json("/v1/equipment?category=putter", read)).body.data).toEqual([]);
    expect((await h.json("/v1/equipment?category=nonsense", read)).status).toBe(400);
    expect((await h.json("/admin/api/equipment", { as: VIEWER })).body.equipment.find((m: any) => m.id === modelId)).toMatchObject({ variants: 2, version: 1 });
    expect((await h.json("/admin/api/equipment", { as: VIEWER })).body.clubs.filter((c: any) => c.model_id === modelId).map((c: any) => typeof c.values.loft_deg)).toEqual(["number", "number"]);
  });

  it("a second import finds the same model, asks about odd lofts, and rollback restores the old value", async () => {
    const p = await submit("eq-2", [...identity(), variant("7", "loft_deg", 3.1)]);
    expect(p.body.root_id).toBe(modelId);
    const d = (await h.json(`/admin/api/proposals/${p.body.id}`, { as: REVIEWER })).body;
    expect(d.claims.find((c: any) => c.field === "loft_deg").current.value).toBe(31);
    expect(d.issues).toMatchObject([{ severity: "warning", code: "loft_unusual" }]);
    expect((await publish(p.body.id)).status).toBe(422);
    const ok = await publish(p.body.id, { warning_acks: [{ code: d.issues[0].code, path: d.issues[0].path, reason: "Testing rollback" }] });
    expect(ok.body.version).toBe(2);

    const loft = async () => (await h.json(`/v1/equipment/${modelId}`, { token: h.tokens.read_api })).body.variants[0].values.loft_deg;
    expect(await loft()).toBe(3.1);
    const history = (await h.json(`/admin/api/equipment/${modelId}`, { as: REVIEWER })).body.history;
    expect((await h.json(`/admin/api/equipment/${modelId}/rollback`, { ...post({ publication_id: history[1].id, note: "Wrong loft" }), as: REVIEWER })).status).toBe(201);
    expect(await loft()).toBe(31);
  });

  it("refuses targets from another type, unknown fields, zero where it means missing, and models with no identity", async () => {
    expect((await submit("bad-1", [claim({ type: "course" }, "name", "x")])).status).toBe(422);
    expect((await submit("bad-2", [...identity(), variant("7", "price", 10)])).status).toBe(422);
    expect((await submit("bad-3", [...identity(), variant("7", "lie_deg", 0)])).status).toBe(422);
    expect((await submit("bad-4", [...identity(), variant("Not A Key", "loft_deg", 30)])).status).toBe(422);
    expect((await submit("bad-5", [model("name", "Nameless")])).status).toBe(400);
    expect((await submit("bad-6", identity(), { root_id: "nope" })).status).toBe(404);
  });
});
