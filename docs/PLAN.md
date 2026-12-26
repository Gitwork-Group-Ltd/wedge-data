# Wedge Data Hub: plan (v2)

Status: **draft for approval (Gate 0)**. v2 written 23 December 2026 after Dan's answers. Nothing built, committed or deployed.

Public by Dan's decision. See section 2.

---

## 1. What changed in v2

| Dan said | What the plan now does |
|---|---|
| Build in the public repo, all in public for now | Code and docs are committed publicly. Secrets and real data never are. Section 2. |
| Foundry and Slack hold the APIs and info | Done. Findings in section 3. |
| GolfAPI: don't store their course data, compare against it | Coverage comparison reads Wedge's catalogue transiently and stores only Wedge IDs, match results and flags. Never provider values. Section 6. |
| Sunset golf data in Foundry; the hub takes over, with its own APIs and connections | New Phase 2b with a full inventory of what Foundry does today and a parallel-run cutover. Section 7. |
| Scorecards are in the app, not collated yet | Designed in from day one as a first-class source. Section 8. |
| Fix OSM and Oracle so there are no issues | OSM: the OSM layer becomes its own open ODbL dataset, so share-alike is met by design. Oracle: dropped. The agent runs as a scheduled Cloudflare Container, so nothing can be reclaimed. Section 9. |

---

## 2. Working in a public repo

**Decision (Dan, 23 December 2026): everything goes in the public repo for now, docs included.**

- Committed: code, migrations, docs (including this plan, the brief and NEEDED_FROM_DAN), fictional fixtures, `.env.example`, and `wrangler.toml` with placeholder IDs.
- Never committed, for data-rights or security reasons rather than secrecy: secrets and tokens, real course/request/equipment data and exports (`data/`, `exports/` are gitignored), and raw provider responses.
- CI runs a secret scanner on every push.

## 3. What Foundry and Slack told me

| Finding | Where | Effect on the plan |
|---|---|---|
| Wedge's production course data comes from **GolfAPI** (a sync script was updated in December). **Golfbert** was added in August and runs in parallel. **iGolf** allows no retention. | Slack #big-wedge-external | Wedge's catalogue is provider-derived. Compare against it, never republish it. Golfbert added to the banned list. |
| Golfbert's rule is no storage. The OSM idea is "a second set of hole maps we're allowed to store and use offline". | Foundry task "Missing Course Mode" | The OSM layer must be shippable to the app on its own. Section 9. |
| The "course matching hub" in that same task is this project: one Wedge course ID, provider IDs stored against it, scorecard check within 25 yards. | Same task | Confirms scope. Provider IDs are stored only where terms allow. |
| AI scorecard scanning is planned (1 to 3p a scan), and "our terms need to give us a licence to what users upload". | Same task | Scorecards are a source type from day one. App terms are a dependency. |
| A community course database is being designed (Sibghat and Sama) to sunset external APIs within 12 months. | Standup 21 December | The hub's schema must be easy to merge into theirs. I need their draft. |
| Missing course mode, where users log hole data for unsupported courses, is proposed for release 2.0.7. | Luke x Dan, 10 December | Another user-contributed source, the same pipe as scorecards. |
| In August the team agreed provider maps and hazards must be removed, but course names and user scorecard inputs belong to Wedge. | Wedge x Gitwork, 6 August | Matches the boundary in section 6. |
| Wedge API: `/api/v1/external/*` is listed as open in Foundry's API docs page (July) but **now needs a Bearer token** (live schema plus a 403 today). | Foundry API_DOCS, live schema | Foundry's API docs page is stale. The hub needs its own read-only service account (Foundry logs in with `POST /api/v1/auth/login/`). |
| `/api/v1/course-requests/` (filters: action_taken, country, search) is the source Foundry pulls from. | Foundry `wiki-bigwedge-sync.ts` | The hub pulls requests directly and stops depending on Foundry. |
| Golf Data console now: 5,613 requests (158 added, 5,455 pending, 146 countries), 191 equipment items (22 brands, 7 categories). Course backend is **offline**. | Foundry `get_golf_data` | Confirms the brief's numbers. The equipment source is Foundry's catalogue. |
| "Log GPS during rounds and cluster pings to build our own course map" was floated on 21 December. | Slack #bigwedge-internal | Out of scope (player GPS tracking). Noted so it isn't lost. If it happens, it enters the hub as another source. |

