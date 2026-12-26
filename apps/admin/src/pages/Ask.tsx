import { useRef, useState } from "react";
import { api, type ApiError } from "../api.js";
import { Title } from "../ui.js";

interface Answer { answer: string; from: { kind: string; id: string; name: string }[]; looked_up: string[]; unsupported: string[]; osm?: true }
interface Turn { question: string; answer?: Answer; error?: string }

const TRY = ["Which golf clubs are within 20 km of St Andrews?", "What loft is the Tour Edge driver?", "Which holes at Sage Valley have water to carry?", "Which courses do our golfers ask for most in Ireland?", "What did we last decide about scorecards?"];

/** Questions in plain words. The model looks things up in the hub and answers from what it finds. */
export function Ask() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  const send = async (question: string) => {
    if (busy) return;
    if (!question.trim()) return box.current?.focus();
    const before = turns.filter((t) => t.answer).slice(-3).map((t) => ({ question: t.question, answer: t.answer!.answer }));
    setTurns((t) => [...t, { question }]); setText(""); setBusy(true);
    let done: Partial<Turn>;
    try { done = { answer: await api<Answer>("/ask", { body: { question, before } }) }; } catch (e) { done = { error: (e as ApiError).message }; }
    setTurns((t) => [...t.slice(0, -1), { question, ...done }]); setBusy(false);
    if (done.error) setText(question);
    box.current?.focus();
  };

  return (
    <>
      <Title sub="Ask in plain words. The AI looks through venues, courses, equipment, weather and Wedge's notes, and answers from what it finds.">Ask</Title>
      {turns.length > 0 && (
        <ol className="asked" aria-label="Your questions" aria-live="polite" aria-busy={busy}>
          {turns.map((t, i) => (
            <li key={i} className="panel">
              <h2>{t.question}</h2>
              {t.error ? <p className="notice notice-warn">{t.error}</p> : !t.answer ? <p className="muted">Looking through the hub…</p> : (
                <>
                  <p className="answer">{t.answer.answer}</p>
                  {t.answer.unsupported.length > 0 && <p className="notice notice-warn">Check before you use this. {t.answer.unsupported.join(", ")} {t.answer.unsupported.length === 1 ? "isn't" : "aren't"} in anything it looked up.</p>}
                  {t.answer.from.length > 0 && <p className="muted">From {t.answer.from.map((f, n) => <span key={f.id}>{n > 0 && ", "}<a href={`#/${f.kind}/${encodeURIComponent(f.id)}`}>{f.name}</a></span>)}</p>}
                  {t.answer.osm && <p className="muted">Hole details from map data and, for some clubs, scorecards from yardage-hub, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer noopener">© OpenStreetMap contributors<span className="visually-hidden"> (opens in a new tab)</span></a>, ODbL.</p>}
                  {!t.answer.looked_up.length && <p className="notice notice-warn">It didn't look anything up, so don't rely on this answer.</p>}
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      <form className="panel ask" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <label htmlFor="question">{turns.length ? "Ask something else" : "Your question"}</label>
        <textarea id="question" ref={box} rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }} />
        <p className="actions-inline"><button className="primary" aria-disabled={busy}>{busy ? "Looking…" : "Ask"}</button></p>
        {!turns.length && <><p className="muted" id="try">Or try one of these</p><ul className="tries" aria-labelledby="try">{TRY.map((q) => <li key={q}><button type="button" onClick={() => void send(q)}>{q}</button></li>)}</ul></>}
      </form>
    </>
  );
}
