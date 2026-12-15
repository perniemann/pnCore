import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parsePattern, parseRegistry, scan } from "../check-model-ids.mjs";

const SRC = `
export const MODEL_REGISTRY = [
  { id: "gpt-6.3-astra", vendor: "openai", kind: "llm", status: "current", checkedOn: "2026-12-15", sourceUrl: "x" },
  { id: "gpt-5.5", vendor: "openai", kind: "llm", status: "deprecated", checkedOn: null, sourceUrl: null },
  { id: "gpt-4.1", vendor: "openai", kind: "llm", status: "retired", checkedOn: null, sourceUrl: null },
];
export const MODEL_ID_PATTERN =
  /\\b(?:gpt-\\d[a-z0-9.-]*)/g;
`;

test("unknown and retired ids fail; deprecated ids are reported", () => {
  const dir = mkdtempSync(join(tmpdir(), "mid-"));
  const f = join(dir, "doc.md");
  writeFileSync(f, "use gpt-6.3-astra.\nold gpt-5.5 here\nbad gpt-4.1 and gpt-7-nope\n");
  const out = scan(parseRegistry(SRC), parsePattern(SRC), [f]);
  assert.equal(out.unknown.length, 1);
  assert.match(out.unknown[0], /gpt-7-nope$/);
  assert.equal(out.retired.length, 1);
  assert.equal(out.deprecated.length, 1);
});

test("a sentence-final period is not part of the id", () => {
  const dir = mkdtempSync(join(tmpdir(), "mid-"));
  const f = join(dir, "doc.md");
  writeFileSync(f, "Switch to gpt-6.3-astra.\n");
  const out = scan(parseRegistry(SRC), parsePattern(SRC), [f]);
  assert.deepEqual(out, { unknown: [], retired: [], deprecated: [] });
});
