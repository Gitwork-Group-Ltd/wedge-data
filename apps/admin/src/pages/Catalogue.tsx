import { plural } from "../ui.js";

type State = "partly" | "no" | "key" | "deal";
/** Easiest first, by what each is waiting for. */
const GROUPS: [State, string, string][] = [
  ["partly", "Free, and ready to build", "Nothing needed from anyone."],
  ["key", "Needs someone to sign up", "An account or a key, then it can be connected."],
  ["deal", "Needs permission or an agreement", "Someone has to ask first."],
  ["no", "Later", "Waits for something else to be finished."],
];

/** How to get a key: where to sign up, what to press, the name to save it under, and anything that could stop us. */
interface Key { url: string; steps: string[]; secret: string; check: string }
/** What the hub could add, and the one thing each is waiting for. Anything already running is left out. */
const ITEMS: { name: string; state: State; gives: string; next: string; key?: Key }[] = [
  { name: "New Zealand course outlines", state: "key", gives: "The shape of New Zealand's courses, from the national maps. Free.", next: "Someone signs up with Land Information New Zealand (LINZ).",
    key: { url: "https://www.linz.govt.nz/data/linz-data-service/guides-and-documentation/creating-an-api-key", secret: "INTEGRATION_LINZ", steps: ["Create a free Koordinates ID on the LINZ Data Service.", "Open the menu under your name and choose API Keys, then Create API Key.", "Pick \"Data access only\"."], check: "We haven't yet confirmed which of its maps has golf courses." } },
  { name: "Met Office forecasts", state: "key", gives: "The Met Office's own forecast for UK courses. Free for up to 360 requests a day.", next: "Someone signs up for Weather DataHub.",
    key: { url: "https://datahub.metoffice.gov.uk/pricing/site-specific", secret: "INTEGRATION_METOFFICE", steps: ["Create a Weather DataHub account.", "Subscribe to the free Site Specific plan.", "Copy the key straight away. It's only shown once."], check: "360 a day is enough to cover busy courses, not all of them. Read whether the free plan allows commercial use." } },
  { name: "UK tide times", state: "key", gives: "High and low water at 607 places round the UK, today and six days ahead. Free for a year at a time.", next: "Someone signs up with the Admiralty.",
    key: { url: "https://api.gov.uk/ukho/uk-tidal-api-discovery/", secret: "INTEGRATION_ADMIRALTY", steps: ["Create an account on the Admiralty developer portal.", "Subscribe to UK Tidal API Discovery.", "Copy the primary key from your profile."], check: "The free plan doesn't let us keep the times, only show them live." } },
  { name: "Our own greens and bunkers", state: "partly", gives: "Traced from the free national aerial photos the hub already shows.", next: "Needs a tracing tool. What we trace would be ours, with a credit." },
  { name: "Finer ground height (lidar)", state: "partly", gives: "The slope of greens, where a country has flown a detailed survey. We already hold height above sea level and how much each mapped hole climbs. Free.", next: "Ready to try, one country at a time." },
  { name: "Tides worldwide", state: "partly", gives: "High and low water for links courses, worldwide. Free.", next: "Ready to build." },
  { name: "Clubs that have closed", state: "key", gives: "Companies House shows when a club's company is wound up. Free, up to 600 requests every five minutes.", next: "Someone signs up for a free Companies House key.",
    key: { url: "https://developer.company-information.service.gov.uk/developer-guidelines", secret: "INTEGRATION_COMPANIES_HOUSE", steps: ["Register on the Companies House developer hub.", "Create an application and choose Live.", "Add a REST key to it and copy it."], check: "It takes its key in a way our connect form doesn't offer yet, so it needs a small change here first." } },
  { name: "Equipment prices and photos", state: "key", gives: "Golf shops' product feeds, which also pay commission on sales.", next: "Someone joins Awin and applies to each shop.",
    key: { url: "https://success.awin.com/articles/en_US/Knowledge/How-can-I-access-a-Product-Feed", secret: "INTEGRATION_AWIN", steps: ["Join Awin as a publisher and apply to each golf shop's programme.", "Once a shop says yes, open Toolbox, then Create-a-Feed.", "Choose the shops and copy the download address."], check: "Check whether joining costs anything, and how long we may keep the data. The key is part of the address, so never paste it into a chat." } },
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
      <div className="section-head"><div><h2 id="catalogue">What we could add</h2><p className="muted">Grouped by what's in the way. Free unless it says otherwise.</p></div><a className="button" href="#/integrations/new">Connect an API</a></div>
      {GROUPS.map(([state, label, sub]) => {
        const items = ITEMS.filter((i) => i.state === state);
        return (
          <details key={state} className="recipe"><summary>{label}<span className="muted">{plural(items.length, "idea")}. {sub}</span></summary>
            <ul className="ideas">{items.map((i) => <li key={i.name}><h3>{i.name}</h3><p>{i.gives}</p><p className="muted">{i.next}</p>{i.key && <SetUp name={i.name} k={i.key} />}</li>)}</ul>
          </details>
        );
      })}
    </section>
  );
}

function SetUp({ name, k }: { name: string; k: Key }) {
  return (
    <details className="recipe"><summary>How to set it up<span className="visually-hidden">: {name}</span></summary>
      <ol>
        {k.steps.map((s) => <li key={s}>{s}</li>)}
        <li>In Cloudflare, open the hub's Worker, then Settings, then Variables and Secrets. Add a secret called <code>{k.secret}</code> and paste the key there. Never put it in a chat or an email.</li>
        <li>Ask Claude to connect it. If the API gives a plain list of venues or clubs, you can do it yourself with <a href="#/integrations/new">Connect an API</a>.</li>
      </ol>
      <p className="muted">{k.check}</p>
      <p><a href={k.url} target="_blank" rel="noreferrer noopener">Official instructions<span className="visually-hidden"> for {name} (opens in a new tab)</span></a></p>
    </details>
  );
}
