#!/usr/bin/env node
/**
 * pn-gates: hand-written doc sections stay reviewed.
 *   1. Every section in scripts/doc-sections.json exists with one valid stamp.
 *   2. A diff that changes a mapped source also changes that section (or its stamp).
 *
 * Usage: node scripts/validate-doc-sections.mjs              structure + diff
 *        node scripts/validate-doc-sections.mjs --report     list stamps past maxAgeDays and a
 *                                                            dashboard snapshot past dashboardMaxAgeDays
 */
import { existsSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import {
  resolveDiffRange,
  listChangedFiles,
  baseRefFromRange,
  readFileAtRef,
} from "./git-diff-lib.mjs";
import {
  loadDocSections,
  checkStructure,
  checkReviewed,
  staleSections,
  dashboardSnapshotAge,
} from "./doc-sections-lib.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");
const today = new Date().toISOString().slice(0, 10);
const config = loadDocSections(repoRoot);
const readHead = (rel) => {
  const p = join(repoRoot, rel);
  return existsSync(p) ? readFileSync(p, "utf8") : null;
};

if (process.argv.includes("--report")) {
  const lines = staleSections(config, readHead, today).map(
    (s) => `- ${s.doc} § ${s.heading}: reviewed ${s.stamp} (${s.ageDays} days)`
  );
  const snap = dashboardSnapshotAge(readHead("docs/dashboard/index.html"), today);
  if (snap.ageDays > config.dashboardMaxAgeDays) {
    lines.push(
      `- docs/dashboard: static snapshot ${snap.date} (${snap.ageDays} days); re-run the dashboard plan`
    );
  }
  console.log(lines.length ? lines.join("\n") : "doc-sections: nothing past its age limit");
  process.exit(0);
}

const errors = checkStructure(config, readHead, today);

const { range, skip, reason } = resolveDiffRange();
if (skip) {
  console.log(`validate-doc-sections: diff check skipped (${reason ?? "no diff range"})`);
} else {
  const base = baseRefFromRange(range);
  const changed = listChangedFiles(range, { includeDeleted: true });
  errors.push(...checkReviewed(config, changed, (rel) => readFileAtRef(base, rel), readHead));
}

if (errors.length) {
  for (const e of errors) console.error(`validate-doc-sections: ${e}`);
  process.exit(1);
}
console.log(`validate-doc-sections: OK (${config.sections.length} sections)`);
