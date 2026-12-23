# Decisions

Small choices made while building. The larger ones are in `PLAN.md`.

| Date | Decision | Why |
|---|---|---|
| 2026-12-23 | One Worker serves the admin app and the API | One origin, one sign-in |
| 2026-12-23 | Conflicting values are never merged or averaged. A person picks one. | Keeps every value traceable |
| 2026-12-23 | Rollback publishes a new version copied from an old one, and re-checks source rights | History stays intact, and withdrawn sources can't return |
| 2026-12-23 | Reviewers' identities are kept in the hub but left out of `/v1` | API users don't need staff emails |
| 2026-12-23 | Every connection belongs to a registry source | Terms decide what it may do |
| 2026-12-23 | API keys for connections are Worker secrets named `INTEGRATION_*`. The hub stores only the name. | No secrets in the database or browser |
| 2026-12-23 | A connection must pass a test before it can be switched on, and any edit switches it off | Nothing runs unchecked |
| 2026-12-23 | The hub fetches pages, and the agent only reads what it is given | The agent can't be talked into visiting other sites |
| 2026-12-23 | Every value from the agent needs a quote that the hub finds on the page | Stops invented data |
| 2026-12-23 | Agent keys can't use `/pipeline` | It would skip the quote check |
| 2026-12-23 | The Ollama reader has code copy scorecard numbers; the model only labels columns | Small models slip when copying tables |
| 2026-12-23 | Feed entries on other sites are skipped | A source's terms cover its own site only |
| 2026-12-23 | Women's par and stroke index are left out when a card also has a main set | The model can't yet hold both. A person can add them. |

## Known gaps

- Rejecting a source stops new imports, publishing and rollback. It does not take down values already live.
- The agent can't read PDFs, images or JavaScript-only pages.
- Compare-only connections can be tested, but comparing isn't built.
- Equipment goes through the same claims, review, publish and rollback as courses. A model is the thing published; its clubs, lofts and lengths are variants of it.
- Equipment specs keep one unit per field, named in the field (`loft_deg`, `length_in`, `offset_mm`), because makers publish them that way. 0 is a real value for loft, bounce and offset.
- A model's identity is brand, category, year (if known) and name. Importing it again finds the same model.
- Migration `0001` was edited to add equipment, because nothing had been deployed. From the first deploy, migrations only move forward.
- The agent can't submit equipment yet. It comes in by file (`apps/api/scripts/import-equipment.mjs`), which is a dry run unless told to send.
- Real equipment files stay in `data/`, which Git ignores.
- R2 is not bound until something stores files. Nothing does yet, and it would need switching on in Cloudflare first.
- Preview URLs are off, so the hub has one address and one sign-in rule.
- API tests allow 20 seconds each. They run against real local databases, and one timed out at 5 seconds on a busy machine.
- The live hub packs the admin app into the Worker (`scripts/embed-admin.mjs`) instead of uploading static files separately. It's one upload, and the admin files get strict security headers. Local `pnpm dev` still serves them as static files.
- Access guards `/admin` only. `/v1`, `/pipeline`, `/agent` and `/mcp` need a hub token. `/health` and `/v1/openapi.json` are open.
- Migrations `0001` and `0002` are now live, so they can't be edited. Changes need a new migration.
