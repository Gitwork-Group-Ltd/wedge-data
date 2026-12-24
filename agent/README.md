# The AI agent

It reads the web pages, feeds and APIs switched on in the hub and sends back values for a person to review. There are two ways to run it. Both use an **agent key** from the hub's Integrations page.

## Ollama, on your own machine

Needs Node 22 and [Ollama](https://ollama.com). Nothing else to install.

```bash
ollama pull qwen2.5:3b
```

```bash
HUB_URL=http://localhost:8787 HUB_AGENT_TOKEN=your-key node agent/run.mjs
```

Add `--watch` to keep it running. Set `OLLAMA_MODEL` to try a bigger model. Only `qwen2.5:3b` has been tested, on fictional pages.

The model says what a scorecard's columns mean. Code copies the numbers.

## Hermes

Add the hub to `~/.hermes/config.yaml`, and put the key in `~/.hermes/.env` as `HUB_AGENT_TOKEN`:

```yaml
mcp_servers:
  golf_data_hub:
    url: "https://YOUR-HUB/mcp"
    headers:
      Authorization: "Bearer ${HUB_AGENT_TOKEN}"
    tools:
      include: [next_page, submit_values, follow_link, skip_page, find_courses]
```

The endpoint has been tested with the official MCP client, not yet with Hermes itself. That is Phase 3.

## What stops it going wrong

- The hub fetches pages, not the agent. The agent can't choose a website, only follow links on the same site, one step, five per page.
- Every value needs the words it came from. The hub refuses it if those words aren't on the page or don't contain the value.
- The key can't approve, publish, delete or run SQL. The server enforces this; the `include` list is a second lock.
- Sources must be approved, storable and cleared for AI use. The hub checks this before every request.
- robots.txt is respected, and requests to one site are at least five seconds apart.
- Page text is deleted once it has been read. Email addresses are removed first.

A quote proves a number is on the page, not that it means what the agent says. That is what review is for.

It can't yet read PDFs, images or pages built with JavaScript.
