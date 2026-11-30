/**
 * Unit tests for scripts/slice-verify-lib.mjs and validate-slice-verify.mjs CLI.
 * Invoke with: npm run test:scripts
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  parseSliceVerifyYaml,
  validateSliceVerifyContent,
  validateSliceVerifyFrontMatter,
  assessSliceVerifyFrontMatter,
  satisfiesLimit,
  extractPlanSliceIds,
  validateSliceVerifyProject,
} from "../slice-verify-lib.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..");
const fixturesDir = join(__dirname, "..", "__fixtures__", "slice-verify");
const cli = join(repoRoot, "scripts", "validate-slice-verify.mjs");

function loadFixture(name) {
  return readFileSync(join(fixturesDir, name), "utf8");
}

test("compliant review_panel fixture passes validation", () => {
  const errors = validateSliceVerifyContent(
    loadFixture("compliant-review-panel.md"),
    "compliant-review-panel.md"
  );
  assert.deepEqual(errors, []);
});

test("review_panel with missing bugbot evidence fails validation", () => {
  const errors = validateSliceVerifyContent(
    loadFixture("bad-review-panel-missing-bugbot.md"),
    "bad-review-panel-missing-bugbot.md"
  );
  assert.ok(errors.some((e) => e.includes("review_panel.bugbot")));
});

test("parseSliceVerifyYaml reads review_panel subagents", () => {
  const fm = parseSliceVerifyYaml(extractYaml(loadFixture("compliant-review-panel.md")));
  assert.equal(fm.review_panel.risk, "auth");
  assert.equal(fm.review_panel.bugbot.task_id, "bugbot-task-1");
  assert.equal(
    fm.review_panel.security_review.artifact,
    "docs/audits/security-review-2026-06-30-s1.md"
  );
});

test("parseSliceVerifyYaml reads task checker and verify list", () => {
  const fm = parseSliceVerifyYaml(extractYaml(loadFixture("compliant-task.md")));
  assert.equal(fm.program, "frontend-redo-2026-06-29");
  assert.equal(fm.slice, "S2");
  assert.equal(fm.checker.kind, "task");
  assert.equal(fm.checker.task_id, "task-abc123");
  assert.equal(fm.verify.length, 2);
  assert.equal(fm.verify[0].exit, 0);
});

test("compliant task fixture passes validation", () => {
  const errors = validateSliceVerifyContent(loadFixture("compliant-task.md"), "compliant-task.md");
  assert.deepEqual(errors, []);
});

test("compliant USER-SKIP-REVIEW fixture passes validation", () => {
  const errors = validateSliceVerifyContent(loadFixture("compliant-skip.md"), "compliant-skip.md");
  assert.deepEqual(errors, []);
});

test("task checker without task_id or artifact fails CHECKER-SAME-SESSION", () => {
  const errors = validateSliceVerifyContent(
    loadFixture("bad-task-no-evidence.md"),
    "bad-task-no-evidence.md"
  );
  assert.ok(errors.some((e) => e.includes("CHECKER-SAME-SESSION")));
});

test("non-zero verify exit fails validation", () => {
  const errors = validateSliceVerifyContent(
    loadFixture("bad-verify-exit.md"),
    "bad-verify-exit.md"
  );
  assert.ok(errors.some((e) => e.includes("exit=1")));
});

test("extractPlanSliceIds finds slice table ids", () => {
  const plan = `
| Slice | Scope |
|-------|-------|
| S1 | Home |
| S2 | Fight |
| Phase-3 | Chrome |
`;
  const ids = extractPlanSliceIds(plan);
  assert.deepEqual(ids, ["Phase-3", "S1", "S2"]);
});

test("CLI skips when no verify files in repo root", () => {
  const r = spawnSync(process.execPath, [cli, repoRoot], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /skipping/i);
});

test("strict-plan flags missing slice verify when plan lists slices", () => {
  const root = mkdtempSync(join(tmpdir(), "pn-slice-verify-"));
  try {
    mkdirSync(join(root, "docs", "plans"), { recursive: true });
    mkdirSync(join(root, "docs", "audits"), { recursive: true });
    writeFileSync(
      join(root, "docs", "plans", "frontend-redo-2026-06-29.md"),
      "| Slice | Scope |\n|-------|-------|\n| S1 | Home |\n| S2 | Fight |\n"
    );
    const s1Verify = loadFixture("compliant-task.md").replace("slice: S2", "slice: S1");
    writeFileSync(join(root, "docs", "audits", "frontend-redo-s1-verify-2026-06-29.md"), s1Verify);

    const partial = validateSliceVerifyProject(root, { strictPlan: true });
    assert.ok(partial.errors.some((e) => e.includes("missing slice verify for S2")));
    assert.ok(!partial.errors.some((e) => e.includes("missing slice verify for S1")));

    rmSync(join(root, "docs", "audits", "frontend-redo-s1-verify-2026-06-29.md"));
    const empty = validateSliceVerifyProject(root, { strictPlan: true });
    assert.ok(empty.errors.some((e) => e.includes("missing slice verify for S1")));
    assert.ok(empty.errors.some((e) => e.includes("missing slice verify for S2")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("strict-plan CLI exits non-zero when slices missing", () => {
  const root = mkdtempSync(join(tmpdir(), "pn-slice-verify-cli-"));
  try {
    mkdirSync(join(root, "docs", "plans"), { recursive: true });
    mkdirSync(join(root, "docs", "audits"), { recursive: true });
    writeFileSync(
      join(root, "docs", "plans", "app-redo-2026-06-29.md"),
      "| Slice | Scope |\n|-------|-------|\n| S1 | Home |\n"
    );
    const r = spawnSync(process.execPath, [cli, root, "--strict-plan"], { encoding: "utf8" });
    assert.notEqual(r.status, 0);
    assert.match(`${r.stdout}\n${r.stderr}`, /missing slice verify for S1/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("extractPlanSliceIds ignores FR ids in criterion columns", () => {
  const plan = `
| Slice | Acceptance |
|-------|------------|
| S1 | FR-1 hero layout |
| S2 | FR-2 fight page |
`;
  const ids = extractPlanSliceIds(plan);
  assert.deepEqual(ids, ["S1", "S2"]);
});

/** @param {string} content */
function extractYaml(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  assert.ok(m, "fixture must have front matter");
  return m[1];
}

