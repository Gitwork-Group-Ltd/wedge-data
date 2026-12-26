/** OpenAPI 3.1 description of the read API. A test checks every path here is routed. */
const idParam = { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } };
const q = (name: string, description: string, schema: object = { type: "string" }) => ({ name, in: "query", required: false, description, schema });
const ok = (description: string, ref?: string) => ({
  "200": { description, headers: { ETag: { schema: { type: "string" } } }, content: { "application/json": { schema: ref ? { $ref: `#/components/schemas/${ref}` } : { type: "object" } } } },
  "304": { description: "Not modified" },
  "401": { description: "API key missing or invalid" },
});
const notFound = { "404": { description: "No published item with that id" } };

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "Golf Data Hub read API",
    version: "1.0.0",
    description: "Approved golf course, venue and equipment data. Every value carries its source, licence, observed date and approval date. Show the attribution block with the data.",
  },
  servers: [{ url: "/v1" }],
  security: [{ bearer: [] }, { apiKey: [] }],
  paths: {
    "/courses": { get: { summary: "List published courses", parameters: [q("q", "Name search"), q("country", "ISO 3166-1 alpha-2 code"), q("cursor", "From next_cursor"), q("limit", "1 to 200", { type: "integer", default: 50 })], responses: ok("A page of courses") } },
    "/courses/{id}": { get: { summary: "One course with provenance", parameters: [idParam], responses: { ...ok("Course", "Course"), ...notFound } } },
    "/courses/{id}/scorecard": { get: { summary: "Scorecard by tee set, with each tee's summary: par and length for the front, back and whole, how many par 3s, 4s and 5s, and its longest, shortest and hardest holes. Missing values are null.", parameters: [idParam], responses: { ...ok("Scorecard"), ...notFound } } },
    "/export/courses": { get: { summary: "Bulk export: full courses with tees and holes", parameters: [q("cursor", "From next_cursor"), q("limit", "1 to 50", { type: "integer", default: 25 })], responses: ok("A page of full courses") } },
    "/venues": { get: { summary: "List published venues, or find those near a point", parameters: [q("near", "latitude,longitude. Nearest first, with distance_m. Used on its own"), q("within_km", "With near: up to 200", { type: "number", default: 25 }), q("q", "Name search"), q("country", "ISO 3166-1 alpha-2 code"), q("kind", "course, short_course, range, indoor, mini_golf, shop_or_lessons, other or unsure. Sorted by AI. A short_course is a pitch and putt or par 3, and counts as a course too"), q("cursor", "From next_cursor"), q("limit", "1 to 200", { type: "integer", default: 50 })], responses: ok("A page of venues") } },
    "/export/venues": { get: { summary: "Bulk export: every value on each venue, and its id in each source", parameters: [q("country", "ISO 3166-1 alpha-2 code"), q("format", "json or csv. With csv, the next cursor is in the X-Next-Cursor header", { type: "string", enum: ["json", "csv"], default: "json" }), q("cursor", "From next_cursor"), q("limit", "1 to 200", { type: "integer", default: 200 })], responses: ok("A page of full venues") } },
    "/match": { post: { summary: "Turn your list of clubs into Wedge IDs. Nothing you send is kept.", requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["places"], properties: { places: { type: "array", minItems: 1, maxItems: 50, items: { type: "object", required: ["name"], properties: { ref: { type: "string", description: "Your own id, sent back with the answer" }, name: { type: "string" }, latitude: { type: "number" }, longitude: { type: "number" }, country: { type: "string", description: "Two-letter code. Needed when there's no latitude and longitude, for up to 10 places" } } } } } } } } }, responses: { "200": { description: "For each place: same (use venue_id), maybe (check the candidates) or none", content: { "application/json": { schema: { type: "object" } } } }, "400": { description: "Something in the list isn't right. The message says what." }, "401": { description: "API key missing or invalid" } } } },
    "/venues/{id}/conditions": { get: { summary: "Weather at a venue for the next two days: hourly temperature, wind, rain and warnings, official flood and weather alerts nearby in England and the US, how much further the ball carries, daylight, recent rain in England, and the best four hours to play", parameters: [idParam], responses: { "200": { description: "Hourly forecast in UTC, metres a second and degrees Celsius. Show the credit in attribution", content: { "application/json": { schema: { type: "object" } } } }, "401": { description: "API key missing or invalid" }, ...notFound, "503": { description: "Weather isn't switched on, or the forecast service didn't answer" } } } },
    "/venues/{id}/place": { get: { summary: "What it's usually like at a venue: temperature, rain, wind, frost and daylight for each month with a playing score out of 100, the best months to play, height above sea level, the setting (woodland, open ground, buildings, water, and km to the sea), UK kitchens' hygiene ratings, the course's outline and size (grounds, as GeoJSON) in Great Britain, France, the Netherlands and Finland, for most in Norway and for some in the United States and Canada, with entrances in Great Britain, and the year it was drawn where that's long ago, and what's nearby: places to stay, station, airports, driving ranges and golf shops. Averages cover about 50 km, so a course by the sea can feel warmer or cooler", parameters: [idParam], responses: { ...ok("Months, height and ratings, with the credits to show in attribution"), ...notFound } } },
    "/here": { get: { summary: "Which course somebody is standing on, from their position. venue_id is set when only one of our venues is on that land, and venues lists the nearest when nobody is on a course. on_course is only ever false in Great Britain, France, the Netherlands and Finland, where we hold every course's outline. Elsewhere it's true or null. The position isn't kept", parameters: [{ name: "at", in: "query", required: true, description: "latitude,longitude, such as 56.34,-2.80", schema: { type: "string" } }], responses: ok("The course, or the nearest ones") } },
    "/venues/{id}/about": { get: { summary: "A few plain sentences about a venue, ready to show: what it is, who designed it, tournaments held there, the ground, the best months and how to get there. Written by code from facts we hold, never by an AI, and shorter when we know less. Show the attribution with it", parameters: [idParam], responses: { ...ok("The text, and the same as a list of sentences"), ...notFound } } },
    "/when-to-play": { get: { summary: "Countries and regions with 15 or more golf courses, with a playing score out of 100, usual high, rain, wind and daylight for each month. Averages over many years, not a forecast", parameters: [q("month", "1 to 12. Puts the best places in that month first"), q("country", "Two-letter code")], responses: ok("Each area with its twelve months and its best ones") } },
    "/recalls": { get: { summary: "Golf carts, trolleys and gadgets recalled in the UK and the United States, newest first, with the fault and what to do", parameters: [q("q", "Any part of the title, product or date, such as Yamaha 2025")], responses: ok("Recalls") } },
    "/ask": { post: { summary: "Ask a question in plain words. An AI model looks things up here and answers from what it finds.", requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["question"], properties: { question: { type: "string", maxLength: 500 }, before: { type: "array", maxItems: 3, description: "Earlier questions in this conversation, oldest first", items: { type: "object", properties: { question: { type: "string" }, answer: { type: "string" } } } } } } } } }, responses: { "200": { description: "The answer, the records it came from, and any figures in it that weren't in the data" }, "400": { description: "The question is missing or too long" }, "401": { description: "API key missing or invalid" }, "503": { description: "No AI model is connected, or today's allowance is used up" } } } },
    "/plays-like": { post: { summary: "What a shot plays like after slope, wind, temperature and altitude. Nothing is stored.", requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["yards"], properties: { yards: { type: "number" }, rise_m: { type: "number", description: "Target height minus ball height, in metres" }, wind_ms: { type: "number" }, wind_from_deg: { type: "number", description: "Where the wind blows from" }, shot_deg: { type: "number", description: "Where the shot is going" }, temp_c: { type: "number" }, altitude_m: { type: "number" } } } } } }, responses: { "200": { description: "Yards for slope, wind and air, and the total" }, "400": { description: "A value is missing or out of range" }, "401": { description: "API key missing or invalid" } } } },
    "/ids/{system}/{value}": { get: { summary: "Another system's id, such as overture, turned into a Wedge ID", parameters: [{ name: "system", in: "path", required: true, schema: { type: "string" } }, { name: "value", in: "path", required: true, schema: { type: "string" } }], responses: { ...ok("The Wedge ID and name"), ...notFound } } },
    "/venues/{id}": { get: { summary: "One venue and its published courses, with free photos and aerial views in images (show each one's credit and licence), and how complete it is as a percentage with what's missing", parameters: [idParam], responses: { ...ok("Venue"), ...notFound } } },
    "/venues/{id}/tournaments": { get: { summary: "Tournaments played at one venue and who won them, newest first", parameters: [idParam], responses: { ...ok("Tournaments"), ...notFound } } },
    "/tournaments": { get: { summary: "Golf tournaments since 1860: when, where and who won. venue_id is set when we hold the venue. From Wikidata (CC0), which people edit, so a few winners and dates are missing", parameters: [q("q", "Any part of the name, place, winner or year"), q("series", "One tournament, such as Ryder Cup"), q("year", "Four digits"), q("country", "Two-letter code"), q("cursor", "From next_cursor"), q("limit", "1 to 200", { type: "integer", default: 50 })], responses: ok("A page of tournaments") } },
    "/equipment": { get: { summary: "List published equipment", parameters: [q("q", "Brand or model search"), q("brand", "Exact brand name"), q("category", "driver, fairway_wood, hybrid, irons, wedge, putter, set or other"), q("cursor", "From next_cursor"), q("limit", "1 to 200", { type: "integer", default: 50 })], responses: ok("A page of equipment") } },
    "/equipment/{id}": { get: { summary: "One model with its lofts, lengths and other variants, with provenance", parameters: [idParam], responses: { ...ok("Equipment"), ...notFound } } },
    "/guide": { get: { summary: "Rules, playing formats and golf words in plain English. Written by Wedge, with the rule number to check against the official Rules", parameters: [q("q", "What to look for, such as lost ball"), q("kind", "One kind only", { type: "string", enum: ["rule", "format", "word"] })], responses: ok("Entries, closest first") } },
    "/guide/{id}": { get: { summary: "One rule, format or word", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { ...ok("An entry"), ...notFound } } },
    "/scoring": { post: { summary: "Handicap strokes, net score and Stableford for a round. Nothing is stored. The World Handicap System limits who may work out handicaps, so get permission before showing this to golfers.", requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["handicap_index", "course_rating", "slope_rating", "holes"], properties: { handicap_index: { type: "number" }, course_rating: { type: "number" }, slope_rating: { type: "number" }, allowance: { type: "number", default: 1, description: "0.95 for individual stroke play" }, holes: { type: "array", description: "9 or 18 holes", items: { type: "object", required: ["number", "par", "stroke_index"], properties: { number: { type: "integer" }, par: { type: "integer" }, stroke_index: { type: "integer" }, gross: { type: ["integer", "null"] } } } } } } } } }, responses: { "200": { description: "Strokes, net and points per hole, with totals" }, "400": { description: "A value is missing or impossible" }, "401": { description: "API key missing or invalid" } } } },
    "/merged": { get: { summary: "Venues that turned out to be a second listing of a club we already have, with the Wedge ID to use instead. Asking for an old id redirects there too", responses: ok("Old ids and the ones to use, latest first") } },
    "/changes": { get: { summary: "Publications and rollbacks since a time", parameters: [{ ...q("since", "ISO 8601 time"), required: true }, q("cursor", "From next_cursor")], responses: ok("Changes") } },
    "/osm/courses/{id}/geometry": { get: { summary: "OSM-derived geometry (disabled)", parameters: [idParam], responses: { "403": { description: "Disabled until licensing is confirmed" } } } },
  },
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer" }, apiKey: { type: "apiKey", in: "header", name: "x-api-key" } },
    schemas: {
      PublishedValue: {
        type: "object",
        required: ["value", "claim_id", "source_id", "source_name", "licence", "observed_at", "approved_at"],
        properties: {
          value: { type: ["string", "number"] }, unit: { type: ["string", "null"], enum: ["yards", "metres", null] }, claim_id: { type: "string" }, source_id: { type: "string" },
          source_name: { type: "string" }, licence: { type: "string" }, observed_at: { type: "string" }, approved_at: { type: "string" },
        },
      },
      Attribution: { type: "object", properties: { source_id: { type: "string" }, name: { type: "string" }, licence: { type: "string" }, attribution: { type: "string" }, terms_url: { type: "string" } } },
      Course: {
        type: "object",
        properties: {
          id: { type: "string" }, venue_id: { type: "string" }, version: { type: "integer" }, published_at: { type: "string" },
          values: { type: "object" }, provenance: { type: "object", additionalProperties: { $ref: "#/components/schemas/PublishedValue" } },
          tee_sets: { type: "array", items: { type: "object" } }, attribution: { type: "array", items: { $ref: "#/components/schemas/Attribution" } },
        },
      },
    },
  },
} as const;

