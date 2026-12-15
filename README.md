# PulseLoop MCP — free survey & NPS tools for AI assistants

<!-- mcp-name: io.github.danielpanda19960118/pulseloop-mcp -->

A free, MIT-licensed [Model Context Protocol](https://modelcontextprotocol.io)
server that gives Claude, ChatGPT, Cursor and other MCP clients real
survey-analytics tools. Zero dependencies, runs locally over stdio,
no data leaves your machine.

**Honest limits:** analysis only — this free server does **not** host
surveys, collect responses, or send invitations (email/SMS/WhatsApp run
through the operator's own provider account and sender reputation; there
is no response-rate guarantee). NPS/CSAT are computed exactly as defined
(promoters 9–10, detractors 0–6; satisfied = CSAT 4–5); statistical
significance and survey-design bias are the operator's responsibility.
Collecting contact details for detractor follow-up requires consent and
privacy compliance (GDPR/PDPA etc.) by the operator. Not legal advice.

> Need hosted surveys — share links, embed widget, response collection,
> a detractor-alerts queue, segment analytics and an API? That's the
> **PulseLoop rental**: **https://pulseloop-demo.pages.dev** — from
> $199/mo, with a 14-day paid pilot fully credited toward month one.

## Tools

| Tool | What it does |
|---|---|
| `calculate_nps` | NPS from raw 0–10 scores, with promoter/passive/detractor counts and percentages |
| `calculate_csat` | CSAT from raw 1–5 scores: average, % satisfied (4–5), distribution |
| `analyze_survey` | One-shot analysis: NPS, CSAT, detractors, segments, choice breakdowns, invalid responses |
| `segment_breakdown` | NPS/CSAT compared across respondent segments, with sample sizes |
| `detractor_alerts` | Detractor follow-ups (NPS 0–6) worst-first, with priority; sends nothing |
| `validate_survey` | Survey-design sanity check plus optional sample-response validation |

## Install

```bash
npx -y pulseloop-mcp-server
```

Claude Code:

```bash
claude mcp add --transport stdio pulseloop -- npx -y pulseloop-mcp-server
```

Generic MCP client config:

```json
{
  "mcpServers": {
    "pulseloop": {
      "command": "npx",
      "args": ["-y", "pulseloop-mcp-server"]
    }
  }
}
```

Requires Node.js >= 18. No API keys, no environment variables.

## Example prompts

- "Our NPS answers this week were 10, 9, 9, 7, 6, 3, 10, 8 — what's the score and how many detractors need follow-up?"
- "Here is my survey definition and responses by segment — analyze it and tell me which segment is dragging NPS down."

## Development

```bash
npm test
```

## License

MIT. The hosted PulseLoop product is a separate commercial rental; this
free server is a genuinely useful subset, not a trial that phones home.
