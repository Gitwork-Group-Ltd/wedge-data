# Needed from Dan (v2)

23 December 2026. Public, by Dan's decision.

## Now

| # | Item | Why | Until then |
|---|---|---|---|
| 23 | **Approve sources**, with "Approve several" on the Sources page. MET Norway asks that someone in authority reads its terms first | Photos, aerial views, weather, and more free course lists | None of them come in |
| 24 | Nothing needed. **Autopilot is on by default**. Turn it off on the AI layer page if you ever want to press each button yourself | It publishes the waiting venue lists and what passes every check | Someone presses Publish on each list |
| 25 | **Turn on the "Club websites" connection** | Opening times, scorecards and holes come from there | Most venues stay red |
| 26 | **Permission to work out handicaps** under the World Handicap System | Its rules limit who may | Don't show `/v1/scoring` in the app |
| 27 | **Free sign-ups:** Awin, Companies House and Korea's data.go.kr | Equipment, club details and Korean courses | Not included |
| 4 | **Emails of anyone else who should review or approve** | Emails go into Access and D1, never Git. The first admin is known. | One admin |
| 18 | **Send the permission emails** to Tour Edge, Lynx and Bridgestone | Their terms don't ban reuse but don't grant it | Their clubs are stored, not served |
| 20 | **A WeatherKit key** from Wedge's Apple developer account | A second forecast | The free forecasts, once approved |
| 15 | **Real sources to start with**: a few club pages or feeds, each with its terms checked in the registry | The agent needs something permitted to read | Fictional pages only |
| 16 | **API keys for any provider you connect**, set as Worker secrets named `INTEGRATION_...` | The hub never stores keys | Those connections can't be tested |
| 21 | **Two Actions secrets in Foundry's GitHub repository**, listed under Connect. Its next deploy picks them up. A third, for sending, is only needed while Wedge's older notes are still copied over | The hub feeds Foundry's Golf Data console | Its console says "backend offline" |
| 22 | **A new golfapi.io key**, set as a Worker secret | The current one was shared in a screenshot | The current key still works |

## Phase 2

| # | Item | Why | Until then |
|---|---|---|---|
| 5 | **A read-only Wedge API service account for the hub**, separate from Foundry's, from the Wedge backend team | `/external/*` now needs a Bearer token. Course requests need auth too. I won't reuse Foundry's credentials. | Fictional fixtures |
| 6 | **Hand-labelling time (1 to 2 hours)** on 50+ match candidates I prepare | Gate 2 precision | None for the gate |
| 7 | **The community course database draft** from Sibghat and Sama | Keeps the schemas mergeable | I design to the brief and adapt later |
| 8 | **Who consumes Foundry's `/api/golf/clubs` today?** | Plans the compatibility route and the switch-over | Compatibility route kept indefinitely |
| 9 | **Slack channel for hub alerts** | New-request and job alerts | Alerts only in the admin |

## Phase 3

| # | Item | Why | Until then |
|---|---|---|---|
| 10 | **Approval for Workers Paid ($5/month)** | Containers for the agent. Also lifts the CPU and D1 caps, which loading venues worldwide needs. | Agent runs locally only. UK and Ireland venues only |
| 11 | **Model provider and monthly cap** | Hosted model for Hermes. I suggest a £20 cap for the evaluation. | Ollama on your Mac for testing |
| 12 | **20 hand-checked courses** (can overlap item 6) | Agent accuracy baseline | None for the gate |

## Phase 4

| # | Item | Why |
|---|---|---|
| 13 | **App terms: do they grant Wedge a licence to user-submitted scorecards and course data?** | The scorecard source stays closed until yes. Ask Wedge's legal contact soon. |
| 14 | **Scorecard data access**: export or a push from the Wedge backend to `/intake/scorecards` | Wedge backend team work. I'll write the spec. |

## Decisions only you can make

| # | Question | My recommendation |
|---|---|---|
| A | OK to publish the OSM-derived layer openly under ODbL? | Yes. It's what closes the share-alike risk. See PLAN section 9. |
| B | Keep minimal reference rows of Wedge's catalogue (ID, name, country, rounded centre point, expiring), or match fully in memory each run? | Reference rows with expiry. Faster, and they never publish. |
| C | Foundry's Care email classifier: keep in Foundry and forward to the hub? | Yes |
| D | `DESIGN.md` has no warning colour, and two of its badge pairings miss its contrast rule. Update it? | Yes. The hub uses Fairway Light and darker text until then |
| F | Spend on Google Places, Mapbox, Algolia or Open-Meteo? | Not yet. The free venue directory, the hub's own search and WeatherKit cover the same ground |
| G | Golfbert's $120,000 dataset? | Not yet. Check first that its terms allow storage, and see how far the free maps go |
| E | `/v1/osm/*` go-live | Stays off until you say so |

## Answered already

- Cloudflare account, API token, Zero Trust, first admin and first deploy (23 December 2026). **Done.**
- Wedge design: `DESIGN.md` and the Figma Admin Portal. **Done.**
- Plan v2 approved. **Yes.**
- Build in the public repo, everything public for now, docs included. **Yes.**
- golfapi.io data is stored in its own database and never passed on. It replaces the earlier "compare only". **Yes.**
- The hub takes over Foundry's golf data. **Yes.**
- Oracle replaced, OSM risk designed out. **Proposed in PLAN v2.**
