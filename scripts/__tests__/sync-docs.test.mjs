/**
 * Unit tests for scripts/sync-docs.mjs
 * Invoke with: node --test scripts/__tests__/sync-docs.test.mjs
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  renderCatalog,
  renderEngineExtras,
  parseWorkflowTableRows,
  applyBlocks,
  syncDocs,
} from "../sync-docs.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..");

test("renderCatalog derives the submenu count as visible minus the stub", () => {
  const line = renderCatalog({
    skills: 171,
    agents: 9,
    internalAgents: 6,
    visible: 31,
    hidden: 18,
    commands: 49,
    tools: 29,
    workflows: 16,
  });
  assert.equal(
    line,
    "**Catalog:** 171 skills, 9 public agents + 6 internal orchestration agents, 31 visible slash palette files (30 under **`pn`** submenu + **`/pn`** stub) + 18 palette-hidden surgical commands (49 command files total), 29 MCP tools, 16 workflow types, plus `pn-core://` resources and prompts."
  );
});

test("parseWorkflowTableRows reads only the Workflows section", () => {
  const readme = [
    "## Install",
    "| a | `not_a_workflow` | b |",
    "## Workflows",
    "| Use it for | Workflow | Cursor |",
    "|---|---|---|",
    "| Build | `full_dev` | `/pn-build` |",
    "| Design | `design` | `/pn-design` |",
    "## What changes",
    "| x | `other` | y |",
  ].join("\n");
  assert.deepEqual(parseWorkflowTableRows("\n" + readme), ["full_dev", "design"]);
});

test("renderEngineExtras lists every type without a table row, in enum order, with notes", () => {
  const line = renderEngineExtras(["design", "new_type", "engine_feature"], ["design"]);
  assert.equal(
    line,
    "Also on the engine: `new_type`, `engine_feature` (Unreal / Godot). Full table and aliases: `list_workflow_types`."
  );
});

test("renderEngineExtras drops the lead when the table covers every type", () => {
  assert.equal(
    renderEngineExtras(["design"], ["design"]),
    "Full table and aliases: `list_workflow_types`."
  );
});

test("applyBlocks replaces the body and keeps everything outside the markers", () => {
  const text =
    "before\n<!-- pn:generated:catalog -->\n\nold\n\n<!-- /pn:generated:catalog -->\nafter\n";
  assert.equal(
    applyBlocks(text, { catalog: "new" }, "X.md"),
    "before\n<!-- pn:generated:catalog -->\n\nnew\n\n<!-- /pn:generated:catalog -->\nafter\n"
  );
});

test("applyBlocks throws when markers are missing", () => {
  assert.throws(() => applyBlocks("no markers", { catalog: "x" }, "X.md"), /pn:generated:catalog/);
});

test("committed README blocks are current", () => {
  assert.deepEqual(syncDocs(repoRoot, { check: true }).stale, []);
});

test("sync-docs --check CLI exits 0 on this repo", () => {
  const r = spawnSync(process.execPath, [join(repoRoot, "scripts", "sync-docs.mjs"), "--check"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});
