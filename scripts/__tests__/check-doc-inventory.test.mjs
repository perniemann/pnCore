/**
 * Unit tests for scripts/check-doc-inventory.mjs
 * Invoke with: node --test scripts/__tests__/check-doc-inventory.test.mjs
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  pnGuideLiveHeadlines,
  checkPnGuideLiveCounts,
  checkMaintainedDocs,
  parseMcpToolRows,
  checkMcpToolTable,
  collectInventory,
  countTools,
  runCheck,
} from "../check-doc-inventory.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..");

test("pnGuideLiveHeadlines derives submenu as visible minus stub", () => {
  const headlines = pnGuideLiveHeadlines({ visible: 31, hidden: 18 });
  assert.deepEqual(headlines, [
    "**30** leaves",
    "**31** visible palette files total",
    "**18** palette-hidden",
  ]);
});

test("checkPnGuideLiveCounts fails when headlines are stale", () => {
  const actual = { visible: 31, hidden: 18 };
  const stale = "**27** leaves. **28** visible palette files total. **18** palette-hidden";
  const missing = checkPnGuideLiveCounts(stale, actual);
  assert.ok(missing.includes("**30** leaves"));
  assert.ok(missing.includes("**31** visible palette files total"));
  assert.ok(!missing.includes("**18** palette-hidden"));
});

test("parseMcpToolRows reads bold tool names from table rows only", () => {
  const text =
    "| **health** | read | x |\n| **list_skills** | read | y |\nprose **report_usage** here\n";
  assert.deepEqual(parseMcpToolRows(text), ["health", "list_skills"]);
});

test("checkMcpToolTable flags missing and retired rows", () => {
  const text = "| **health** | read | x |\n| **workflow_usage_totals** | read | y |\n";
  const out = checkMcpToolTable(["health", "workflow_step"], text);
  assert.equal(out.length, 2);
  assert.match(out[0], /no row for `workflow_step`/);
  assert.match(out[1], /unregistered tool `workflow_usage_totals`/);
});

test("countTools and the agent counts match the live repo", () => {
  const inv = collectInventory(repoRoot);
  assert.ok(inv.tools > 0 && inv.agents > 0 && inv.internalAgents > 0);
  assert.equal(countTools(repoRoot), inv.tools);
});

test("runCheck passes on this repo", () => {
  const r = runCheck(repoRoot);
  assert.equal(r.ok, true, r.message);
});

test("maintained documentation markers are current", () => {
  assert.deepEqual(checkMaintainedDocs(repoRoot), []);
});

test("check-doc-inventory CLI exits 0", () => {
  const r = spawnSync(process.execPath, [join(repoRoot, "scripts", "check-doc-inventory.mjs")], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /pn-guide, maintained docs and MCP tools table match/);
});
