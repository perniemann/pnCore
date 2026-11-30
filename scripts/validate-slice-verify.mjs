#!/usr/bin/env node
/**
 * Validate slice-verify artifact YAML front matter for phased programs.
 *
 * Run: node scripts/validate-slice-verify.mjs [project-path] [--strict-plan] [--require-controls]
 *
 * Scans docs/audits/*-verify-*.md and enforces pn-deliver program checks
 * (checker evidence, verify exit codes, check rows against their limits, controls that
 * must fail, pointer reports). With --strict-plan, also requires verify files for slice
 * ids listed in docs/plans/*redo*.md or *-program*.md. With --require-controls, a cmd row
 * without a control is an error instead of a WEAK warning.
 *
 * Prints WEAK rows, gaps (slices without an independent review) and owner decisions.
 * Exit 0 when no verify files exist (skip) or all pass; exit 1 on errors.
 */

import { resolve } from "node:path";
import { validateSliceVerifyProject } from "./slice-verify-lib.mjs";

const args = process.argv.slice(2);
const strictPlan = args.includes("--strict-plan");
const requireControls = args.includes("--require-controls");
const pathArg = args.find((a) => !a.startsWith("--")) ?? ".";
const projectPath = resolve(pathArg);

const result = validateSliceVerifyProject(projectPath, { strictPlan, requireControls });

if (result.skipped) {
  console.log(
    "validate-slice-verify: no docs/audits/*-verify-*.md files; skipping (ok for non-program repos)."
  );
  process.exit(0);
}

for (const line of requireControls ? [] : result.weak) console.log(`  ! ${line}`);
for (const line of result.gaps) console.log(`  gap: ${line}`);
for (const line of result.decisions) console.log(`  decision: ${line}`);

if (result.errors.length > 0) {
  console.error("validate-slice-verify: FAILED");
  for (const err of result.errors) {
    console.error(`  ✗ ${err}`);
  }
  process.exit(1);
}

const weakCount = requireControls ? 0 : result.weak.length;
console.log(
  `validate-slice-verify: ok (${result.files.length} file(s) checked${weakCount > 0 ? `, ${weakCount} WEAK row(s): not PASS` : ""})`
);
process.exit(0);
