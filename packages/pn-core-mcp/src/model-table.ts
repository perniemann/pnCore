/**
 * Renders the tier-by-harness model table that subagent-routing.md embeds between markers
 * (WR-24, ADR-0032). model-table.test.ts fails when the doc drifts from HARNESS_MODEL_CATALOG;
 * `npm run sync:model-tables` rewrites it after `build:mcp`.
 */
import { HARNESS_MODEL_CATALOG, MODEL_TIERS, type HarnessTierModel } from "./model-tiers.js";

export const MODEL_TABLE_START =
  "<!-- model-table:start (generated from HARNESS_MODEL_CATALOG; npm run sync:model-tables) -->";
export const MODEL_TABLE_END = "<!-- model-table:end -->";

function cell(row: HarnessTierModel, cursor = false): string {
  const alt = row.alternates.length ? ` (alt. ${row.alternates.join(", ")})` : "";
  if (cursor) return `${row.model}${alt}`;
  return `${row.model}${row.effort ? ` + ${row.effort}` : ""}${alt}`;
}

export function renderHarnessModelTable(): string {
  const lines = [
    "| pnCore tier | Cursor | Claude Code (`model` + effort) | Codex | Pi |",
    "|-------------|--------|--------------------------------|-------|----|",
  ];
  for (const tier of MODEL_TIERS) {
    const c = HARNESS_MODEL_CATALOG;
    lines.push(
      `| **${tier}** | ${cell(c.cursor[tier], true)} | ${cell(c.claude_code[tier])} | ${cell(c.codex[tier])} | ${cell(c.pi[tier])} |`
    );
  }
  return [MODEL_TABLE_START, ...lines, MODEL_TABLE_END].join("\n");
}

/** Replace the marked block in `doc`; returns undefined when the markers are missing. */
export function replaceModelTable(doc: string): string | undefined {
  const a = doc.indexOf(MODEL_TABLE_START);
  const b = doc.indexOf(MODEL_TABLE_END);
  if (a < 0 || b < a) return undefined;
  return doc.slice(0, a) + renderHarnessModelTable() + doc.slice(b + MODEL_TABLE_END.length);
}
