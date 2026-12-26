import { fv, type EquipmentSnapshot } from "@hub/schema";
import { useLoad, type ClubRow, type CourseDetail, type EquipmentSummary, type Me } from "../api.js";
import { Choose, sorted, Table, tally, useKept, type Column, type Sort } from "../Table.js";
import { Empty, fmtDate, fmtValue, Loaded, plural, Search, Tag, Title } from "../ui.js";
import { History } from "./Courses.js";
import { Recalls } from "./Place.js";
import { CATEGORY, SpecTable } from "./SpecTable.js";

/** A model nobody has named yet shows its identity key in words. */
const fromKey = (key: string) => { const [brand, , , name] = key.split(":"); return `${brand} ${name}`.replace(/-/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase()); };
const HAND: Record<string, string> = { right: "Right", left: "Left", both: "Both" };
const num = (c: ClubRow, f: string) => { const v = c.values[f]; return typeof v === "number" ? v : null; };
const range = (all: (number | null)[], unit: string) => { const n = all.filter((x): x is number => x !== null); if (!n.length) return null; const lo = Math.min(...n), hi = Math.max(...n); return lo === hi ? `${lo}${unit}` : `${lo}${unit === "°" ? unit : ""} to ${hi}${unit}`; };
const least = (all: (number | null)[]) => { const n = all.filter((x): x is number => x !== null); return n.length ? Math.min(...n) : null; };
/** The club as people say it: "7 iron", "PW", "2 hybrid". With only a loft to go on, it's the kind of club. */
const clubName = (c: ClubRow, category: string | null) => { const said = String(c.values.club ?? "").replace(/^#/, ""); return /^\d$/.test(said) && category === "irons" ? `${said} iron` : said || (category && CATEGORY[category]) || c.key; };

interface Filters { q: string; brand: string; type: string; family: string; club: string; hand: string; year: string; specs: string }
const NONE: Filters = { q: "", brand: "", type: "", family: "", club: "", hand: "", year: "", specs: "" };
type Model = EquipmentSummary & { clubs: ClubRow[]; title: string };
type Line = { c: ClubRow; m: Model; club: string };

export function EquipmentList() {
  const load = useLoad<{ equipment: EquipmentSummary[]; clubs: ClubRow[] }>("/equipment");
  const [kept, setF] = useKept<Filters>("equipment:filters", NONE);
  const f = { ...NONE, ...kept };
  const [view, setView] = useKept<"models" | "clubs">("equipment:view", "models");
  const [bySort, setSort] = useKept<Record<string, Sort>>("equipment:sort", {});
  const set = (k: keyof Filters) => (v: string) => setF({ ...f, [k]: v });
  const sort = bySort[view] ?? null;

  const link = (m: Model, body: string) => m.named ? body : <a href={`#/equipment/${m.id}`}>{body}</a>;
  const status = (m: Model) => (m.named ? <Tag tone="warn">Specs to find</Tag> : m.version ? <Tag tone="good">Live</Tag> : m.waiting ? <Tag tone="warn">In Review</Tag> : <Tag>Wedge only</Tag>);
  const models: Column<Model>[] = [
    { key: "model", label: "Model", show: (m) => link(m, m.title), by: (m) => m.title },
    { key: "brand", label: "Brand", show: (m) => m.brand, by: (m) => m.brand },
    { key: "type", label: "Type", show: (m) => m.category && (CATEGORY[m.category] ?? m.category), by: (m) => m.category && (CATEGORY[m.category] ?? m.category) },
    { key: "family", label: "Range", show: (m) => m.family, by: (m) => m.family },
    { key: "year", label: "Year", show: (m) => m.model_year, by: (m) => m.model_year, end: true },
    { key: "clubs", label: "Clubs", show: (m) => m.clubs.length || null, by: (m) => m.clubs.length || null, end: true },
    { key: "loft", label: "Loft", show: (m) => range(m.clubs.map((c) => num(c, "loft_deg")), "°"), by: (m) => least(m.clubs.map((c) => num(c, "loft_deg"))), end: true },
    { key: "length", label: "Length", show: (m) => range(m.clubs.map((c) => num(c, "length_in")), " in"), by: (m) => least(m.clubs.map((c) => num(c, "length_in"))), end: true },
    { key: "status", label: "Status", show: status, by: (m) => (m.named ? 3 : m.version ? 0 : m.waiting ? 1 : 2) },
  ];
  const spec = (key: string, label: string, unit: string): Column<Line> => ({ key, label, show: (l) => { const v = num(l.c, key); return v === null ? null : `${v}${unit}`; }, by: (l) => num(l.c, key), end: true });
  const lines: Column<Line>[] = [
    { key: "club", label: "Club", show: (l) => link(l.m, l.club), by: (l) => l.club },
    { key: "brand", label: "Brand", show: (l) => l.m.brand, by: (l) => l.m.brand },
    { key: "model", label: "Model", show: (l) => l.m.title, by: (l) => l.m.title },
    spec("loft_deg", "Loft", "°"), spec("length_in", "Length", " in"), spec("lie_deg", "Lie", "°"), spec("bounce_deg", "Bounce", "°"), spec("offset_mm", "Offset", " mm"), spec("head_volume_cc", "Head", " cc"),
    { key: "hand", label: "Hand", show: (l) => HAND[String(l.c.values.handedness)] ?? null, by: (l) => HAND[String(l.c.values.handedness)] ?? null },
  ];

  return (
    <>
      <Title sub="Clubs from the makers, and the models on Wedge's own list that still need their specs. Venues live under Courses.">Equipment</Title>
      <section className="panel">
        <Loaded load={load}>{(d) => {
          const held = new Map<string, ClubRow[]>();
          for (const c of d.clubs) held.set(c.model_id, [...(held.get(c.model_id) ?? []), c]);
          const all: Model[] = d.equipment.map((m) => ({ ...m, clubs: held.get(m.id) ?? [], title: m.name ?? fromKey(m.natural_key) }));
          if (!all.length) return <Empty title="No equipment yet">Models appear once a maker's data comes in.</Empty>;
          const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
          const text = (m: Model) => `${m.brand} ${m.title} ${m.category && CATEGORY[m.category]} ${m.family ?? ""}`.toLowerCase();
          // Each list of choices is counted with the other filters on, so a choice never leads to nothing.
          const fits = (m: Model, skip?: keyof Filters) => (skip === "brand" || !f.brand || m.brand === f.brand) && (skip === "type" || !f.type || m.category === f.type) && (skip === "family" || !f.family || m.family === f.family) && (skip === "year" || !f.year || String(m.model_year) === f.year) && (skip === "specs" || !f.specs || (m.named ? "find" : "have") === f.specs) && words.every((w) => text(m).includes(w));
          const hands = (c: ClubRow) => !f.hand || c.values.handedness === f.hand || c.values.handedness === "both";
          const mine = all.filter((m) => fits(m) && (!f.hand || m.clubs.some(hands)));
          const every: Line[] = mine.flatMap((m) => m.clubs.filter(hands).map((c) => ({ c, m, club: clubName(c, m.category) })));
          const shown = every.filter((l) => !f.club || l.club === f.club);
          const count = view === "models" ? mine.length : shown.length;
          const brands = tally(all.filter((m) => fits(m, "brand")), (m) => m.brand);
          const pairs = (t: [string, number][], name = (k: string) => k): [string, string][] => t.map(([k, n]) => [k, `${name(k)} (${n})`]);
          const on = Object.values(f).some(Boolean);
          const mCols = models.filter((c) => c.key === "model" || c.key === "status" || all.some((m) => c.by!(m) !== null && c.by!(m) !== undefined));
          const lCols = lines.filter((c) => c.key === "club" || shown.some((l) => c.by!(l) !== null));
          return (
            <>
              <Search label="Find a club" hint="Any part of the brand, model or type, in any order." value={f.q} onChange={set("q")} found={count ? plural(count, view === "models" ? "model" : "club") : ""}>
                <Choose label="Brand" any={`All ${brands.length} brands`} value={f.brand} onChange={set("brand")} options={pairs(brands).sort((a, b) => a[0].localeCompare(b[0], "en-GB", { sensitivity: "base" }))} />
                <Choose label="Type" any="All types" value={f.type} onChange={set("type")} options={pairs(tally(all.filter((m) => fits(m, "type")), (m) => m.category), (k) => CATEGORY[k] ?? k)} />
                <Choose label="Range" any="All ranges" value={f.family} onChange={set("family")} options={pairs(tally(all.filter((m) => fits(m, "family")), (m) => m.family))} />
                <Choose label="Year" any="Any year" value={f.year} onChange={set("year")} options={pairs(tally(all.filter((m) => fits(m, "year")), (m) => (m.model_year ? String(m.model_year) : null))).sort((a, b) => Number(b[0]) - Number(a[0]))} />
                {view === "models" && <Choose label="Specs" any="With or without" value={f.specs} onChange={set("specs")} options={pairs(tally(all.filter((m) => fits(m, "specs")), (m) => (m.named ? "find" : "have")), (k) => (k === "find" ? "Specs to find" : "We have them"))} />}
                {view === "clubs" && <Choose label="Club" any="Every club" value={f.club} onChange={set("club")} options={pairs(tally(every, (l) => l.club))} />}
                <Choose label="Hand" any="Either hand" value={f.hand} onChange={set("hand")} options={[["right", "Right-handed"], ["left", "Left-handed"]]} />
              </Search>
              <div className="bar-row">
                <div className="seg" role="group" aria-label="Show">
                  <button aria-pressed={view === "models"} onClick={() => { setView("models"); if (f.club) set("club")(""); }}>Models</button>
                  <button aria-pressed={view === "clubs"} onClick={() => { setView("clubs"); if (f.specs) set("specs")(""); }}>Every club</button>
                </div>
                {on && <button onClick={() => setF(NONE)}>Clear filters</button>}
              </div>
              {!count ? <Empty title="No matches">Take a filter off, or try part of the name.</Empty>
                : view === "models" ? <Table caption="Models" cols={mCols} rows={sorted(mine, mCols, sort)} id={(m) => m.id} sort={sort} onSort={(s) => setSort({ ...bySort, models: s })} />
                : <Table caption="Every club" cols={lCols} rows={sorted(shown, lCols, sort)} id={(l) => l.c.model_id + l.c.key} sort={sort} onSort={(s) => setSort({ ...bySort, clubs: s })} />}
            </>
          );
        }}</Loaded>
      </section>
      <Recalls />
    </>
  );
}

export function Equipment({ id, me }: { id: string; me: Me }) {
  const load = useLoad<CourseDetail>(`/equipment/${id}`);
  return (
    <Loaded load={load}>
      {(d) => {
        const s = (d.current ?? d.kept)!.snapshot as EquipmentSnapshot;
        const source = Object.values(s.fields)[0];
        return (
          <>
            <Title sub={d.current ? `Version ${d.current.version}, published ${fmtDate(d.history[0]?.published_at)}` : "Not published"}>{`${fv(s.fields, "brand")} ${fv(s.fields, "name")}`}</Title>
            {!d.current && d.kept && <p className="notice">{d.kept.can_publish ? <>This is waiting in Review. <a href={`#/review/${d.kept.proposal_id}`}>Open it there</a></> : `Only people who sign in can see this. ${d.kept.source} doesn't let us publish it.`}</p>}
            <dl className="facts">
              <div><dt>Category</dt><dd>{CATEGORY[String(fv(s.fields, "category"))] ?? "Not set"}</dd></div>
              <div><dt>Model year</dt><dd>{fmtValue(fv(s.fields, "model_year"))}</dd></div>
              {s.fields.set_makeup && <div><dt>Set make-up</dt><dd>{fmtValue(s.fields.set_makeup.value)}</dd></div>}
              {source && <div><dt>Source</dt><dd>{source.source_name}</dd></div>}
            </dl>
            <section className="panel"><div className="section-head"><h2>Specification</h2></div>
            <SpecTable rows={s.variants.map((v) => ({ key: v.key, values: Object.fromEntries(Object.entries(v.fields).map(([k, x]) => [k, { now: x.value }])) }))} /></section>
            {d.current && <History path={`/equipment/${id}`} detail={d} me={me} reload={load.reload} />}
          </>
        );
      }}
    </Loaded>
  );
}
