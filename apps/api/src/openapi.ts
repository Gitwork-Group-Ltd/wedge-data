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
    "/courses/{id}/scorecard": { get: { summary: "Scorecard by tee set. Missing values are null.", parameters: [idParam], responses: { ...ok("Scorecard"), ...notFound } } },
    "/export/courses": { get: { summary: "Bulk export: full courses with tees and holes", parameters: [q("cursor", "From next_cursor"), q("limit", "1 to 50", { type: "integer", default: 25 })], responses: ok("A page of full courses") } },
    "/venues": { get: { summary: "List published venues", parameters: [q("q", "Name search"), q("country", "ISO 3166-1 alpha-2 code"), q("cursor", "From next_cursor"), q("limit", "1 to 200", { type: "integer", default: 50 })], responses: ok("A page of venues") } },
    "/venues/{id}": { get: { summary: "One venue and its published courses", parameters: [idParam], responses: { ...ok("Venue"), ...notFound } } },
    "/equipment": { get: { summary: "List published equipment", parameters: [q("q", "Brand or model search"), q("brand", "Exact brand name"), q("category", "driver, fairway_wood, hybrid, irons, wedge, putter, set or other"), q("cursor", "From next_cursor"), q("limit", "1 to 200", { type: "integer", default: 50 })], responses: ok("A page of equipment") } },
    "/equipment/{id}": { get: { summary: "One model with its lofts, lengths and other variants, with provenance", parameters: [idParam], responses: { ...ok("Equipment"), ...notFound } } },
    "/scoring": { post: { summary: "Handicap strokes, net score and Stableford for a round. Nothing is stored.", requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["handicap_index", "course_rating", "slope_rating", "holes"], properties: { handicap_index: { type: "number" }, course_rating: { type: "number" }, slope_rating: { type: "number" }, allowance: { type: "number", default: 1, description: "0.95 for individual stroke play" }, holes: { type: "array", description: "9 or 18 holes", items: { type: "object", required: ["number", "par", "stroke_index"], properties: { number: { type: "integer" }, par: { type: "integer" }, stroke_index: { type: "integer" }, gross: { type: ["integer", "null"] } } } } } } } } }, responses: { "200": { description: "Strokes, net and points per hole, with totals" }, "400": { description: "A value is missing or impossible" }, "401": { description: "API key missing or invalid" } } } },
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
