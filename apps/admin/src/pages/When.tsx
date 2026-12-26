import { useLoad } from "../api.js";
import { Choose, sorted, Table, tally, useKept, type Column, type Sort } from "../Table.js";
import { countryName, Empty, Loaded, plural, Search, Title } from "../ui.js";

interface Month { month: number; score: number; high_c: number; rain_mm: number; wind_ms: number; daylight_h: number }
interface Area { name: string | null; country_code: string; courses: number; best_in_words: string | null; months: Month[] }
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const title = (a: Area) => (a.name ? `${a.name}${a.name.startsWith("Rest of") ? "" : `, ${countryName(a.country_code)}`}` : countryName(a.country_code));

/** Where the weather usually suits golf, for planning a trip. */
export function When() {
  const load = useLoad<{ data: Area[]; attribution: { name: string; attribution: string | null }[] }>("/when-to-play");
  const [f, setF] = useKept("when:filters", { q: "", month: new Date().getMonth(), country: "" });
  const [sort, setSort] = useKept<Sort>("when:sort", { key: "score", dir: "descending" });
  const at = (a: Area) => a.months[f.month]!;
  const cols: Column<Area>[] = [
    { key: "place", label: "Place", show: title, by: title },
    { key: "score", label: "Playing, out of 100", show: (a) => <span className={`score score-${at(a).score >= 70 ? "green" : at(a).score >= 45 ? "amber" : "red"}`}>{at(a).score}</span>, by: (a) => at(a).score, end: true },
    { key: "high", label: "High", show: (a) => `${at(a).high_c}°C`, by: (a) => at(a).high_c, end: true },
    { key: "rain", label: "Rain", show: (a) => `${at(a).rain_mm} mm`, by: (a) => at(a).rain_mm, end: true },
    { key: "wind", label: "Wind", show: (a) => `${Math.round(at(a).wind_ms * 2.23694)} mph`, by: (a) => at(a).wind_ms, end: true },
    { key: "light", label: "Daylight", show: (a) => `${at(a).daylight_h} hours`, by: (a) => at(a).daylight_h, end: true },
    { key: "best", label: "Best months", show: (a) => a.best_in_words ?? "Tough all year" },
    { key: "courses", label: "Courses", show: (a) => a.courses.toLocaleString("en-GB"), by: (a) => a.courses, end: true },
  ];
  return (
    <>
      <Title sub="Where the usual weather suits golf in each month. The app can use it to suggest trips, and Ask can answer questions about it.">When to play</Title>
      <section className="panel">
        <Loaded load={load}>{({ data, attribution }) => {
          if (!data.length) return <Empty title="Nothing here yet">It appears once the climate averages are loaded.</Empty>;
          const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
          const named = data.filter((a) => words.every((w) => title(a).toLowerCase().includes(w)));
          const mine = sorted(named.filter((a) => !f.country || a.country_code === f.country), cols, sort);
          return (
            <>
              <Search label="Find a place" hint="A country, or a region of a larger one." value={f.q} onChange={(q) => setF({ ...f, q })} found={mine.length ? plural(mine.length, "place") : ""}>
                <label className="finder-side">Month<select value={f.month} onChange={(e) => setF({ ...f, month: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}</select></label>
                <Choose label="Country" any="All countries" value={f.country} onChange={(country) => setF({ ...f, country })} options={tally(named, (a) => a.country_code).filter(([c, n]) => n > 1 || c === f.country).map(([k, n]) => [k, `${countryName(k)} (${n})`])} />
              </Search>
              {!mine.length ? <Empty title="No matches">Try another name, or take the country off.</Empty> : <Table caption={`Golf weather in ${MONTHS[f.month]}`} cols={cols} rows={mine} id={(a) => `${a.country_code}${a.name}`} sort={sort} onSort={setSort} />}
              <p className="muted">Averages over many years, not a forecast. Each figure is the middle one across the area's courses, and the playing score is our own. Places need at least 15 courses to be listed. {attribution.map((a) => a.attribution ?? a.name).join(". ")}</p>
            </>
          );
        }}</Loaded>
      </section>
    </>
  );
}
