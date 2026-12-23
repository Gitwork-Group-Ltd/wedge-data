import { Tag } from "../ui.js";

type State = "ready" | "partly" | "key" | "deal" | "no";
const STATE: Record<State, { label: string; tone: "good" | "warn" | "plain" }> = {
  ready: { label: "Built in", tone: "good" }, partly: { label: "Started", tone: "warn" }, key: { label: "Needs an account", tone: "plain" },
  deal: { label: "Needs an agreement", tone: "plain" }, no: { label: "Not yet", tone: "plain" },
};

/** What the hub could draw on, and the one thing each is waiting for. */
const ITEMS: { name: string; state: State; gives: string; next: string }[] = [
  { name: "Venue directory (Overture Maps)", state: "ready", gives: "Names, addresses, phone numbers and websites. Free, and ours to store.", next: "Upload the venue file on the Sources page." },
  { name: "Course matching", state: "ready", gives: "One Wedge ID per venue, with every other system's ID held against it.", next: "Runs by itself on each import." },
  { name: "Handicap and scoring", state: "ready", gives: "Course handicap, strokes per hole, net score and Stableford.", next: "Call POST /v1/scoring with a Data API key." },
  { name: "OpenStreetMap course maps", state: "partly", gives: "Greens, tees, fairways and bunkers. Free, but kept in its own database under its own licence.", next: "Needs file storage (R2) switched on in Cloudflare, and a lawyer's view on the licence." },
  { name: "Ground height (lidar)", state: "partly", gives: "Slope and plays-like yardages from the national surveys. Free.", next: "Not proven yet: the survey's server turned our test away. Also needs the course maps." },
  { name: "Apple WeatherKit", state: "key", gives: "Wind and weather for a course.", next: "Needs a WeatherKit key from Wedge's Apple developer account." },
  { name: "Open-Meteo", state: "key", gives: "The same, if WeatherKit falls short.", next: "Needs a paid plan for commercial use." },
  { name: "Google Places", state: "key", gives: "A second opinion on addresses. Only the place ID can be kept.", next: "Pay per call. Hold off until the free directory shows gaps." },
  { name: "Mapbox", state: "key", gives: "Satellite pictures.", next: "Only worth it if the app's current maps aren't good enough." },
  { name: "Algolia", state: "no", gives: "Typo-tolerant search.", next: "The hub's own search now does this, so there's nothing to buy." },
  { name: "Scorecard photos", state: "deal", gives: "Pars, stroke indexes and yardages read from players' photos.", next: "The app's terms need to let us use what players upload." },
  { name: "Player ratings and reviews", state: "deal", gives: "What golfers think of a course.", next: "Comes from the app. Needs the same change to its terms." },
  { name: "Caddie strategy", state: "no", gives: "Where to aim, from maps, height and wind together.", next: "Comes after course maps, height and weather." },
  { name: "BRS Golf tee times", state: "deal", gives: "Live tee times and booking.", next: "Needs a partnership." },
  { name: "GHIN and England Golf", state: "deal", gives: "Official handicap sync in the US and England.", next: "Needs approval from the USGA and from England Golf." },
  { name: "Golfbert full dataset", state: "deal", gives: "Hole maps for its whole catalogue, for a $120,000 one-off.", next: "Check the terms allow storing it first. The free maps may cover enough." },
];

export function Catalogue() {
  return (
    <section className="panel" aria-labelledby="catalogue">
      <div className="section-head"><div><h2 id="catalogue">More to connect</h2><p className="muted">What each one would add, and what it's waiting for.</p></div></div>
      <ul className="rows">
        {ITEMS.map((i) => (
          <li key={i.name}><div>
            <span className="row-title">{i.name}</span>
            <span className="row-meta">{i.gives} {i.next}</span>
            <Tag tone={STATE[i.state].tone}>{STATE[i.state].label}</Tag>
          </div></li>
        ))}
      </ul>
    </section>
  );
}
