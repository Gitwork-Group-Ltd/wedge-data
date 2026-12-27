import { StrictMode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { useLoad, type Me } from "./api.js";
import { ErrorBox, Icon, Title, type IconName } from "./ui.js";
import logo from "./assets/wedge-logo-white.svg";
import { Overview } from "./pages/Overview.js";
import { ReviewList } from "./pages/ReviewList.js";
import { Review } from "./pages/Review.js";
import { ImportPage } from "./pages/Import.js";
import { Card } from "./pages/Card.js";
import { Course, Courses, Venue } from "./pages/Courses.js";
import { Equipment, EquipmentList } from "./pages/Equipment.js";
import { Sources } from "./pages/Sources.js";
import { Integrations } from "./pages/Integrations.js";
import { Requests } from "./pages/Requests.js";
import { Allow } from "./pages/Allow.js";
import { PlatformPage, PLATFORMS } from "./pages/Platforms.js";
import { ConnectNew } from "./pages/ConnectNew.js";
import { Ask } from "./pages/Ask.js";
import { Organised } from "./pages/Organised.js";
import { Knowledge, Note, Topic } from "./pages/Knowledge.js";
import { Outputs } from "./pages/Outputs.js";
import { Coverage } from "./pages/Coverage.js";
import { Business } from "./pages/Business.js";
import { Guide } from "./pages/Guide.js";
import { When } from "./pages/When.js";
import { Tournaments } from "./pages/Tournaments.js";
import { Jobs } from "./pages/Jobs.js";
import { Audit } from "./pages/Audit.js";
import { Share } from "./pages/Share.js";
import "./styles.css";

const NAV: [string, [path: string, label: string, icon: IconName][]][] = [
  ["Overview", [["", "Dashboard", "dashboard"], ["review", "Review", "check"], ["coverage", "Coverage", "globe"]]],
  ["Golf", [["courses", "Courses", "map"], ["equipment", "Equipment", "bag"], ["requests", "Requests", "golf-hole"], ["tournaments", "Tournaments", "groups"], ["when", "When to play", "globe"], ["guide", "Guide", "notes"]]],
  ["Brain", [["ask", "Ask", "search"], ["organised", "AI layer", "check"], ["knowledge", "Knowledge", "notes"]]],
  ["Data", [["sources", "Sources", "document"], ["integrations", "Integrations", "subscribe"], ["api", "Data API", "globe"], ["jobs", "Jobs", "hourglass"]]],
  ["Records", [["business", "Business", "dashboard"], ["share", "Share", "groups"], ["audit", "Audit", "notes"]]],
];
const ROLE = { viewer: "Viewer", reviewer: "Reviewer", admin: "Admin" } as const;

/** The menu is a sidebar when there's room and a popover behind a button when there isn't. */
function useWide() {
  const query = "(width >= 68rem)";
  return useSyncExternalStore((fn) => { const m = matchMedia(query); m.addEventListener("change", fn); return () => m.removeEventListener("change", fn); }, () => matchMedia(query).matches);
}

/** Pages without their own menu entry light up the one they belong to. */
const PARENT: Record<string, string> = { venues: "courses", imports: "sources", allow: "integrations", connect: "integrations" };

function Side({ section, me, waiting }: { section: string; me: Me | null; waiting: number }) {
  const wide = useWide();
  const menu = useRef<HTMLDivElement>(null);
  const close = () => { if (!wide) menu.current?.hidePopover(); };
  return (
    <header className="side">
      <a className="brand" href="#/"><img src={logo} width="87.5" height="35" alt="Wedge" /><span className="chip">Data hub</span></a>
      <nav aria-label="Main">
        <button className="menu-button" popoverTarget="menu" aria-controls="menu">Menu{waiting > 0 && <span className="visually-hidden">, {waiting} to review</span>}</button>
        <div id="menu" className="menu" ref={menu} popover={wide ? undefined : "auto"}>
          {NAV.map(([group, links]) => (
            <div key={group}>
              <p className="group" id={`nav-${group}`}>{group}</p>
              <ul aria-labelledby={`nav-${group}`}>
                {links.filter(([path]) => (path !== "business" && path !== "share") || me?.role === "admin").map(([path, label, icon]) => (
                  <li key={path}>
                    <a href={`#/${path}`} aria-current={(PARENT[section] ?? section) === path ? "page" : undefined} onClick={close}>
                      <Icon name={icon} />{label}
                      {path === "review" && waiting > 0 && <span className="count">{waiting}<span className="visually-hidden"> to review</span></span>}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="side-foot">
            <a href="/cdn-cgi/access/logout"><Icon name="logout" />Sign out</a>
            {me && <p>{me.email}</p>}
          </div>
        </div>
      </nav>
    </header>
  );
}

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
  const counts = useLoad<{ waiting: number }>("/overview");
  const waiting = counts.data?.waiting ?? 0;
  const platform = PLATFORMS.find((p) => p.id === id);
  // Moving between pages is when the number is likely to have changed.
  useEffect(() => { void counts.reload(); }, [section, id]);
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to content</a>
      <Side section={section} me={me.data} waiting={waiting} />
      <main id="main" tabIndex={-1}>
        <div className="topbar">
          <div id="page-title" />
          {me.data && <p className="account"><span className="avatar" aria-hidden="true">{me.data.email[0]}</span><span><strong>{me.data.email.split("@")[0]}</strong><span className="visually-hidden">, </span><small>{ROLE[me.data.role]}</small></span></p>}
        </div>
        <div className="page">
        {me.error ? <ErrorBox error={me.error} retry={me.reload} />
          : !me.data ? <p className="loading" role="status">Loading…</p>
          : section === "" ? <Overview admin={me.data.role === "admin"} />
          : section === "review" ? (id ? <Review key={id} id={id} me={me.data} /> : <ReviewList me={me.data} />)
          : section === "courses" ? (id ? <Course key={id} id={id} me={me.data} /> : <Courses />)
          : section === "cards" && id ? <Card key={id} id={decodeURIComponent(id)} />
          : section === "venues" && id ? <Venue key={id} id={id} me={me.data} />
          : section === "imports" && id ? <ImportPage key={id} id={id} me={me.data} />
          : section === "equipment" ? (id ? <Equipment key={id} id={id} me={me.data} /> : <EquipmentList />)
          : section === "sources" ? <Sources me={me.data} />
          : section === "integrations" || section === "connect" ? (id === "new" ? <ConnectNew me={me.data} /> : platform ? <PlatformPage key={id} platform={platform} me={me.data} /> : <Integrations me={me.data} />)
          : section === "allow" && id ? <Allow key={id} query={decodeURIComponent(id)} me={me.data} />
          : section === "coverage" ? <Coverage />
          : section === "requests" ? <Requests me={me.data} />
          : section === "organised" ? <Organised me={me.data} />
          : section === "ask" ? <Ask />
          : section === "knowledge" ? (id?.startsWith("topic:") ? <Topic key={id} topic={decodeURIComponent(id.slice(6))} /> : id ? <Note key={id} me={me.data} id={decodeURIComponent(id)} /> : <Knowledge />)
          : section === "api" ? <Outputs me={me.data} />
          : section === "tournaments" ? <Tournaments />
          : section === "when" ? <When />
          : section === "guide" ? <Guide />
          : section === "business" && me.data.role === "admin" ? <Business />
          : section === "share" && me.data.role === "admin" ? <Share me={me.data} />
          : section === "jobs" ? <Jobs />
          : section === "audit" ? <Audit />
          : <><Title>Page not found</Title><p><a href="#/">Go to the dashboard</a></p></>}
        </div>
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
