import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { MODEL_ID_PATTERN, MODEL_REGISTRY, findModel, modelIdProblem } from "./model-registry.js";
import { HARNESS_MODEL_CATALOG, MODEL_TIERS, TIER_META } from "./model-tiers.js";
import {
  MODEL_TABLE_END,
  MODEL_TABLE_START,
  renderHarnessModelTable,
  replaceModelTable,
} from "./model-table.js";

const here = dirname(fileURLToPath(import.meta.url));
const ids = (s: string) => [...s.matchAll(MODEL_ID_PATTERN)].map((m) => m[0]);

describe("model registry (WR-24)", () => {
  it("has unique ids, and every current entry names a source and a check date", () => {
    const seen = new Set<string>();
    for (const e of MODEL_REGISTRY) {
      expect(seen.has(e.id)).toBe(false);
      seen.add(e.id);
      if (e.status === "current") {
        expect(e.sourceUrl).toMatch(/^https:\/\//);
        expect(e.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
  });

  it("declares every vendor id the tier rows name; Claude Code, Codex and Pi rows use none deprecated", () => {
    for (const tier of MODEL_TIERS) {
      for (const id of ids(`${TIER_META[tier].exemplar} ${TIER_META[tier].alternates.join(" ")}`)) {
        expect(modelIdProblem(id)).toBeUndefined();
      }
      for (const h of ["claude_code", "codex", "pi"] as const) {
        const row = HARNESS_MODEL_CATALOG[h][tier];
        for (const id of ids(`${row.model} ${row.alternates.join(" ")}`)) {
          expect(modelIdProblem(id)).toBeUndefined();
          expect(findModel(id)?.status).not.toBe("deprecated");
        }
      }
    }
  });

  it("refuses unknown, retired and wrong-kind ids", () => {
    expect(modelIdProblem("gpt-99-imaginary")).toMatch(/unknown model id/);
    expect(modelIdProblem("veo-3.1-generate-001", "image")).toMatch(/kind video, not image/);
    expect(modelIdProblem("veo-3.1-generate-001", "video")).toBeUndefined();
  });
});

describe("generated model table", () => {
  it("subagent-routing.md matches HARNESS_MODEL_CATALOG (run npm run sync:model-tables)", () => {
    const doc = readFileSync(
      join(here, "..", "content", "reference", "subagent-routing.md"),
      "utf8"
    );
    const a = doc.indexOf(MODEL_TABLE_START);
    const b = doc.indexOf(MODEL_TABLE_END);
    expect(a).toBeGreaterThan(-1);
    expect(doc.slice(a, b + MODEL_TABLE_END.length)).toBe(renderHarnessModelTable());
  });

  it("replaceModelTable rewrites the marked block and refuses a doc without markers", () => {
    expect(replaceModelTable("no markers here")).toBeUndefined();
    const doc = `intro\n${MODEL_TABLE_START}\nstale\n${MODEL_TABLE_END}\noutro`;
    expect(replaceModelTable(doc)).toBe(`intro\n${renderHarnessModelTable()}\noutro`);
  });
});
