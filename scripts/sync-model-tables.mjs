#!/usr/bin/env node
/**
 * Rewrite the generated model table in content/reference/subagent-routing.md from
 * HARNESS_MODEL_CATALOG (WR-24, ADR-0032). Needs `npm run build:mcp` first; the vitest drift
 * test (model-table.test.ts) fails when the doc and the catalog disagree.
 */
import { readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath, pathToFileURL } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PKG = join(ROOT, "packages", "pn-core-mcp");
const DOC = join(PKG, "content", "reference", "subagent-routing.md");
const { replaceModelTable } = await import(pathToFileURL(join(PKG, "dist", "model-table.js")).href);

const doc = readFileSync(DOC, "utf8");
const next = replaceModelTable(doc);
if (next === undefined) {
  console.error("sync-model-tables: model-table markers missing in subagent-routing.md");
  process.exit(1);
}
if (next !== doc) writeFileSync(DOC, next);
console.log(`sync-model-tables: ${next === doc ? "unchanged" : "updated"} subagent-routing.md`);