const sendTo = (summary: string, list: string, max: number, item: object, extra: object, reply: object) => ({
  post: {
    summary,
    requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: [list], properties: { ...extra, [list]: { type: "array", minItems: 1, maxItems: max, items: item } } } } } },
    responses: {
      "200": { description: "Taken in", content: { "application/json": { schema: { type: "object", properties: reply } } } },
      "400": { description: "Something in it isn't right. The message says what." }, "401": { description: "API key missing or invalid" }, "403": { description: "This key can't send that" },
    },
  },
});
const int = { type: "integer" };

/** What other platforms can send here, and the messages they can be sent. Open to anyone, because it holds no data. */
export const intakeSpec = {
  openapi: "3.1.0",
  info: {
    title: "Golf Data Hub: sending data in",
    version: "1.0.0",
    description: "For platforms that send things to the hub. Create the key under Connect. It can send and never read. To read golf data, use /v1/openapi.json with a key for reading.",
  },
  servers: [{ url: "/intake" }],
  security: [{ bearer: [] }],
  paths: {
    "/notes": sendTo("Add or update notes. Sending one again updates it, and an unchanged one is left alone.", "notes", 50, {
      type: "object", required: ["id", "title", "body"],
      properties: { id: { type: "string", description: "source:kind:your-id, starting with the source this key was made for, such as foundry:wiki:123" }, title: { type: "string", maxLength: 300 }, body: { type: "string", maxLength: 200000 }, url: { type: ["string", "null"], pattern: "^https://" }, date: { type: ["string", "null"], description: "ISO date" } },
    }, { name: { type: "string", maxLength: 60, description: "What to call the source" }, about: { type: "string", maxLength: 200 } }, { received: int, saved: { type: "string", enum: ["changed", "unchanged"] }, removed_secrets: { ...int, description: "Passwords and keys taken out" } }),
    "/course-requests": sendTo("Courses people have asked for. Only the name, country and total are kept.", "requests", 200, {
      type: "object", required: ["name"], properties: { name: { type: "string", maxLength: 100 }, country: { type: ["string", "null"], description: "Two-letter code or English name" }, count: { type: "integer", minimum: 1, default: 1, description: "Times asked so far, as a running total" } },
    }, {}, { received: int, kept: int, left_out: { ...int, description: "Not a course name, so not kept" } }),
    "/scorecards": { post: {
      summary: "Send one scorecard: the club, the course and the numbers printed on the card. It waits for someone to check it. Leave out scores, names and round ids. The key comes from Integrations, not Connect.",
      requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["unit", "tees"], properties: {
        venue_id: { type: "string", description: "The Wedge ID, if you have it. /v1/match turns your clubs into Wedge IDs" },
        club: { type: "object", description: "Instead of venue_id", required: ["name", "latitude", "longitude"], properties: { name: { type: "string" }, latitude: { type: "number" }, longitude: { type: "number" } } },
        course: { type: "string", description: "The course's name. Needed when the club has more than one" }, course_id: { type: "string" }, holes: { ...int, description: "How many holes the course has. Only needed when it isn't 18" },
        unit: { type: "string", enum: ["yards", "metres"] }, played_on: { type: "string", description: "Date the card was used, such as 2026-12-23" },
        contributor: { type: "string", description: "Anything that stays the same for one golfer. Only used to count how many people sent this card, and never stored as sent" },
        tees: { type: "array", minItems: 1, maxItems: 6, items: { type: "object", required: ["name", "holes"], properties: {
          name: { type: "string" }, colour: { type: "string" }, gender: { type: "string", enum: ["men", "women", "mixed", "unknown"] }, course_rating: { type: "number" }, slope_rating: { type: "integer" },
          holes: { type: "array", minItems: 9, maxItems: 36, items: { type: "object", required: ["hole"], properties: { hole: int, par: int, stroke_index: int, length: { type: "number" } } } },
        } } },
      } } } } },
      responses: { "201": { description: "New to us, and waiting to be checked" }, "200": { description: "We already had this card, so it was counted" }, "400": { description: "Something in it isn't right. The message says what." }, "401": { description: "API key missing or invalid" }, "403": { description: "This key can't send that, or its source isn't approved" }, "422": { description: "Couldn't tell which club or course. Likely clubs are listed" } },
    } },
  },
  webhooks: {
    published: { post: { summary: "Sent when something is published. Add your address under Connect. Signed as standardwebhooks.com describes.", requestBody: { content: { "application/json": { schema: { type: "object", properties: {
      type: { type: "string", enum: ["published", "test"] }, timestamp: { type: "string" },
      data: { type: "array", items: { type: "object", properties: { id: { type: "string" }, change: { type: "string", enum: ["published", "rolled_back"] }, type: { type: "string", enum: ["venue", "course", "equipment"] }, wedge_id: { type: "string" }, name: { type: ["string", "null"] }, version: int, published_at: { type: "string" }, url: { type: "string", description: "Read it here with a key for reading" } } } },
    } } } } }, responses: { "200": { description: "Any 2xx answer means received. Anything else is tried again." } } } },
  },
  components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
} as const;
