#!/usr/bin/env node
/**
 * Render README blocks that are facts, not judgment, from the repo itself.
 *
 *   <!-- pn:generated:<name> -->  ...  <!-- /pn:generated:<name> -->
 *
 * Blocks:
 *   catalog             README.md                  skill, agent, command, tool and workflow counts
 *   engine-extras       README.md                  workflow types with no row in the Workflows table
 *   dashboard-snapshot  docs/dashboard/README.md   date of the inline snapshot in index.html
 *
 * Usage: node scripts/sync-docs.mjs          rewrite blocks in place
 *        node scripts/sync-docs.mjs --check  exit 1 when a block is stale
 *
 * `npm run sync:content` runs it. `test:full` runs --check first, so CI fails on stale blocks.
 */
import { readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { collectInventory, listWorkflowTypes } from "./check-doc-inventory.mjs";
import { readDashboardSnapshotDate } from "./doc-sections-lib.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = join(__dirname, "..");

/** Short qualifiers shown after a type name in the engine-extras line. */
export const WORKFLOW_NOTES = { engine_feature: "Unreal / Godot" };

export function renderCatalog(inv) {
  return (
    `**Catalog:** ${inv.skills} skills, ${inv.agents} public agents + ${inv.internalAgents} internal orchestration agents, ` +
    `${inv.visible} visible slash palette files (${inv.visible - 1} under **\`pn\`** submenu + **\`/pn\`** stub) + ` +
    `${inv.hidden} palette-hidden surgical commands (${inv.commands} command files total), ` +
    `${inv.tools} MCP tools, ${inv.workflows} workflow types, plus \`pn-core://\` resources and prompts.`
  );
}

/** Workflow names in the second cell of the README Workflows table. */
export function parseWorkflowTableRows(readme) {
  const start = readme.indexOf("\n## Workflows");
  if (start === -1) throw new Error("README has no '## Workflows' section");
  const next = readme.indexOf("\n## ", start + 1);
  const section = readme.slice(start, next === -1 ? undefined : next);
  return [...section.matchAll(/^\|[^|\n]*\|\s*`([a-z_]+)`\s*\|/gm)].map((m) => m[1]);
}

export function renderEngineExtras(types, tableRows) {
  const extras = types.filter((t) => !tableRows.includes(t));
  const names = extras.map((t) =>
    WORKFLOW_NOTES[t] ? `\`${t}\` (${WORKFLOW_NOTES[t]})` : `\`${t}\``
  );
  const lead = names.length ? `Also on the engine: ${names.join(", ")}. ` : "";
  return `${lead}Full table and aliases: \`list_workflow_types\`.`;
}

export function renderDashboardSnapshot(date) {
  return `**Last static snapshot: ${date}.** Live mode shows current numbers; the static page shows this date.`;
}

function blockPattern(name) {
  return new RegExp(
    `(<!-- pn:generated:${name} -->\\n)[\\s\\S]*?(\\n<!-- /pn:generated:${name} -->)`
  );
}

/** Replace each named block's body. Throws when a block's markers are missing. */
export function applyBlocks(text, blocks, relPath) {
  let out = text;
  for (const [name, body] of Object.entries(blocks)) {
    const re = blockPattern(name);
    if (!re.test(out)) throw new Error(`${relPath}: markers for pn:generated:${name} not found`);
    out = out.replace(re, (_, open, close) => `${open}\n${body}\n${close}`);
  }
  return out;
}

/** Files with generated blocks, and how to render each block from the repo. */
function targets(repoRoot) {
  const inv = collectInventory(repoRoot);
  const types = listWorkflowTypes(repoRoot);
  const html = readFileSync(join(repoRoot, "docs/dashboard/index.html"), "utf8");
  return [
    {
      rel: "README.md",
      blocks: (text) => ({
        catalog: renderCatalog(inv),
        "engine-extras": renderEngineExtras(types, parseWorkflowTableRows(text)),
      }),
    },
    {
      rel: "docs/dashboard/README.md",
      blocks: () => ({
        "dashboard-snapshot": renderDashboardSnapshot(readDashboardSnapshotDate(html)),
      }),
    },
  ];
}

export function syncDocs(repoRoot = defaultRepoRoot, { check = false } = {}) {
  const stale = [];
  for (const { rel, blocks } of targets(repoRoot)) {
    const path = join(repoRoot, rel);
    const before = readFileSync(path, "utf8");
    const after = applyBlocks(before, blocks(before), rel);
    if (before === after) continue;
    stale.push(rel);
    if (!check) writeFileSync(path, after, "utf8");
  }
  return { stale };
}

function isExecutedDirectly() {
  return Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === import.meta.url;
}

if (isExecutedDirectly()) {
  const check = process.argv.includes("--check");
  const { stale } = syncDocs(defaultRepoRoot, { check });
  if (check && stale.length) {
    console.error(
      `sync-docs: stale generated blocks in ${stale.join(", ")}. Run: npm run sync:docs`
    );
    process.exit(1);
  }
  console.log(
    stale.length && !check
      ? `sync-docs: rewrote ${stale.join(", ")}`
      : "sync-docs: generated blocks current"
  );
}
