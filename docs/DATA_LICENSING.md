# Data licensing

First draft, 23 December 2026. This records how the hub is built and what still needs a lawyer. **It is not legal advice, and nothing here has been legally cleared.**

## The rule

Nothing is imported unless its source is in the registry, a person has approved its terms, and `can_store` is true. The server enforces this on every write, and checks publishing rights again at publish and at rollback.

| Source type | Stored | Published | Notes |
|---|---|---|---|
| Open data | If its licence allows | If its licence allows | Attribution is served with the data |
| Club websites | Individual facts, with link and date | If the registry entry allows | No descriptions, photos, logos or maps |
| OpenStreetMap | In its own database only | Off until confirmed | See below |
| yardage-hub scorecards | In the OpenStreetMap database only | Off until confirmed | See below |
| golfapi.io | Yes, in its own database only | No. Shown to people who sign in | Its terms allow storing and combining, and forbid passing it on as a dataset or API. See below |
| Other paid providers | No | No | Compare only |
| Wedge's notes (wiki, meetings, releases) | In their own database only | No | People who sign in, and keys an admin allows |
| Golfbert, iGolf, Golf Intelligence, GolfKit, GolfCourseAPI | No, including their IDs | No | Not connected at all |
| Existing Wedge data | Marked origin "unknown" | No, until its source is confirmed | |
| Scorecards sent by app users | Not yet | Not yet | Depends on the app's terms |

## golfapi.io

Its [terms](https://golfapi.io/terms.php), read on 23 December 2026, say a customer may store and cache the data for its own products, combine it with other data, keep using it after access ends, and show parts of it to end users. They forbid offering it as a standalone dataset, API, feed or download, and ask for it to be protected from scraping. They don't mention AI.

So the hub:

- keeps it in `hub_licensed`, a database that `/v1`, exports, notifications and assistants can't reach. Foundry's console gets counts only.
- marks it as not for AI, because the terms are silent.
- joins it to a Wedge ID and never copies a value into the main database, so it can be dropped provider by provider as Wedge's own data replaces it.
- shows it to the app later, never through the Data API. That route isn't built.

## The OpenStreetMap boundary

- OSM data lives in a separate database with separate exports, linked by ID only.
- The main database refuses share-alike sources, in the API and in the database itself.
- The plan is to publish the OSM-derived layer as its own open dataset under the ODbL.
- "© OpenStreetMap contributors", with a licence link, goes wherever OSM data appears.
- Bulk data comes from Geofabrik extracts, not public Overpass servers. Geofabrik cut every connection from the build machine on 23 December 2026, so the first check used the OpenStreetMap layer in the Overture Maps release instead. It is the same data under the same licence, and the same rules apply. The course maps came from the planet file that OpenStreetMap's own AWS bucket serves for bulk use.
- Anything worked out from OpenStreetMap positions counts as OpenStreetMap-derived. That includes ground heights read at the greens it maps.
- OpenStreetMap is never used to pick, correct or remove rows in the venue directory.
- The scorecards from [yardage-hub](https://github.com/lukhed/yardage-hub-data) are under the ODbL too, because they're built on OpenStreetMap. They sit in the same separate database, under the same rules, as a source of their own that can be blocked without losing the maps. Credit: "Course data from yardage-hub (lukeheide.com/sports/yardage-hub), including OpenStreetMap data (© OpenStreetMap contributors), under the ODbL."
- yardage-hub says its yardages, ratings and slopes come from published scorecards and contributors. Its record of where each value came from is in its release file, which hasn't been checked yet.

## Overture Maps venues

- Overture publishes several layers. The hub takes only `places` into the main database. That layer holds no OpenStreetMap data.
- Rows built from Meta and Microsoft listings are under CDLA-Permissive-2.0. Rows that include Foursquare are under Apache-2.0. They are two sources in the registry, so each value shows the right one.
- Apache-2.0 asks for a copy of the licence and a note of changes with any copy we pass on. The attribution says the rows were changed by Wedge. The licence text still has to be added before a bulk export leaves Wedge.
- Emails and social links are never read. Mobile numbers are dropped, because they are often a person's.

## Places around a course

These are kept in the main database, by map square, each with its credit shown where it appears.

| Source | Licence | What we take |
|---|---|---|
| NASA POWER | CC BY 4.0 | Average weather by month |
| Copernicus 30 m height model | Free, including commercial use, with its credit line | Height above sea level, and how much the ground varies |
| ESA WorldCover 2021 | CC BY 4.0 | How much of the ground near a course is woodland, open, built on or water |
| Natural Earth | Public domain | Distance to the sea |
| Food Standards Agency | Open Government Licence v3.0 | Kitchen hygiene ratings |
| OS Open Greenspace | Open Government Licence v3.0. Show "Contains OS data © Crown copyright and database rights 2026" | Course outlines, sizes and entrances in Great Britain |
| IGN BD TOPO | Licence Ouverte 2.0. Name IGN and the date | Course outlines in France |
| Kadaster TOP10NL | CC BY 4.0 | Course outlines in the Netherlands |
| LIPAS, University of Jyväskylä | CC BY 4.0 | Course outlines in Finland |
| Kartverket N50 Kartdata | CC BY 4.0. Credit "Kartverket (Norwegian Mapping Authority)" | Course outlines in Norway |
| US Census Bureau TIGER/Line | Public domain. Credit asked for | Outlines of some courses in the United States |
| Natural Resources Canada CanVec | Open Government Licence, Canada | Older outlines of some courses in Canada |
| US CPSC and GOV.UK | Public domain, Open Government Licence v3.0 | Golf product recalls |
| Environment Agency and US National Weather Service | Open Government Licence v3.0, public domain | Flood and weather warnings, asked for live |
| Overture Maps places | CDLA-Permissive-2.0 and Apache-2.0 | Names, positions and websites of places nearby |
| Wikidata | CC0 1.0 | Airports |

How far each mapped hole climbs is worked out from OpenStreetMap lines, so it's in the OpenStreetMap database and not here.

## The AI agent

- It only reads sources marked `can_use_with_ai`.
- Text sent to a local Ollama model stays on that machine. A hosted model sends page text to its provider, so check their terms first.
- The hub keeps the values and a short quote for each, up to 300 characters. It does not keep the page.

## Questions for a lawyer

1. Does linking OSM records to ours by ID keep our database outside the ODbL's share-alike terms? Does matching against OSM change that?
2. Are pars, yardages, stroke index, slope and course ratings from club websites free to use as facts? How does UK and EU database right apply across thousands of clubs?
3. Are ratings and slope restricted by the bodies that issue them?
4. Is keeping a short quote as evidence acceptable, and for how long?
5. Do we read golfapi.io's terms correctly: stored, shown in our own products, never passed on? Can we correct our own data where it disagrees with theirs?
6. Do the Wedge app's terms let us store and republish scorecards and course data that users send in?
7. What must we do if a club asks us to remove its data?
8. The Rules of Handicapping (rule 1.2) say only authorised bodies may use the World Handicap System, its name or its formula. `POST /v1/scoring` works out course handicaps. Can Wedge show that to golfers without permission from the USGA, The R&A or a national union?
