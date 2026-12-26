import { useLoad, type Tournament } from "../api.js";
import { Choose, sorted, Table, tally, useKept, type Column, type Sort } from "../Table.js";
import { countryName, Empty, Loaded, plural, Search, Title } from "../ui.js";

type Row = Tournament & { venue_id: string | null };
interface Filters { q: string; series: string; decade: string; country: string }
const NONE: Filters = { q: "", series: "", decade: "", country: "" };
const PAGE = 100;
const decade = (y: number) => String(Math.floor(y / 10) * 10);
const COLS: Column<Row>[] = [
  { key: "name", label: "Tournament", show: (t) => t.name, by: (t) => t.series ?? t.name },
  { key: "year", label: "Year", show: (t) => t.year, by: (t) => t.year, end: true },
  { key: "winners", label: "Won by", show: (t) => t.winners, by: (t) => t.winners },
  { key: "place", label: "Played at", show: (t) => (t.venue_id ? <a href={`#/venues/${t.venue_id}`}>{t.place}</a> : t.place), by: (t) => t.place },
];

/** Who won what, and where. */
export function Tournaments() {
  const load = useLoad<{ data: Row[] }>("/tournaments");
  const [f, setF] = useKept<Filters>("tournaments:filters", NONE);
  const [sort, setSort] = useKept<Sort>("tournaments:sort", { key: "year", dir: "descending" });
  const [shown, setShown] = useKept("tournaments:shown", PAGE);
  const change = (next: Filters) => { setF(next); setShown(PAGE); };
  const set = (k: keyof Filters) => (v: string) => change({ ...f, [k]: v });
  return (
    <>
      <Title sub="Who won what, and where, back to 1860. The app can show a course's history, and Ask can answer questions about it.">Tournaments</Title>
      <section className="panel">
        <Loaded load={load}>{({ data }) => {
          if (!data.length) return <Empty title="No tournaments yet">They appear once the Wikidata source is approved and its list is loaded.</Empty>;
          const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
          // Each list of choices is counted with the other filters on, so a choice never leads to nothing.
          const fits = (t: Row, skip?: keyof Filters) => (skip === "series" || !f.series || t.series === f.series) && (skip === "decade" || !f.decade || decade(t.year) === f.decade) && (skip === "country" || !f.country || t.country_code === f.country) &&
            words.every((w) => `${t.name} ${t.series ?? ""} ${t.place} ${t.winners ?? ""} ${t.year}`.toLowerCase().includes(w));
          const mine = sorted(data.filter((t) => fits(t)), COLS, sort);
          const pairs = (of: (t: Row) => string | null, skip: keyof Filters, name = (k: string) => k): [string, string][] => tally(data.filter((t) => fits(t, skip)), of).map(([k, n]) => [k, `${name(k)} (${n})`]);
          return (
            <>
              <Search label="Find a tournament" hint="Any part of the name, course, winner or year, in any order." value={f.q} onChange={set("q")} found={mine.length ? plural(mine.length, "tournament") : ""}>
                <Choose label="Tournament" any="All tournaments" value={f.series} onChange={set("series")} options={pairs((t) => t.series, "series")} />
                <Choose label="Decade" any="Any decade" value={f.decade} onChange={set("decade")} options={pairs((t) => decade(t.year), "decade", (k) => `${k}s`).sort((a, b) => Number(b[0]) - Number(a[0]))} />
                <Choose label="Country" any="All countries" value={f.country} onChange={set("country")} options={pairs((t) => t.country_code, "country", countryName)} />
              </Search>
              {Object.values(f).some(Boolean) && <div className="bar-row"><button onClick={() => change(NONE)}>Clear filters</button></div>}
              {!mine.length ? <Empty title="No matches">Take a filter off, or try part of the name.</Empty> : <Table caption="Tournaments" cols={COLS} rows={mine.slice(0, shown)} id={(t) => t.id} sort={sort} onSort={setSort} />}
              {mine.length > shown && <button onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, mine.length - shown)} more of {mine.length.toLocaleString("en-GB")}</button>}
              <p className="muted">From <a href="https://www.wikidata.org/" target="_blank" rel="noreferrer noopener">Wikidata<span className="visually-hidden"> (opens in a new tab)</span></a>, free to use (CC0). People edit it, so some winners and dates are missing.</p>
            </>
          );
        }}</Loaded>
      </section>
    </>
  );
}