test("check rows with numbers, limits and failing controls pass (non-code slice)", () => {
  const errors = validateSliceVerifyContent(
    loadFixture("compliant-measurement.md"),
    "compliant-measurement.md"
  );
  assert.deepEqual(errors, []);
  const fm = parseSliceVerifyYaml(extractYaml(loadFixture("compliant-measurement.md")));
  assert.equal(fm.verify.length, 3);
  assert.equal(fm.verify[0].kind, "check");
  assert.equal(fm.verify[0].value, 14.2);
  assert.equal(fm.verify[0].limit, "<= 16.7");
  assert.equal(fm.verify[2].kind, "cmd");
  assert.equal(fm.verify[2].control_exit, 1);
  const a = assessSliceVerifyFrontMatter(fm, "m");
  assert.deepEqual(a.weak, []);
  assert.deepEqual(a.gaps, []);
});

test("a control that passed is WEAK; a value over its limit, a bad limit and a missing control fail", () => {
  const errors = validateSliceVerifyContent(loadFixture("bad-weak-control.md"), "bad.md");
  const has = (s) =>
    assert.ok(
      errors.some((e) => e.includes(s)),
      `missing error: ${s}\n${errors.join("\n")}`
    );
  has("verify[0] WEAK: control '4000 instances' passed");
  has("verify[1] check 'draw calls' FAIL: 900 not <= 800");
  has("verify[2] limit 'about 12' must be");
  has("verify[3] check 'atlas size' names no control");
  has("verify[4] WEAK: control 'mutate src/score.ts' exited 0");
  assert.ok(!errors.some((e) => /PASS/.test(e)));
});

test("check rows need a numeric value and a control_result of failed", () => {
  const yaml = `program: p
slice: S1
checker:
  kind: task
  task_id: t
verify:
  - check: size
    limit: <= 1
    control: big
    control_result: maybe
  - cmd: npm test
    exit: 0
    control: broken fixture
user_continue:
  at: now`;
  const errors = validateSliceVerifyFrontMatter(parseSliceVerifyYaml(yaml), "x");
  assert.ok(errors.some((e) => e.includes("missing numeric value")));
  assert.ok(errors.some((e) => e.includes("control_result must be 'failed'")));
  assert.ok(errors.some((e) => e.includes("missing numeric control_exit")));
});

