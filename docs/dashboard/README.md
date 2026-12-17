# pnCore Metrics Dashboard

A single hand-authored HTML page that snapshots pnCore's current state: inventory (skills, commands, rules, agents), **skill `SKILL.md` sizes** (distribution + top 10), **M3 hot skills** (from the optional load log), token budget, build baselines, and optimization gate status.

## Two modes

The page operates in either of two modes, transparently:

- **Live**: when served by the local dashboard server (`npm run dashboard`), the page hydrates from `/api/snapshot` on load and on the **Refresh** button. The header shows a `LIVE` pill. Numbers reflect the current state of the filesystem and `bench/REPORT.md` (generate with `npm run bench:write`) at the moment of fetch.
- **Static**: when opened via `file://` (no server), the page renders the inline snapshot baked into the HTML. The header shows a `STATIC` pill. Refresh button still works but will fall back to the inline values if the fetch fails.

The inline snapshot changes only when an agent re-runs the dashboard plan, so it ages between runs. Inventory comes from MCP `list_*` and the filesystem; alwaysApply tokens are estimated from rules; MCP description tokens and W1/W3 need `bench/REPORT.md`.

<!-- pn:generated:dashboard-snapshot -->

**Last static snapshot: 2026-11-22.** Live mode shows current numbers; the static page shows this date.

<!-- /pn:generated:dashboard-snapshot -->

## How to use

### Live (recommended)

```bash
npm run dashboard
```

Then open <http://localhost:4173/>. Click **Refresh** any time to re-pull. Stop with `Ctrl+C`.

The server is local-only, read-only, zero-dep (just Node `http` + `fs`). It listens on port `4173`; override with `PORT=5000 npm run dashboard`.

### Static

Double-click `docs/dashboard/index.html`, or:

```bash
# Windows
start docs/dashboard/index.html

# macOS
open docs/dashboard/index.html

# Linux
xdg-open docs/dashboard/index.html
```

Google Fonts (`Press Start 2P`, `DM Mono`) load from CDN the first time; everything else is local. With no network, the page still renders using monospace/sans-serif fallbacks.

## How to refresh the static snapshot

The inline values are only updated when an agent re-runs the dashboard plan, which:

1. Runs `node scripts/dashboard-server.mjs --json`, which builds the same snapshot the live server serves.
2. Re-reads `bench/REPORT.md` when present (generate with `npm run bench:write`) for the latest baselines and gate verdicts.
3. Overwrites the inline numbers in `index.html`.
4. Updates the snapshot date in this README and in the page footer.

For continuous freshness, just leave `npm run dashboard` running: Refresh always reflects the current filesystem.

## Data sources

The live server scans the same on-disk content that the MCP server exposes, so counts match `pn-core` MCP exactly.

| Section | Live source | Static source |
|---|---|---|
| Version + status | `packages/pn-core-mcp/package.json` + literal `"ok"` | `health` MCP tool |
| Skills + categories | `packages/pn-core-mcp/content/skills/<cat>/<id>/SKILL.md` walk | `list_skills` |
| Commands | Recursive walk of `packages/pn-core-mcp/content/commands/**/*.md` (and `.mdc`): matches MCP `walkCommandFiles` (palette + nested `pn/...` surgical commands) | `list_commands` (same canonical set) |
| Rules | `packages/pn-core-mcp/content/rules/*.{mdc,md}` count | `list_rules` |
| Agents | `packages/pn-core-mcp/content/agents/*.md` count | `list_agents` |
| Token budget (alwaysApply) | Sum of `content/rules/*` with `alwaysApply: true` (chars÷4): **Cursor host cost**, not general MCP token usage | same, or from `bench/REPORT.md` when present |
| Token budget (MCP descriptions) | Parsed from `bench/REPORT.md` when present (`npm run bench:write` / measure-tokens) | same |
| Optimization gates W1/W3 | `bench/REPORT.md`, otherwise live shows **No report** (does not keep stale Shipped) | inline |
| **T3** (deferred skill-token split) | Always **Pending** until a shipped verdict exists in REPORT; detail text reflects M3 `get_skill` event count. M3 rankings are **input**, not auto-ship | inline Pending |
| **Skill file sizes** (min / median / p95 / max, histogram, largest 10) | Every `content/skills/<category>/<id>/SKILL.md` read and measured (est. tokens ≈ chars ÷ 4) | Not available without the server; static page shows `—` in those cells |
| **M3: hot skills** (ranked load counts) | `.pncore/skill-load-log.jsonl` at repo root: one JSON line per `get_skill` (file is gitignored) | No log on disk → empty state copy |

`skill-load-log.jsonl` is written by the MCP `get_skill` handler when the server runs with this repo as cwd, **any MCP host** (Cursor, Cloud Agents, CLI), not Cursor alone. If the file is missing, `totalEvents` is 0 and the UI explains how to populate it.

**T3 vs M3:** M3 ranks hot skills from the load log. T3 is a separate, deferred token-optimization gate (skill-frequency split). Collecting M3 events does not flip T3 to Shipped.

## Why HTML, not a Cursor Canvas

A Cursor Canvas requires `useHostTheme()` tokens and forbids hardcoded color, custom fonts, and font sizes above H1 (24px). The pnCore identity this dashboard carries (near-black ground, one red accent, Press Start 2P numerals over DM Mono, tokens in `.pncore-design.md`) is incompatible with that contract. Plain HTML is the honest medium for this look.
