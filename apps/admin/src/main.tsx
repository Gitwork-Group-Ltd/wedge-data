import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useLoad, type Me } from "./api.js";
import { ErrorBox } from "./ui.js";
import { Overview } from "./pages/Overview.js";
import { ReviewList } from "./pages/ReviewList.js";
import { Review } from "./pages/Review.js";
import { Course, Courses } from "./pages/Courses.js";
import { Equipment, EquipmentList } from "./pages/Equipment.js";
import { Sources } from "./pages/Sources.js";
import { Integrations } from "./pages/Integrations.js";
import { Outputs } from "./pages/Outputs.js";
import { Audit } from "./pages/Audit.js";
import "./styles.css";

const NAV = [["", "Overview"], ["review", "Review"], ["courses", "Courses"], ["equipment", "Equipment"], ["sources", "Sources"], ["integrations", "Integrations"], ["api", "Data API"], ["audit", "Audit"]] as const;

function useRoute(): string[] {
  const read = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [route, set] = useState(read);
  useEffect(() => {
    const on = () => { set(read()); window.scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return route;
}

function App() {
  const [section = "", id] = useRoute();
  const me = useLoad<Me>("/me");
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      <header className="top">
        <a className="brand" href="#/">Golf Data Hub</a>
        <nav aria-label="Main">
          {NAV.map(([path, label]) => <a key={path} href={`#/${path}`} aria-current={section === path ? "page" : undefined}>{label}</a>)}
        </nav>
        {me.data && <p className="who">{me.data.email} <span>{me.data.role}</span></p>}
      </header>
      <main id="main" tabIndex={-1}>
        {me.error ? <ErrorBox error={me.error} retry={me.reload} />
          : !me.data ? <p className="loading" role="status">Loading…</p>
          : section === "" ? <Overview />
          : section === "review" ? (id ? <Review key={id} id={id} me={me.data} /> : <ReviewList />)
          : section === "courses" ? (id ? <Course key={id} id={id} me={me.data} /> : <Courses />)
          : section === "equipment" ? (id ? <Equipment key={id} id={id} me={me.data} /> : <EquipmentList />)
          : section === "sources" ? <Sources me={me.data} />
          : section === "integrations" ? <Integrations me={me.data} />
          : section === "api" ? <Outputs me={me.data} />
          : section === "audit" ? <Audit />
          : <div className="empty"><h1>Page not found</h1><p><a href="#/">Go to the overview</a></p></div>}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