test("satisfiesLimit covers every comparator and rejects prose", () => {
  assert.equal(satisfiesLimit(1, "<= 1"), true);
  assert.equal(satisfiesLimit(2, ">= 3"), false);
  assert.equal(satisfiesLimit(1, "< 1"), false);
  assert.equal(satisfiesLimit(2, "> 1.5"), true);
  assert.equal(satisfiesLimit(-1, "== -1"), true);
  assert.equal(satisfiesLimit(1, "roughly 1"), null);
});

test("pointer form: report replaces verify, decision recorded, skipped review is a gap", () => {
  const content = loadFixture("pointer-decision.md");
  assert.deepEqual(validateSliceVerifyContent(content, "p.md"), []);
  const fm = parseSliceVerifyYaml(extractYaml(content));
  assert.equal(fm.report, "docs/reports/s3-tooltips.md");
  assert.equal(fm.owner_decision.quote, "B, and B also covers the help panel");
  const a = assessSliceVerifyFrontMatter(fm, "p.md");
  assert.ok(a.gaps[0].includes("no independent review"));
  assert.ok(a.decisions[0].includes("pass under owner decision"));
  assert.ok(a.decisions[0].includes("docs/STATUS.md"));
});

test("owner_decision without a quote fails; verify or report is required", () => {
  const yaml = `program: p
slice: S1
checker:
  kind: task
  task_id: t
owner_decision:
  at: now
user_continue:
  at: now`;
  const errors = validateSliceVerifyFrontMatter(parseSliceVerifyYaml(yaml), "x");
  assert.ok(errors.some((e) => e.includes("owner_decision requires 'at' and 'quote'")));
  assert.ok(errors.some((e) => e.includes("or set 'report' for the pointer form")));
});

test("project mode checks the pointer report, reports WEAK rows, and --require-controls fails them", () => {
  const root = mkdtempSync(join(tmpdir(), "slice-verify-controls-"));
  try {
    mkdirSync(join(root, "docs", "audits"), { recursive: true });
    mkdirSync(join(root, "docs", "reports"), { recursive: true });
    writeFileSync(
      join(root, "docs", "audits", "docs-pass-s3-verify-2026-11-30.md"),
      loadFixture("pointer-decision.md")
    );
    writeFileSync(
      join(root, "docs", "audits", "app-s1-verify-2026-11-30.md"),
      loadFixture("compliant-task.md")
    );
    let r = validateSliceVerifyProject(root);
    assert.ok(r.errors.some((e) => e.includes("report 'docs/reports/s3-tooltips.md' not found")));
    writeFileSync(
      join(root, "docs", "reports", "s3-tooltips.md"),
      "| Check | Value |\n|---|---|\n"
    );
    r = validateSliceVerifyProject(root);
    assert.ok(r.errors.some((e) => e.includes("has no table with a Control column")));
    writeFileSync(
      join(root, "docs", "reports", "s3-tooltips.md"),
      "| Check | Value | Limit | Control | Result |\n|---|---|---|---|---|\n| copy length | 80 | <= 90 | 200-char string | failed |\n"
    );
    r = validateSliceVerifyProject(root);
    assert.deepEqual(r.errors, []);
    assert.ok(r.weak.length > 0, "compliant-task has cmd rows without controls");
    assert.equal(r.gaps.length, 1);
    assert.equal(r.decisions.length, 1);
    const strict = validateSliceVerifyProject(root, { requireControls: true });
    assert.ok(strict.errors.some((e) => e.includes("WEAK")));
    const cliOk = spawnSync(process.execPath, [cli, root], { encoding: "utf8" });
    assert.equal(cliOk.status, 0);
    assert.match(cliOk.stdout, /WEAK row\(s\): not PASS/);
    assert.match(cliOk.stdout, /gap: /);
    assert.match(cliOk.stdout, /decision: /);
    const cliStrict = spawnSync(process.execPath, [cli, root, "--require-controls"], {
      encoding: "utf8",
    });
    assert.equal(cliStrict.status, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
