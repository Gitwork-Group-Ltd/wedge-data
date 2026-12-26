import { plural } from "../ui.js";

type State = "partly" | "no" | "key" | "deal";
/** Easiest first, by what each is waiting for. */
const GROUPS: [State, string, string][] = [
  ["partly", "Free, and ready to build", "Nothing needed from anyone."],
  ["key", "Needs someone to sign up", "An account or a key, then it can be connected."],
  ["deal", "Needs permission or an agreement", "Someone has to ask first."],
  ["no", "Later", "Waits for something else to be finished."],
];

/** What the hub could add, and the one thing each is waiting for. Anything already running is left out. */
const ITEMS: { name: string; state: State; gives: string; next: string }[] = [
  { name: "South Korea", state: "key", gives: "Every course with its holes and whether it's still open, updated daily. Free.", next: "Someone signs up at data.go.kr for a free key." },
  { name: "Aerial photos", state: "partly", gives: "Free national photos of England, France, the Netherlands, Spain, Switzerland and New Zealand, sharp enough to trace our own greens and bunkers.", next: "Needs a tracing tool. What we trace would be ours, with a credit." },
  { name: "Ground height (lidar)", state: "partly", gives: "Slope and plays-like yardages from the national surveys. Free.", next: "Not proven yet: the survey's server turned our test away. Also needs the course maps." },
  { name: "Safety recalls", state: "partly", gives: "Recalled carts, trolleys and batteries in the UK, US and Canada. Free.", next: "Ready to build." },
  { name: "Clubhouse hygiene ratings", state: "partly", gives: "The kitchen's food hygiene rating at UK clubs, and a sign the club is still trading. Free.", next: "Ready to build." },
  { name: "Tides", state: "partly", gives: "High and low water for links courses, worldwide. Free.", next: "Ready to build." },
  { name: "Clubs that have closed", state: "key", gives: "Companies House shows when a club's company is wound up. Free.", next: "Someone signs up for a free Companies House key." },
  { name: "Equipment prices and photos", state: "key", gives: "Golf shops' product feeds, which also pay commission on sales.", next: "Someone joins Awin and applies to each shop. Check how long we may keep the data." },
  { name: "Apple WeatherKit", state: "key", gives: "A second forecast, if the free ones fall short.", next: "Needs a WeatherKit key from Wedge's Apple developer account." },
  { name: "Sport England Active Places", state: "deal", gives: "Holes, driving range bays and build years for England.", next: "Ask Sport England whether a commercial product may use it." },
  { name: "Turismo de Portugal", state: "deal", gives: "Holes, par, designer and opening year for Portugal's courses.", next: "No licence is stated, so ask first." },
  { name: "Google Places", state: "key", gives: "A second opinion on addresses. Only the place ID can be kept.", next: "Pay per call. Hold off until the free directory shows gaps." },
  { name: "Mapbox", state: "key", gives: "Satellite pictures.", next: "Only worth it if the app's current maps aren't good enough." },
  { name: "Scorecard photos", state: "deal", gives: "Pars, stroke indexes and yardages read from players' photos.", next: "The app's terms need to let us use what players upload." },
  { name: "Player ratings and reviews", state: "deal", gives: "What golfers think of a course.", next: "Comes from the app. Needs the same change to its terms." },
  { name: "Caddie strategy", state: "no", gives: "Where to aim, from maps, height and wind together.", next: "Comes after course maps, height and weather." },
  { name: "BRS Golf tee times", state: "deal", gives: "Live tee times and booking.", next: "Needs a partnership." },
  { name: "Conforming club and ball lists", state: "deal", gives: "Whether a driver or ball is legal for competition.", next: "Ask the USGA and The R&A. Their terms don't allow commercial use without permission." },
  { name: "GHIN and England Golf", state: "deal", gives: "Official handicap sync in the US and England.", next: "Needs approval from the USGA and from England Golf." },
  { name: "Golfbert full dataset", state: "deal", gives: "Hole maps for its whole catalogue, for a $120,000 one-off.", next: "Check the terms allow storing it first. The free maps may cover enough." },
];

export function Catalogue() {
  return (
    <section className="panel" aria-labelledby="catalogue">
      <div className="section-head"><div><h2 id="catalogue">What we could add</h2><p className="muted">Grouped by what's in the way.</p></div></div>
      {GROUPS.map(([state, label, sub]) => {
        const items = ITEMS.filter((i) => i.state === state);
        return (
          <details key={state} className="recipe"><summary>{label}<span className="muted">{plural(items.length, "idea")}. {sub}</span></summary>
            <ul className="ideas">{items.map((i) => <li key={i.name}><h3>{i.name}</h3><p>{i.gives}</p><p className="muted">{i.next}</p></li>)}</ul>
          </details>
        );
      })}
    </section>
  );
}
