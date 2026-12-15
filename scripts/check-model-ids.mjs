#!/usr/bin/env node
/**
 * check-model-ids (WR-24, ADR-0032): every model id in engine source and canonical content must
 * be declared in packages/pn-core-mcp/src/model-registry.ts, and none may be retired.
 *
 * Reads the registry source directly (no build needed). Fails on unknown or retired ids.
 * Reports deprecated ids still in use and entries never checked against a source, without
 * failing: those are work items, not gate failures. Dates never fail a PR.
 *
 * Usage: node scripts/check-model-ids.mjs [--quiet]
 */
import { readFileSync, readdirSync, statSync } from "fs";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PKG = join(ROOT, "packages", "pn-core-mcp");
const REGISTRY = join(PKG, "src", "model-registry.ts");
const SCAN_DIRS = [join(PKG, "src"), join(PKG, "content")];
const SCAN_EXT = /\.(ts|md|mdc|json|ya?ml)$/;
const quiet = process.argv.includes("--quiet");

/** Parse `{ id: "...", ..., status: "..." }` entries from the registry source. */
export function parseRegistry(src) {
  const entries = new Map();
  const re = /id:\s*"([^"]+)",[\s\S]*?status:\s*"(current|unverified|deprecated|retired)"/g;
  let m;
  while ((m = re.exec(src)) !== null) entries.set(m[1], m[2]);
  return entries;
}

/** The id pattern, read from the registry so the engine and this script cannot drift. */
export function parsePattern(src) {
  const m = src.match(/MODEL_ID_PATTERN\s*=\s*\n?\s*\/(.+)\/g;/);
  if (!m) throw new Error("MODEL_ID_PATTERN not found in model-registry.ts");
  return new RegExp(m[1], "g");
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (SCAN_EXT.test(name) && !/\.test\.ts$/.test(name) && p !== REGISTRY) yield p;
  }
}

/** Scan files; return { unknown, retired, deprecated } as arrays of `file:line id`. */
export function scan(registry, pattern, files) {
  const out = { unknown: [], retired: [], deprecated: [] };
  for (const f of files) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const m of line.matchAll(pattern)) {
        const id = m[0].replace(/[.-]+$/, "");
        const where = `${relative(ROOT, f)}:${i + 1} ${id}`;
        const status = registry.get(id);
        if (status === undefined) out.unknown.push(where);
        else if (status === "retired") out.retired.push(where);
        else if (status === "deprecated") out.deprecated.push(where);
      }
    });
  }
  return out;
}

function main() {
  const src = readFileSync(REGISTRY, "utf8");
  const registry = parseRegistry(src);
  const pattern = parsePattern(src);
  const files = SCAN_DIRS.flatMap((d) => [...walk(d)]);
  const { unknown, retired, deprecated } = scan(registry, pattern, files);
  const unchecked = [...src.matchAll(/id:\s*"([^"]+)"[\s\S]*?checkedOn:\s*null/g)].length;

  if (!quiet && deprecated.length) {
    console.log(`check-model-ids: ${deprecated.length} deprecated id use(s) (move rows off them):`);
    for (const d of deprecated) console.log(`  ${d}`);
  }
  const errors = [
    ...unknown.map((u) => `unknown id (add to model-registry.ts with a sourceUrl): ${u}`),
    ...retired.map((r) => `retired id: ${r}`),
  ];
  if (errors.length) {
    for (const e of errors) console.error(`check-model-ids: ${e}`);
    process.exit(1);
  }
  console.log(
    `check-model-ids: OK (${registry.size} registry entries, ${files.length} files scanned, ${deprecated.length} deprecated uses, ${unchecked} entries never checked)`
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
