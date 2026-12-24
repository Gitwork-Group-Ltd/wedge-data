import { useLoad } from "../api.js";
import { useKept } from "../Table.js";
import { Empty, Loaded, plural, Search, Title } from "../ui.js";

type Kind = "rule" | "format" | "word";
interface Entry { id: string; kind: Kind; group: string; title: string; text: string; penalty?: string; rule?: string; also?: string }
interface Data { edition: string; note: string; entries: Entry[] }
const KIND: Record<Kind, [many: string, one: string]> = { rule: ["Rules", "rule"], format: ["Formats", "format"], word: ["Golf words", "word"] };

/** The rules, formats and words the app can show. All of it is on the page, so there's nothing to open. */
export function Guide() {
  const load = useLoad<Data>("/guide");
  const [q, setQ] = useKept("guide:q", "");
  const [kind, setKind] = useKept<Kind>("guide:kind", "rule");
  return (
    <>
      <Title sub="Rules, playing formats and golf words in Wedge's own plain English. The app can show all of it, and Ask uses it to answer rules questions.">Guide</Title>
      <Loaded load={load}>{(d) => {
        const words = q.toLowerCase().split(/\s+/).filter(Boolean);
        const text = (e: Entry) => `${e.title} ${e.group} ${e.text} ${e.also ?? ""} ${e.rule ? `rule ${e.rule}` : ""}`.toLowerCase();
        const hits = d.entries.filter((e) => words.every((w) => text(e).includes(w)));
        const shown = hits.filter((e) => e.kind === kind);
        const groups = [...new Set(shown.map((e) => e.group))];
        return (
          <>
            <p className="notice">{d.note}</p>
            <section className="panel">
              <Search label="Find a rule, format or word" hint="Say it how you'd say it, such as lost ball or puddle." value={q} onChange={setQ} found={shown.length ? plural(shown.length, KIND[kind][1]) : ""} />
              <div className="seg seg-gap" role="group" aria-label="Show">
                {(Object.keys(KIND) as Kind[]).map((k) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND[k][0]} {hits.filter((e) => e.kind === k).length}</button>)}
              </div>
              {!shown.length && <Empty title="No matches">Try another word, or look under a different heading above.</Empty>}
              {groups.map((g) => (
                <section key={g} className="guide-group">
                  <h2>{g}</h2>
                  <ul className="cards">{shown.filter((e) => e.group === g).map((e) => (
                    <li key={e.id}>
                      <h3>{e.title}</h3>
                      <p>{e.text}</p>
                      {e.penalty && <p className="muted">Penalty: {e.penalty}</p>}
                      {e.rule && <p className="muted">{e.rule.startsWith("Model") ? e.rule : `Rule ${e.rule}`}</p>}
                    </li>
                  ))}</ul>
                </section>
              ))}
            </section>
          </>
        );
      }}</Loaded>
    </>
  );
}
