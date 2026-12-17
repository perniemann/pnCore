/**
 * Unit tests for scripts/doc-sections-lib.mjs
 * Invoke with: node --test scripts/__tests__/doc-sections.test.mjs
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractSection,
  parseStamps,
  matchesSource,
  checkStructure,
  checkReviewed,
  staleSections,
  dashboardSnapshotAge,
  loadDocSections,
} from "../doc-sections-lib.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..", "..");

const DOC = [
  "# Title",
  "## Install",
  "<!-- pn:reviewed 2026-12-01 -->",
  "Run it.",
  "### Sub",
  "Still install.",
  "```",
  "## not a heading inside a fence",
  "```",
  "## Workflows",
  "<!-- pn:reviewed 2026-12-02 -->",
  "Table.",
].join("\n");

const CONFIG = {
  maxAgeDays: 90,
  sections: [
    { id: "install", doc: "R.md", heading: "Install", sources: ["src/install.ts"] },
    { id: "workflows", doc: "R.md", heading: "Workflows", sources: ["src/workflows/"] },
  ],
};

test("extractSection keeps subsections and fenced lines, stops at the next same-level heading", () => {
  const s = extractSection(DOC, "Install");
  assert.match(s, /### Sub/);
  assert.match(s, /not a heading inside a fence/);
  assert.doesNotMatch(s, /Table\./);
  assert.equal(extractSection(DOC, "Missing"), null);
});

test("parseStamps reads every stamp in a section", () => {
  assert.deepEqual(parseStamps(extractSection(DOC, "Workflows")), ["2026-12-02"]);
});

test("matchesSource treats trailing slash as a prefix and other entries as exact", () => {
  assert.equal(matchesSource("src/workflows/a.ts", ["src/workflows/"]), true);
  assert.equal(matchesSource("src/install.ts", ["src/install.ts"]), true);
  assert.equal(matchesSource("src/install.test.ts", ["src/install.ts"]), false);
});

test("checkStructure flags missing heading, missing stamp, two stamps and a future date", () => {
  const read = () => DOC;
  assert.deepEqual(checkStructure(CONFIG, read, "2026-12-17"), []);
  const bad = {
    sections: [
      { id: "a", doc: "R.md", heading: "Nope" },
      { id: "b", doc: "X.md", heading: "Install" },
    ],
  };
  const noStamp = "## Install\nNo stamp.\n";
  const errs = checkStructure(bad, (rel) => (rel === "X.md" ? noStamp : DOC), "2026-12-17");
  assert.equal(errs.length, 2);
  assert.match(errs[0], /no heading "Nope"/);
  assert.match(errs[1], /found 0/);
  assert.match(checkStructure(CONFIG, read, "2026-12-01")[0], /in the future/);
  const two = "## Install\n<!-- pn:reviewed 2026-12-01 -->\n<!-- pn:reviewed 2026-12-02 -->\n";
  assert.match(checkStructure(CONFIG, () => two + DOC, "2026-12-17")[0], /found 2/);
});

test("checkReviewed fails when a source changed and its section did not", () => {
  const errs = checkReviewed(
    CONFIG,
    ["src/workflows/full-dev.ts"],
    () => DOC,
    () => DOC
  );
  assert.equal(errs.length, 1);
  assert.match(errs[0], /^workflows: src\/workflows\/full-dev\.ts changed/);
});

test("checkReviewed passes on a bumped stamp, an edited body, or untouched sources", () => {
  const bumped = DOC.replace("2026-12-02", "2026-12-17");
  const edited = DOC.replace("Table.", "Table, new row.");
  const changed = ["src/workflows/full-dev.ts"];
  assert.deepEqual(
    checkReviewed(
      CONFIG,
      changed,
      () => DOC,
      () => bumped
    ),
    []
  );
  assert.deepEqual(
    checkReviewed(
      CONFIG,
      changed,
      () => DOC,
      () => edited
    ),
    []
  );
  assert.deepEqual(
    checkReviewed(
      CONFIG,
      ["docs/other.md"],
      () => DOC,
      () => DOC
    ),
    []
  );
});

test("checkReviewed ignores trailing whitespace differences from git show", () => {
  assert.equal(
    checkReviewed(
      CONFIG,
      ["src/workflows/x.ts"],
      () => DOC.trimEnd(),
      () => DOC + "\n\n"
    ).length,
    1
  );
});

test("staleSections lists stamps past maxAgeDays", () => {
  const stale = staleSections(CONFIG, () => DOC, "2027-03-02");
  assert.deepEqual(
    stale.map((s) => [s.id, s.ageDays]),
    [["install", 91]]
  );
});

test("dashboardSnapshotAge reads the snapshot label", () => {
  const html = '<span class="header-time" data-key="snapshot-label">Snapshot 2026-11-22</span>';
  assert.deepEqual(dashboardSnapshotAge(html, "2026-12-17"), { date: "2026-11-22", ageDays: 25 });
  assert.throws(() => dashboardSnapshotAge("<p>none</p>", "2026-12-17"), /snapshot-label/);
});

test("every mapped section and source path exists in this repo", () => {
  const config = loadDocSections(repoRoot);
  const read = (rel) => readFileSync(join(repoRoot, rel), "utf8");
  assert.deepEqual(checkStructure(config, read, "9999-12-31"), []);
  for (const s of config.sections) {
    for (const src of s.sources) assert.ok(existsSync(join(repoRoot, src)), `${s.id}: ${src}`);
  }
});
