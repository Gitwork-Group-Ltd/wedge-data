# Golf Data Hub

Collects golf course, venue and equipment data from permitted sources, records where every value came from, has a person approve it, and serves it through an API.

In development. The first version is deployed on Cloudflare. All golf data in this repo is fictional.

| Folder | What it is |
|---|---|
| `apps/api` | Cloudflare Worker: admin API, `/v1` data API, `/pipeline` for systems that send data, `/agent` for the AI agent, `/mcp` for the agent and for assistants that look things up, `/intake` for notes and course requests, `/foundry` for Foundry's console |
| `apps/admin` | Admin app |
| `packages/schema` | Shared fields, checks and types |
| `packages/matching` | Decides whether two records are the same venue, from name, place and scorecard |
| `packages/scoring` | Handicap strokes, net score, Stableford and plays-like yardages |
| `scripts` | Fetches open data: Overture Maps venues and ground heights |
| `agent` | AI agent: Ollama reader and Hermes setup |
| `docs` | Brief, plan, decisions, licensing |

## Run it locally

Needs Node 22 and pnpm.

```bash
pnpm install && pnpm build
```

```bash
cd apps/api && node scripts/dev-setup.mjs && pnpm migrate:local && pnpm dev
```

In a second terminal, add fictional data:

```bash
cd apps/api && node scripts/seed-fictional.mjs
```

Sign-in uses Cloudflare Access. Locally, send a token from `apps/api/.wrangler/dev-jwt.json` in the `cf-access-jwt-assertion` header.

## Checks

```bash
pnpm typecheck && pnpm test && pnpm build
```

Set `OLLAMA_URL` to also test the agent against a real model.

## Deploying

Ask Dan first. Every deploy goes to the live hub.

1. Copy `apps/api/wrangler.toml` to `wrangler.local.toml`, which Git ignores. Then change these:
   - `main` to `dist/worker.ts`, and remove the `[assets]` block
   - the four database ids, `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`, all from the Cloudflare dashboard
   - `ENVIRONMENT` to `production`
   - `PUBLIC_ORIGIN` to the hub's address
   - add `BOOTSTRAP_ADMIN_EMAIL`, only needed while there are no users
   Set `WEBHOOK_KEY` once with `wrangler secret put`: any random text of 32 characters or more.
2. Apply any new migrations, then deploy:

   ```bash
   cd apps/api && npx wrangler d1 migrations apply CORE_DB --remote -c wrangler.local.toml && npx wrangler d1 migrations apply OSM_DB --remote -c wrangler.local.toml && npx wrangler d1 migrations apply LICENSED_DB --remote -c wrangler.local.toml && npx wrangler d1 migrations apply BRAIN_DB --remote -c wrangler.local.toml
   ```

   ```bash
   pnpm --filter @hub/admin font && pnpm --filter @hub/admin build && cd apps/api && node scripts/embed-admin.mjs && npx wrangler deploy -c wrangler.local.toml
   ```

3. Check that `/admin/` sends a signed-out browser to the Cloudflare sign-in page, and that `/v1/courses` answers 401 without a key.

## Look and feel

`DESIGN.md` is the rule book, and the Admin Portal page in Wedge's Figma file is the layout. `apps/admin/src/tokens.css` holds DESIGN.md's variables; nothing else in the app sets a colour or type size. The logo and icons are exported from Figma as they are.

Clash Display isn't in this repo. Fetch it once, or headings fall back to the system font:

```bash
pnpm --filter @hub/admin font
```

## Connecting other platforms

Open **Connect** in the hub. It has the lines to copy for Foundry, Claude and other assistants, the Wedge app, Zapier, Slack and Google Sheets, and it makes the key for each.

## Loading data

The simplest way in is **Sources, Upload a file**. A hub file carries its own source terms, so there is nothing to type in. Approve the sources, send it, then check it. Nothing is published until a person says so.

Make a venue file from Overture Maps:

```bash
python scripts/overture/places.py places.jsonl --box -11 49.1 2.2 61 --release 2026-12-16.0
```

```bash
cd apps/api && node scripts/venues-file.mjs places.jsonl out.json "UK and Ireland" 2026-12-16.0 GB,IE,IM,JE,GG
```

Make an equipment file from a sourced CSV:

```bash
node apps/api/scripts/equipment-file.mjs data/equipment/file.csv data/equipment/sources.json out.json
```

Real data stays in `data/`, which Git ignores. `apps/api/scripts/import-equipment.mjs` still sends a CSV with a token, for use without a browser.