---

## 4. Existing repos: reuse, don't extend

Unchanged from v1:
- **Port**: matcher name logic and its tests, the validators, the OSM green front/centre/back geometry, and the GET-only allowlisted HTTP client from `wedge-course-api`.
- **Drop**: everything golfapi.io, the commercial enrichers, and the overwrite-by-priority merge.
- **Retire**: `wedge-course-backend`. It is offline anyway.

---

## 5. Architecture

```
                 Cloudflare Access (SSO)
                         │ JWT
 apps/admin (React, Vite, MapLibre) ──► apps/api (Hono Worker)
                                         ├─ /admin/*  Access JWT + D1 role
                                         ├─ /mcp      agent token (5 research tools)
                                         ├─ /mcp-staff staff token (read + intake tools, replaces Foundry's)
                                         ├─ /v1/*     API keys, published data only
                                         ├─ /intake/* scoped tokens for request and scorecard intake
                                         └─ cron + queue consumer (small jobs)
                                         ├─ D1 wedge_core   proprietary and permitted data
                                         ├─ D1 wedge_osm    ODbL only, separate binding
                                         └─ R2              geometry, open OSM exports, encrypted backups

 pipelines/  Python CLI: imports, OSM (Geofabrik + osmium), matching, coverage, vault export
 agent/      Hermes in a Cloudflare Container, started by cron, exits when done
```

Platform facts I checked on 23 December are in v1 and still hold. The ones that matter most:
- D1 has no `BEGIN`, so I use `batch()`. It allows 100 bound parameters, and export fails with FTS5, so no FTS5.
- Queues is on the free plan with 10,000 ops a day.
- Free plan has 5 crons, so I use one dispatcher.
- Access is free up to 50 users.
- Workers AI isn't needed.

**Changed on 24 December 2026: the platform stays on free plans.** The AI runs on Cloudflare's free daily allowance instead of a container, and data loads are spread over days. What follows is the original plan.

**Cost route.** Phases 1 and 2 run on free tiers. From Phase 3, **Workers Paid at $5 a month**. It is needed for Containers, and it also removes the 10 ms CPU limit and the D1 daily caps. Model spend is separate and capped. Section 11 has the details.

---

## 6. Comparing against provider data without storing it

Goal: know, for every requested or OSM-mapped course, whether Wedge already has it and how complete it is, without keeping GolfAPI or Golfbert values.

