import { Tag } from "../ui.js";

type State = "ready" | "partly" | "key" | "deal" | "no";
const STATE: Record<State, { label: string; tone: "good" | "warn" | "plain" }> = {
  ready: { label: "Built in", tone: "good" }, partly: { label: "Started", tone: "warn" }, key: { label: "Needs an account", tone: "plain" },
  deal: { label: "Needs an agreement", tone: "plain" }, no: { label: "Not yet", tone: "plain" },
};

/** What the hub could draw on, and the one thing each is waiting for. */
const ITEMS: { name: string; state: State; gives: string; next: string }[] = [
  { name: "Venue directory (Overture Maps)", state: "ready", gives: "Names, addresses, phone numbers and websites. Free, and ours to store.", next: "Upload the venue file on the Sources page." },
  { name: "Government lists", state: "ready", gives: "France, Finland, Mexico, Utah, British Columbia, Victoria, Quebec and the Basque Country publish their golf courses. Most give holes or a phone number and website. Free, and ours to store.", next: "Approve each one on the Sources page, then publish its list." },
  { name: "South Korea", state: "key", gives: "Every course with its holes and whether it's still open, updated daily. Free.", next: "Someone signs up at data.go.kr for a free key." },
  { name: "Aerial photos", state: "partly", gives: "Free national photos of England, France, the Netherlands, Spain, Switzerland and New Zealand, sharp enough to trace our own greens and bunkers.", next: "Needs a tracing tool. What we trace would be ours, with a credit." },
  { name: "Wikidata", state: "ready", gives: "Course designers, opening years and websites. Free, with no conditions.", next: "Upload the file on the Sources page, after the venues." },
  { name: "Club websites, read by AI", state: "ready", gives: "Holes, par and scorecards from each club's own site, a few an hour.", next: "Add it on the Integrations page. A person approves what it finds." },
  { name: "Course matching", state: "ready", gives: "One Wedge ID per venue, with every other system's ID held against it.", next: "Runs by itself on each import." },
  { name: "Handicap and scoring", state: "ready", gives: "Course handicap, strokes per hole, net score and Stableford.", next: "Get permission before the app shows it. The USGA and The R&A restrict who may use the World Handicap System formula." },
  { name: "OpenStreetMap course maps", state: "ready", gives: "Greens, tees, fairways and bunkers. Free, but kept in its own database under its own licence.", next: "Shown on each venue's page. A lawyer should look at the licence before the app uses it." },
  { name: "Ground height (lidar)", state: "partly", gives: "Slope and plays-like yardages from the national surveys. Free.", next: "Not proven yet: the survey's server turned our test away. Also needs the course maps." },
  { name: "Weather for golfers", state: "ready", gives: "Two days of wind, rain and warnings for any venue, daylight, how far the ball will carry and the best four hours to play. In England, how wet the ground is. Free.", next: "Approve MET Norway, the US National Weather Service and the Environment Agency's rain gauges on the Sources page." },
  { name: "What a shot plays like", state: "ready", gives: "Yards to add or take off for slope, wind, temperature and altitude.", next: "Call POST /v1/plays-like with a Data API key." },
  { name: "Photos of courses", state: "ready", gives: "Wikimedia Commons photos and aerial photos of US, French, Dutch, Spanish and Swiss courses, each with its credit.", next: "Approve Wikimedia Commons and the aerial photo sources." },
  { name: "AI sorting", state: "ready", gives: "Works out what each venue is, which belong together, and sums up every note. Runs by itself.", next: "Check and accept its groups under AI layer." },
  { name: "Questions in plain words", state: "ready", gives: "The AI looks through everything here and answers, with links to what it used.", next: "Open Ask in the menu. Apps can call POST /v1/ask." },
  { name: "Safety recalls", state: "partly", gives: "Recalled carts, trolleys and batteries in the UK, US and Canada. Free.", next: "Found and free to use. Not built yet." },
  { name: "Clubhouse hygiene ratings", state: "partly", gives: "The kitchen's food hygiene rating at UK clubs, and a sign the club is still trading. Free.", next: "Found and free to use. Not built yet." },
  { name: "Tides", state: "partly", gives: "High and low water for links courses, worldwide. Free.", next: "Found and free to use. Not built yet." },
  { name: "Clubs that have closed", state: "key", gives: "Companies House shows when a club's company is wound up. Free.", next: "Someone signs up for a free Companies House key." },
  { name: "Equipment prices and photos", state: "key", gives: "Golf shops' product feeds, which also pay commission on sales.", next: "Someone joins Awin and applies to each shop. Check how long we may keep the data." },
  { name: "Apple WeatherKit", state: "key", gives: "A second forecast, if the free ones fall short.", next: "Needs a WeatherKit key from Wedge's Apple developer account." },
  { name: "Sport England Active Places", state: "deal", gives: "Holes, driving range bays and build years for England.", next: "Ask Sport England whether a commercial product may use it." },
  { name: "Turismo de Portugal", state: "deal", gives: "Holes, par, designer and opening year for Portugal's courses.", next: "No licence is stated, so ask first." },
  { name: "Google Places", state: "key", gives: "A second opinion on addresses. Only the place ID can be kept.", next: "Pay per call. Hold off until the free directory shows gaps." },
  { name: "Mapbox", state: "key", gives: "Satellite pictures.", next: "Only worth it if the app's current maps aren't good enough." },
  { name: "Algolia", state: "no", gives: "Typo-tolerant search.", next: "The hub's own search now does this, so there's nothing to buy." },
  { name: "Scorecards from the app", state: "ready", gives: "Pars, stroke indexes and yardages golfers already use in the Wedge app.", next: "The app's terms need to cover it. Then approve the source and give the app a key." },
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
