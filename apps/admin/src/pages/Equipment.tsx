import { useState } from "react";
import { fv, type EquipmentSnapshot } from "@hub/schema";
import { useLoad, type CourseDetail, type EquipmentSummary, type Me } from "../api.js";
import { Empty, fmtDate, fmtValue, Initials, Loaded, plural, Search, Tag, Title, useSettled } from "../ui.js";
import { History } from "./Courses.js";
import { CATEGORY, SpecTable } from "./SpecTable.js";

/** An unpublished model has no approved name yet, so show its identity key in words. */
const fromKey = (key: string) => { const [brand, , , name] = key.split(":"); return `${brand} ${name}`.replace(/-/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase()); };

export function EquipmentList() {
  const [text, setText] = useState("");
  const q = useSettled(text);
  const load = useLoad<{ equipment: EquipmentSummary[] }>(`/equipment?q=${encodeURIComponent(q)}`);
  return (
    <>
      <Title sub="Clubs from the makers. Venues live under Courses.">Equipment</Title>
      <section className="panel">
      <Search label="Find a club" hint="Any part of the brand or model, in any order." value={text} onChange={setText} found={!load.data ? "Loading…" : !load.data.equipment.length ? "" : q ? `${plural(load.data.equipment.length, "model")} found` : plural(load.data.equipment.length, "model")} />
      <Loaded load={load}>
        {({ equipment }) => equipment.length === 0
          ? <Empty title={q ? "No matches" : "No equipment yet"}>{q ? "Try part of the name." : "Models appear once a proposal is submitted."}</Empty>
          : (
            <ul className="rows">
              {equipment.map((m) => {
                const body = (
                  <>
                    <Initials name={m.brand ?? fromKey(m.natural_key)} />
                    <span className="row-title">{m.name ? `${m.brand} ${m.name}` : fromKey(m.natural_key)}</span>
                    <span className="row-meta">{[m.category && (CATEGORY[m.category] ?? m.category), m.model_year, m.variants ? `${m.variants} ${m.variants === 1 ? "option" : "options"}` : null].filter(Boolean).join(", ")}</span>
                    {m.version ? <Tag tone="good">Version {m.version}</Tag> : m.waiting ? <Tag tone="warn">In Review</Tag> : <Tag>Wedge only</Tag>}
                  </>
                );
                return <li key={m.id}><a href={`#/equipment/${m.id}`}>{body}</a></li>;
              })}
            </ul>
          )}
      </Loaded>
      </section>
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
