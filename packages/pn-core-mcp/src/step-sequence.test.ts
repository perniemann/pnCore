import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  gateRecordIds,
  gateRecordProblems,
  gateRecordProvenanceError,
  intentLatchError,
  probeBinding,
  readGateEntries,
  readServedSteps,
  servedLoopBacks,
  stepSequenceError,
  withLoggedVerdicts,
  type GateLogEntry,
  type ServedStep,
} from "./step-sequence.js";

const dirs: string[] = [];
function tmpFile(lines: unknown[]): string {
  const d = mkdtempSync(join(tmpdir(), "pn-seq-"));
  dirs.push(d);
  const p = join(d, "log.jsonl");
  writeFileSync(p, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n"));
  return p;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const served = (workflowType: string, step: number, nextStep: number | null, done = false) =>
  ({ workflowType, step, nextStep, done }) satisfies ServedStep;

describe("stepSequenceError", () => {
  const base = { workflowType: "design", state: {}, explicitRunId: "r1" };

  it("always allows step 0", () => {
    expect(stepSequenceError({ ...base, step: 0, explicitRunId: undefined, served: [] })).toBe(
      undefined
    );
  });

  it("requires the run_id after step 0", () => {
    expect(stepSequenceError({ ...base, step: 1, explicitRunId: undefined, served: [] })).toMatch(
      /needs state\.run_id/
    );
  });

  it("allows a step the engine served or pointed to, refuses a skip", () => {
    const s = [served("design", 0, 1), served("design", 1, 2)];
    expect(stepSequenceError({ ...base, step: 2, served: s })).toBeUndefined();
    expect(stepSequenceError({ ...base, step: 1, served: s })).toBeUndefined();
    expect(stepSequenceError({ ...base, step: 4, served: s })).toMatch(
      /not reachable.*\[0, 1, 2\]/
    );
  });

  it("refuses a run with nothing served for this workflow type", () => {
    expect(stepSequenceError({ ...base, step: 3, served: [served("full_dev", 0, 1)] })).toMatch(
      /has no served design step/
    );
  });

  it("allows the tournament handoff into full_dev step 5 only after the tournament finished", () => {
    const opts = {
      workflowType: "full_dev",
      step: 5,
      state: { tournamentHandoff: true },
      explicitRunId: "r1",
    };
    expect(
      stepSequenceError({ ...opts, served: [served("implementation_tournament", 6, null, true)] })
    ).toBeUndefined();
    expect(
      stepSequenceError({ ...opts, served: [served("implementation_tournament", 3, 4)] })
    ).toMatch(/not reachable|no served/);
    expect(
      stepSequenceError({
        ...opts,
        state: {},
        served: [served("implementation_tournament", 6, null, true)],
      })
    ).toMatch(/no served full_dev step/);
  });
});

describe("readServedSteps", () => {
  it("keeps this run's well-formed entries and skips the rest", () => {
    const p = tmpFile([
      { runId: "r1", workflowType: "design", step: 0, nextStep: 1, done: false },
      { runId: "r2", workflowType: "design", step: 0, nextStep: 1 },
      { runId: "r1", workflowType: "design", step: 4, done: true },
      { runId: "r1", step: 1 },
      "not json",
      "",
    ]);
    expect(readServedSteps(p, "r1")).toEqual([
      served("design", 0, 1),
      served("design", 4, null, true),
    ]);
    expect(readServedSteps(join(tmpdir(), "pn-seq-missing.jsonl"), "r1")).toEqual([]);
  });
});

describe("gate record provenance (ADR-0033 binding)", () => {
  const record = { verdict: "proceed", go_no_go: "go", gate_id: "g-1", confirmed_at: "t" };
  const bound: GateLogEntry = {
    gate_id: "g-1",
    verdict: "proceed",
    gate_type: "skeptic",
    run_id: "r1",
    workflow_type: "design",
    step: 1,
  };
  const ctx = { workflowType: "design", step: 2, runId: "r1", served: [] as ServedStep[] };
  const log = (...e: GateLogEntry[]) => new Map(e.map((x) => [x.gate_id, x]));
  const strict = { intent: "involved", skepticPassed: record };

  it("is not checked outside strict mode", () => {
    expect(gateRecordProvenanceError({ skepticPassed: record }, new Map(), ctx)).toBeUndefined();
  });

  it("accepts a gate bound to this run, workflow, an earlier step and the right gate type", () => {
    expect(gateRecordProvenanceError(strict, log(bound), ctx)).toBeUndefined();
  });

  it("refuses a gate_id workflow_confirm never issued", () => {
    expect(gateRecordProvenanceError(strict, new Map(), ctx)).toMatch(
      /not issued by workflow_confirm/
    );
  });

  it("refuses a different verdict and a gate logged without one", () => {
    expect(gateRecordProvenanceError(strict, log({ ...bound, verdict: "revise" }), ctx)).toMatch(
      /does not match/
    );
    const noVerdict: GateLogEntry = { ...bound, verdict: undefined };
    expect(gateRecordProvenanceError(strict, log(noVerdict), ctx)).toMatch(/without a verdict/);
  });

  it("refuses an unbound gate, another run, another workflow and a later step", () => {
    const unbound: GateLogEntry = { ...bound, run_id: undefined };
    expect(gateRecordProvenanceError(strict, log(unbound), ctx)).toMatch(/not bound to a run/);
    expect(gateRecordProvenanceError(strict, log({ ...bound, run_id: "r0" }), ctx)).toMatch(
      /issued for run r0/
    );
    expect(
      gateRecordProvenanceError(strict, log({ ...bound, workflow_type: "full_dev" }), ctx)
    ).toMatch(/issued for workflow full_dev/);
    expect(gateRecordProvenanceError(strict, log({ ...bound, step: 3 }), ctx)).toMatch(
      /issued at step 3, after step 2/
    );
  });

  it("matches gate type to key: skeptic keys need a skeptic gate, other keys refuse one", () => {
    expect(gateRecordProvenanceError(strict, log({ ...bound, gate_type: "plan" }), ctx)).toMatch(
      /needs a skeptic gate/
    );
    expect(
      gateRecordProvenanceError({ intent: "involved", reviewComplete: record }, log(bound), ctx)
    ).toMatch(/not a skeptic gate key/);
  });

  it("refuses one gate_id backing two keys, in state or across the run", () => {
    const both = { ...strict, skepticOutputPassed: record };
    expect(gateRecordProvenanceError(both, log(bound), ctx)).toMatch(/same gate_id/);
    const earlier = [{ ...served("design", 2, 3), gateRecords: { skepticPassed: "g-1" } }];
    expect(
      gateRecordProvenanceError({ intent: "involved", skepticOutputPassed: record }, log(bound), {
        ...ctx,
        step: 4,
        served: earlier,
      })
    ).toMatch(/already backed skepticPassed/);
  });

  it("covers every human-gated key, e.g. planConfirmed", () => {
    expect(
      gateRecordProvenanceError({ intent: "involved", planConfirmed: record }, new Map(), ctx)
    ).toMatch(/planConfirmed.gate_id g-1 was not issued/);
    expect(gateRecordIds({ planConfirmed: record, reviewComplete: true })).toEqual({
      planConfirmed: "g-1",
    });
  });

  it("gateRecordProblems reports every unproven key in every mode (ADR-0034)", () => {
    const state = { skepticPassed: record, reviewComplete: { ...record, gate_id: "g-9" } };
    expect(gateRecordProblems(state, log(bound), ctx)).toEqual({
      reviewComplete: expect.stringMatching(/not issued by workflow_confirm/),
    });
    expect(gateRecordProvenanceError(state, log(bound), ctx)).toBeUndefined();
  });

  it("refuses the gate that already sent the run back from this step", () => {
    const out: GateLogEntry = { ...bound, verdict: "revise", step: 4 };
    const state = {
      intent: "involved",
      skepticOutputPassed: { ...record, verdict: "revise" },
    };
    const loop = { ...served("design", 4, 3), gateRecords: { skepticOutputPassed: "g-1" } };
    const at4 = { ...ctx, step: 4 };
    expect(gateRecordProvenanceError(state, log(out), at4)).toBeUndefined();
    expect(gateRecordProvenanceError(state, log(out), { ...at4, served: [loop] })).toMatch(
      /already sent this run back from step 4/
    );
    // The plan gate travels with the state through the loop and stays valid.
    const plan = { ...served("design", 4, 3), gateRecords: { skepticPassed: "g-1" } };
    expect(
      gateRecordProvenanceError(strict, log(bound), { ...at4, served: [plan] })
    ).toBeUndefined();
  });

  it("withLoggedVerdicts: the logged verdict replaces the written one", () => {
    const revise = log({ ...bound, verdict: "revise" });
    const state = { skepticPassed: record, reviewComplete: true };
    expect(withLoggedVerdicts(state, revise)).toEqual({
      skepticPassed: { ...record, verdict: "revise" },
      reviewComplete: true,
    });
    expect(withLoggedVerdicts(state, log(bound))).toBe(state);
    expect(withLoggedVerdicts(state, new Map())).toBe(state);
  });

  it("readGateEntries keeps the binding fields", () => {
    const p = tmpFile([
      { gate_id: "g-1", verdict: "proceed", run_id: "r1", workflow_type: "design", step: 1 },
      { gate_id: "g-2" },
      { outcome: "approved" },
      "{bad",
      "",
    ]);
    const m = readGateEntries(p);
    expect(m.get("g-1")).toEqual({
      gate_id: "g-1",
      verdict: "proceed",
      run_id: "r1",
      workflow_type: "design",
      step: 1,
    });
    expect(m.get("g-2")).toEqual({ gate_id: "g-2" });
    expect(m.size).toBe(2);
    expect(readGateEntries(join(tmpdir(), "pn-seq-missing-gate.jsonl")).size).toBe(0);
  });
});

describe("readServedSteps ADR-0033 fields", () => {
  it("reads ts, phase, intent and string gate record ids", () => {
    const p = tmpFile([
      {
        runId: "r1",
        workflowType: "full_dev",
        step: 3,
        nextStep: 3,
        ts: "2026-12-17T00:00:00Z",
        workflowPhase: "probe",
        intent: "involved",
        gateRecords: { skepticPassed: "g-1", bad: 4 },
      },
      { runId: "r1", workflowType: "full_dev", step: 4, nextStep: 5, gateRecords: ["g-2"] },
    ]);
    expect(readServedSteps(p, "r1")).toEqual([
      {
        workflowType: "full_dev",
        step: 3,
        nextStep: 3,
        done: false,
        ts: "2026-12-17T00:00:00Z",
        workflowPhase: "probe",
        intent: "involved",
        gateRecords: { skepticPassed: "g-1" },
      },
      { workflowType: "full_dev", step: 4, nextStep: 5, done: false },
    ]);
  });
});

describe("intent latch (ADR-0033)", () => {
  const involved = [{ ...served("design", 1, 2), intent: "involved" }];

  it("refuses a later step that drops intent involved", () => {
    expect(intentLatchError({}, involved, 2)).toMatch(/latches strict gate records/);
    expect(intentLatchError({ intent: "full_auto" }, involved, 2)).toMatch(/latches/);
  });

  it("passes when intent stays involved, the run never was, or at step 0", () => {
    expect(intentLatchError({ intent: "involved" }, involved, 2)).toBeUndefined();
    expect(intentLatchError({}, [served("design", 1, 2)], 2)).toBeUndefined();
    expect(intentLatchError({}, involved, 0)).toBeUndefined();
  });
});

describe("engine-owned loop counts (ADR-0033)", () => {
  it("counts only loop-backs served at this step for this workflow", () => {
    const log = [
      served("design", 3, 4),
      served("design", 4, 3),
      served("design", 3, 4),
      served("design", 4, 3),
      served("design", 4, 5),
      served("full_dev", 4, 3),
    ];
    expect(servedLoopBacks(log, "design", 4)).toBe(2);
    expect(servedLoopBacks(log, "design", 3)).toBe(0);
  });
});

describe("probe binding (ADR-0033)", () => {
  const t0 = Date.parse("2026-12-17T00:00:00Z");
  const probeServed: ServedStep = {
    ...served("full_dev", 3, 3),
    workflowPhase: "probe",
    ts: new Date(t0).toISOString(),
  };
  const result = { verdict: "go", target: "t", stopRule: "s", minutes: 1, evidence: "e" };
  const base = { workflowType: "full_dev", step: 3, probeStep: 3 };

  it("ignores other steps and runs without a probe", () => {
    expect(probeBinding({ ...base, step: 4, state: {}, served: [] })).toBeNull();
    expect(probeBinding({ ...base, state: {}, served: [] })).toBeNull();
  });

  it("refuses a probeResult the engine never served a probe for", () => {
    const r = probeBinding({ ...base, state: { probe: true, probeResult: result }, served: [] });
    expect(r).toEqual({ error: expect.stringMatching(/without a served probe phase/) });
  });

  it("refuses dropping an open probe", () => {
    const r = probeBinding({ ...base, state: { probe: false }, served: [probeServed] });
    expect(r).toEqual({ error: expect.stringMatching(/no answer yet/) });
  });

  it("measures minutes from the served probe phase, not the model's number", () => {
    const r = probeBinding({
      ...base,
      state: { probe: true, probeResult: result },
      served: [probeServed],
      now: t0 + 40 * 60_000,
    });
    expect(r).toEqual({ minutes: 40 });
  });

  it("refuses a served probe with no timestamp", () => {
    const { ts: _ts, ...noTs } = probeServed;
    void _ts;
    const r = probeBinding({
      ...base,
      state: { probe: true, probeResult: result },
      served: [noTs],
    });
    expect(r).toEqual({ error: expect.stringMatching(/no timestamp/) });
  });

  it("ends the probe at the first entry served after it", () => {
    const answered = { ...served("full_dev", 3, 4), ts: new Date(t0 + 12 * 60_000).toISOString() };
    const r = probeBinding({
      ...base,
      state: { probe: true, probeResult: result },
      served: [probeServed, answered],
      now: t0 + 99 * 60_000,
    });
    expect(r).toEqual({ minutes: 12 });
  });
});
