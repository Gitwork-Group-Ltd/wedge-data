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
- The API serves equipment only once equipment is imported (Phase 2).
