# Data licensing

First draft, 23 December 2026. This records how the hub is built and what still needs a lawyer. **It is not legal advice, and nothing here has been legally cleared.**

## The rule

Nothing is imported unless its source is in the registry, a person has approved its terms, and `can_store` is true. The server enforces this on every write, and checks publishing rights again at publish and at rollback.

| Source type | Stored | Published | Notes |
|---|---|---|---|
| Open data | If its licence allows | If its licence allows | Attribution is served with the data |
| Club websites | Individual facts, with link and date | If the registry entry allows | No descriptions, photos, logos or maps |
| OpenStreetMap | In its own database only | Off until confirmed | See below |
| GolfAPI and other providers | No | No | Compare only |
| Golfbert, iGolf, Golf Intelligence, GolfKit, GolfCourseAPI | No, including their IDs | No | Not connected at all |
| Existing Wedge data | Marked origin "unknown" | No, until its source is confirmed | |
| Scorecards sent by app users | Not yet | Not yet | Depends on the app's terms |

## The OpenStreetMap boundary

- OSM data lives in a separate database with separate exports, linked by ID only.
- The main database refuses share-alike sources, in the API and in the database itself.
- The plan is to publish the OSM-derived layer as its own open dataset under the ODbL.
- "© OpenStreetMap contributors", with a licence link, goes wherever OSM data appears.
- Bulk data comes from Geofabrik extracts, not public Overpass servers. Geofabrik cut every connection from the build machine on 23 December 2026, so the first check used the OpenStreetMap layer in the Overture Maps release instead. It is the same data under the same licence, and the same rules apply.
- Anything worked out from OpenStreetMap positions counts as OpenStreetMap-derived. That includes ground heights read at the greens it maps.
- OpenStreetMap is never used to pick, correct or remove rows in the venue directory.

## Overture Maps venues

- Overture publishes several layers. The hub takes only `places` into the main database. That layer holds no OpenStreetMap data.
- Rows built from Meta and Microsoft listings are under CDLA-Permissive-2.0. Rows that include Foursquare are under Apache-2.0. They are two sources in the registry, so each value shows the right one.
- Apache-2.0 asks for a copy of the licence and a note of changes with any copy we pass on. The attribution says the rows were changed by Wedge. The licence text still has to be added before a bulk export leaves Wedge.
- Emails and social links are never read. Mobile numbers are dropped, because they are often a person's.

## The AI agent

- It only reads sources marked `can_use_with_ai`.
- Text sent to a local Ollama model stays on that machine. A hosted model sends page text to its provider, so check their terms first.
- The hub keeps the values and a short quote for each, up to 300 characters. It does not keep the page.

## Questions for a lawyer

1. Does linking OSM records to ours by ID keep our database outside the ODbL's share-alike terms? Does matching against OSM change that?
2. Are pars, yardages, stroke index, slope and course ratings from club websites free to use as facts? How does UK and EU database right apply across thousands of clubs?
3. Are ratings and slope restricted by the bodies that issue them?
4. Is keeping a short quote as evidence acceptable, and for how long?
5. Does comparing against GolfAPI, without storing its data, fit its terms? Can we act on a mismatch it reveals?
6. Do the Wedge app's terms let us store and republish scorecards and course data that users send in?
7. What must we do if a club asks us to remove its data?