| Stored in the hub | Not stored |
|---|---|
| Wedge course and venue IDs (Wedge's own keys) | Provider course IDs, until terms are confirmed |
| Normalised name, country and a rounded centre point, held as **reference only**: flagged `origin=unknown`, `can_redistribute=0`, refreshed on each run and deleted after `max_cache_days` | Scorecards, tees, yardages, ratings and GPS points from Wedge's catalogue |
| Derived flags: `in_wedge`, `wedge_has_gps`, `wedge_hole_count`, `wedge_tee_count` | Raw API responses (processed in memory, then discarded) |
| Match results: score, reasons, reviewer decision | |

The publish path refuses any claim from a source with `can_redistribute = 0`, so reference data can never reach `/v1`.

If you later want the reference columns gone entirely, matching can run fully in memory each time, at the cost of slower runs. That's logged as a decision, and I'm starting with the version above.

---

## 7. Taking over golf data from Foundry

### What Foundry does today, and what replaces it

| Foundry feature | How it works now | Hub replacement |
|---|---|---|
| Course request pull | Logs in to the Wedge API with a service account and pages `/api/v1/course-requests/` | Hub pulls directly with **its own read-only account**, strips personal data, de-duplicates into demand counts |
| Request status sync | Marks a request ADDED when Wedge sets `action_taken` | Same, plus links the request to the matched or published course |
| Requests from Care emails | An AI classifier turns "New Feedback" emails into requests | Stays in Foundry for now. It is support tooling. Foundry forwards the extracted course name and country to the hub's `/intake/requests` endpoint. |
| Public intake API (wiki items) | Token per client wiki | Hub `/intake/requests` with its own scoped token |
| Equipment catalogue (191 items) | `GolfClub` table, seeded in code, served at `/api/golf/clubs` with OpenAPI | Imported as origin "unknown", then sourced item by item. Served at `/v1/equipment`. A compatibility route that matches `/api/golf/clubs` keeps existing consumers working until they move. |
| Golf Data console | Read-only summary in the Wedge wiki | Hub admin Overview. Foundry's console shows a link, then is removed. |
| MCP tools: `get_golf_data`, `list/create/update/delete_course_request` | Foundry MCP | Hub `/mcp-staff` with equivalent read and intake tools (no delete) |
| Course backend viewer and keep-warm cron | Calls the offline course backend | Removed |
| New-course feed alert | Notifies on new requests | Hub job plus a Slack webhook (channel of your choice) |

### Cutover, in four steps
1. **Parallel**: the hub pulls requests and serves equipment. Foundry is unchanged. Compare counts daily for a week.
2. **Point**: Foundry's console and MCP tools read from the hub's API.
3. **Switch**: Wedge or partner consumers move from `/api/golf/clubs` to `/v1/equipment`. The compatibility route stays for a notice period.
4. **Remove**: delete Foundry's golf data code. That's a change to Foundry, so it gets its own pull request and your approval.

Foundry is a Gitwork system, not a Wedge system, but changing it is still outward-facing, so I'll ask before each step.

---

## 8. Scorecards from the app

Built in from Phase 1 as a source type, ready for when the data arrives.

- **Source**: `wedge_app_scorecards` (user-contributed, Wedge-owned) in the registry. `can_store` depends on the app terms granting Wedge a licence to user uploads. Until you confirm that, the registry entry is `review_status = pending` and imports fail closed.
- **Model**: each submitted scorecard is a `source_record`. It yields claims per field: hole par, stroke index, yardage per tee set, and tee names.
- **No averaging**: 12 scorecards agreeing on par 4 show as one value with 12 supporting records. A disagreement shows as a conflict with counts on each side. The reviewer approves.
- **Privacy**: no user ID, name or round ID stored. A salted hash of the user ID only counts *distinct* contributors, so one golfer can't stuff the count. The salt is a secret.
- **Intake**: `/intake/scorecards` (scoped token) for the Wedge backend to push, or a file importer for exports. Same validation, dry-run and idempotency as other imports.
- **Missing course mode and AI scorecard scans** use the same pipe with a different `source` value.

This is probably the strongest data source the project will have. It is legally clean once the terms are right, it covers exactly the courses golfers play, and it stays current.

---

## 9. OSM and Oracle fixes

### OSM: make the OSM layer its own open dataset

The worry was share-alike reaching proprietary data. The fix is to make sure there is never a mixed database to share.

1. Everything derived from OSM (features, hole geometry, front/centre/back points, coverage grades) lives in `wedge_osm` and R2 only. It is built only from OSM plus our own processing.
2. **We publish that layer openly under ODbL**: a versioned download (GeoPackage plus GeoJSON) with attribution and a licence file. Share-alike is then satisfied by design, because the derivative database is already shared on ODbL terms.
3. Links to Wedge course IDs are a separate crosswalk table. A link table holds IDs only, with no OSM content, so it stays proprietary.
4. The app can ship the OSM layer for offline maps as a separate file with "© OpenStreetMap contributors" shown on the map. Shown beside Golfbert or GolfAPI content it is a *collective* use, not a merge.
5. Never write OSM values into `wedge_core` and never blend OSM points into a provider's point set. Enforced in three places (binding, insert guard, trigger) and tested.
6. `/v1/osm/...` stays disabled until you say go. `DATA_LICENSING.md` (generic, public) sets out the boundary and lists the questions for a lawyer. I'm not claiming legal clearance, but this layout is the standard way to stay inside ODbL.

**Trade-off**: our OSM processing (green points, hole assignment) becomes public. That's fine. It's the cost of using OSM, and it also helps the OSM community.

### Oracle: dropped

| Problem | Fix |
|---|---|
| An agent doing 10 courses a day is "idle" under Oracle's 20% rule and gets reclaimed | **Run Hermes as a Cloudflare Container started by a cron** once a day. It does its batch, writes results through `/mcp` and exits. With nothing running between batches there is nothing to reclaim, patch or firewall. |
| Server ops (firewall, restarts, log rotation, backups) | The container image is the rebuild script. Logs go to Workers Logs. Agent memory and skills live in R2 (encrypted) and the image. |
| Cost | Inside Workers Paid's included container allowance at pilot volume: 25 GiB-hours of memory and 375 vCPU-minutes a month. Pilot need is about 1 hour a day at 1 GiB. Small overage, if any. |

**Phase 3 spike**: confirm Hermes runs a single non-interactive batch and exits cleanly. **Fallback**: a small paid VPS (about €4 a month), not Oracle. Ollama stays local only for your Mac testing.

---

## 10. Data model

Unchanged from v1, with these additions:
- **`sources.kind`** values: open_data, venue_site, user_contributed, provider_reference, osm.
- **`source_records.contributor_hash`** for scorecards. It is a salted hash with no reverse lookup.
- **`reference_courses`**: the minimal Wedge catalogue reference from section 6, with `expires_at`.
- **`intake_tokens`**: scoped and hashed, for the request and scorecard endpoints.
- **Equipment tables** shaped like Foundry's `GolfClub` (manufacturer, category, model, family, year, specs, variants) so the import is direct.

The core idea stays: claims come from source records, people approve them, and immutable publications go to `/v1`.

---

## 11. Phases and gates

| Phase | Scope | Gate | Cost |
|---|---|---|---|
| 1. Slice | Monorepo, CI (tests, secret scan, denylist scan), schema, Access, roles, tokens, source registry, claims, proposals, review, publish, rollback, `/v1` read API, basic admin | Fictional course end to end. Unauthorised approval fails. Rollback works. Secret scan clean. | Free |
| 2a. Coverage | Wedge catalogue comparison (section 6), request import (direct API pull, PII stripped), equipment import, OSM pipeline (Geofabrik UK extract and osmium), matching with reasons, coverage dashboard, open OSM export | Real UK report with grades, demand and denominators. Match precision on 50+ hand-labelled courses. Cranham shows "exists, needs mapping". | Free |
| 2b. Foundry takeover | Intake endpoints, `/mcp-staff`, equipment compatibility route, Slack alert, parallel run | One week of matching counts between Foundry and the hub. Your go-ahead for steps 2 to 4 of the cutover. | Free |
| 3. Agent | `/mcp` (5 tools, built early in Phase 1), Hermes container on cron, skills, caps, 20-course evaluation, Obsidian export to `vault/generated` | 10 real courses, every claim sourced, zero agent publications, spend caps tested | Workers Paid $5/month plus model spend (cap proposed at £20 for the evaluation) |
| 4. Pilot | 100 most-requested pending courses, scorecard intake live if data is ready, monitoring, backup restore drill | All 100 published, rejected, or marked not found/blocked. Acceptance rate, review time, errors, cost per course. | As Phase 3 |
| 5. Handover | Runbook, integration proposal for the Wedge backend (and the community DB), paid-hosting plan with current prices, Foundry golf code removal pull request | Your sign-off | none |

---

## 12. Three biggest risks (updated)

1. **Licence for user scorecards.** The best data source depends on the app's terms granting Wedge a licence to what users submit. If that wording isn't there, scorecard data can't be stored or published, whatever the code does.
   *Mitigation*: the registry entry fails closed until you confirm. Ask Wedge to check the terms now, because a terms change takes time to reach users.
2. **Low yield from the open web for the agent.** Unchanged from v1. Scorecards often live in images or PDFs, and ratings and slope aren't open data. If the community and scorecard data arrive, the agent becomes a gap-filler rather than the main engine, which is fine. The 20-course evaluation tells us before we spend on scale.
3. **Two course databases drifting apart.** The Wedge team's community database is being designed in parallel. If the schemas diverge, the integration in Phase 5 becomes a migration project.
   *Mitigation*: get their draft now. Use their field names wherever they exist. Offer the claims and provenance tables as the shared core.

Retired from v1: Oracle reclamation (dropped) and OSM share-alike reach (closed by publishing the OSM layer). The provider-data risk is now handled by the compare-not-store design in section 6.

---

## 13. Where I still disagree

1. **Foundry's Care email classifier should stay in Foundry.** It's support tooling. Moving it adds work without improving data quality. It should forward results to the hub instead.
2. **The 25-yard mapped length check should be a warning, not an error.** Unchanged from v1.
3. **Pilot "cleared" should include "not found" and "blocked".** Unchanged from v1.
