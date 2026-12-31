import { describe, expect, it } from "vitest";
import { approvalBindingError, approvalDigest, approvedDigests } from "./approval-digest.js";
import type { GateLogEntry, ServedStep } from "./step-sequence.js";

describe("approvedDigests", () => {
  it("hashes each value independent of key order and rejects empty or oversized input", () => {
    expect(approvedDigests(undefined)).toBeUndefined();
    expect(approvedDigests({})).toBeUndefined();
    const a = approvedDigests({ plan: { b: 1, a: [1, 2] } }) as Record<string, string>;
    const b = approvedDigests({ plan: { a: [1, 2], b: 1 } }) as Record<string, string>;
    expect(a.plan).toBe(b.plan);
    expect(a.plan).toBe(approvalDigest({ a: [1, 2], b: 1 }));
    expect(approvedDigests({ plan: null })).toHaveProperty("error");
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i]));
    expect(approvedDigests(nine)).toHaveProperty("error");
  });
});

describe("approvalBindingError", () => {
  const entry = (gate_id: string, over: Partial<GateLogEntry>): [string, GateLogEntry] => [
    gate_id,
    {
      gate_id,
      verdict: "proceed",
      gate_type: "skeptic",
      run_id: "R",
      workflow_type: "design",
      step: 1,
      approved: { plan: approvalDigest("p1") },
      ...over,
    },
  ];
  const served = (gateId: string): ServedStep => ({
    workflowType: "design",
    step: 2,
    nextStep: 3,
    done: false,
    gateRecords: { skepticPassed: gateId },
  });
  const check = (
    entries: Array<[string, GateLogEntry]>,
    state: Record<string, unknown>,
    s: ServedStep[] = [],
    step = 3
  ) =>
    approvalBindingError({
      workflowType: "design",
      step,
      runId: "R",
      state,
      entries: new Map(entries),
      served: s,
    });

  it("ignores gates of other runs, other types, revise verdicts and the gate's own step", () => {
    const changed = { plan: "p2" };
    expect(check([entry("g", { run_id: "X" })], changed, [served("g")])).toBeUndefined();
    expect(
      check([entry("g", { workflow_type: "full_dev" })], changed, [served("g")])
    ).toBeUndefined();
    expect(check([entry("g", { verdict: "revise" })], changed, [served("g")])).toBeUndefined();
    expect(check([entry("g", {})], changed, [served("g")], 1)).toBeUndefined();
    expect(check([entry("g", {})], changed, [served("g")])).toMatch(/state\.plan differs/);
    expect(check([entry("g", {})], { plan: "p1" }, [served("g")])).toBeUndefined();
    // No run id, nothing to bind.
    expect(
      approvalBindingError({
        workflowType: "design",
        step: 3,
        runId: undefined,
        state: changed,
        entries: new Map([entry("g", {})]),
        served: [served("g")],
      })
    ).toBeUndefined();
  });

  it("skips other workflow types in the run log, absent keys, undeclared types and unlogged gates", () => {
    const other: ServedStep = { ...served("g"), workflowType: "full_dev" };
    expect(check([entry("g", {})], { plan: "p2" }, [other])).toBeUndefined();
    expect(check([entry("g", {})], {}, [served("g")])).toBeUndefined();
    const strict = { intent: "involved" };
    const rec = (id: string) => ({ verdict: "proceed", gate_id: id, confirmed_at: "t" });
    expect(check([], { ...strict, skepticPassed: rec("nope") })).toBeUndefined();
    expect(
      approvalBindingError({
        workflowType: "full_dev",
        step: 3,
        runId: "R",
        state: { ...strict, skepticPassed: rec("g") },
        entries: new Map([entry("g", { workflow_type: "full_dev", approved: undefined })]),
        served: [],
      })
    ).toBeUndefined();
  });
});
