import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { getWorkflowStep } from "./workflows.js";
import { fullDevAcceptance } from "./delivery-acceptance.js";
import {
  appendRunEvent,
  newAttestationId,
  readRunEvents,
  type GateReport,
} from "./verify-attest.js";
import { handleWorkflowStep } from "./tools/handlers.js";
import { treeSubjects, type TreeSubject } from "./tree-subject.js";

const TREE: TreeSubject = { headSha: "a".repeat(40), treeDigest: "1".repeat(64) };
const OLD_TREE: TreeSubject = { headSha: "a".repeat(40), treeDigest: "0".repeat(64) };

const events = ".pncore/test-delivery-events.jsonl";
const runLog = ".pncore/test-delivery-runs.jsonl";

/** ADR-0025: step 6 is reachable only after the engine pointed to it for this run. */
function seedServedThroughStep5(runId: string): void {
  mkdirSync(".pncore", { recursive: true });
  writeFileSync(
    runLog,
    JSON.stringify({ runId, workflowType: "full_dev", step: 5, nextStep: 6, done: false }) + "\n"
  );
}
const gate = (go: "go" | "no_go" = "go") => ({
  verdict: go === "go" ? "proceed" : "revise",
  go_no_go: go,
  gate_id: `g-${go}`,
  confirmed_at: "2026-10-22T10:00:00.000Z",
});

function attest(over: Partial<GateReport> = {}): string {
  const attestationId = newAttestationId();
  appendRunEvent({
    kind: "verify",
    run_id: "run-ledger",
    commandId: "npm_test",
    argv: ["npm", "test"],
    cwd: ".",
    subject: TREE,
    exitCode: 0,
    timedOut: false,
    stdoutTail: "",
    stderrTail: "",
    startedAt: "2026-10-22T10:00:00.000Z",
    finishedAt: "2026-10-22T10:00:01.000Z",
    attestationId,
    sandbox: { backend: "unavailable", jailed: false },
    ...over,
  });
  return attestationId;
}

describe("full_dev step 6 delivery ledger and acceptance", () => {
  beforeEach(() => {
    rmSync(events, { force: true });
    vi.stubEnv("PNCORE_RUN_EVENTS_PATH", events);
    vi.stubEnv("PNCORE_RUN_LOG", runLog);
    seedServedThroughStep5("run-ledger");
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "0");
    vi.stubEnv("PNCORE_STRICT_SKEPTIC_GATES", "0");
    // The delivered tree is pinned: parallel test files write into the repository.
    vi.spyOn(treeSubjects, "resolve").mockReturnValue(TREE);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(events, { force: true });
    rmSync(runLog, { force: true });
  });

  it("default features: acceptance is unearned and the instruction asks for a scoped ledger", () => {
    const r = getWorkflowStep("full_dev", 6, { reviewComplete: true, skepticOutputPassed: true });
    if ("error" in r) throw new Error(r.error);
    expect(r.acceptance).toBe("unearned");
    expect(r.done).toBe(true);
    for (const key of [
      "accepted[]",
      "implementedUnaccepted[]",
      "open[]",
      "remainingGates[]",
      "evidenceReuse[]",
      "nextAction",
      "'source'",
      "'static'",
      "'runtime'",
      "'product'",
    ]) {
      expect(r.instruction).toContain(key);
    }
  });

  it("default features: the handler writes no acceptance event", async () => {
    const res = await handleWorkflowStep({
      workflowType: "full_dev",
      step: 6,
      state: { run_id: "run-ledger", reviewComplete: true, skepticOutputPassed: true },
    });
    const body = JSON.parse(res.content[0].text) as { acceptance: unknown };
    expect(body.acceptance).toBe("unearned");
    const read = readRunEvents("run-ledger", { path: events, kinds: ["acceptance"] });
    expect("events" in read && read.events).toEqual([]);
  });

  it("strictSkepticGates only: computed, human earned from proven gates, verify unavailable, scope source", () => {
    vi.stubEnv("PNCORE_STRICT_SKEPTIC_GATES", "1");
    const a = fullDevAcceptance({ reviewComplete: gate(), skepticOutputPassed: gate() }, {});
    expect(a).toMatchObject({
      phasesPassed: true,
      humanEarned: true,
      verifyEarned: false,
      accepted: false,
      scope: "source",
    });
    expect(a !== "unearned" && a.reasons).toEqual(
      expect.arrayContaining(["verify_unavailable", "verify_not_earned"])
    );
  });

  it("disposeVerify on, gates never issued by workflow_confirm: verify is earned, acceptance is not", async () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    const id = attest();
    const res = await handleWorkflowStep({
      workflowType: "full_dev",
      step: 6,
      state: {
        run_id: "run-ledger",
        reviewComplete: gate(),
        skepticOutputPassed: gate(),
        verifyAttestationIds: [id],
      },
    });
    const body = JSON.parse(res.content[0].text) as { acceptance: Record<string, unknown> };
    expect(body.acceptance).toMatchObject({
      accepted: false,
      humanEarned: false,
      verifyEarned: true,
      scope: "static",
    });
    expect(body.acceptance.reasons).toEqual(
      expect.arrayContaining([
        "reviewComplete_gate_unverified:g-go",
        "skepticOutputPassed_gate_unverified:g-go",
      ])
    );
    const read = readRunEvents("run-ledger", { path: events, kinds: ["acceptance"] });
    expect("events" in read && read.events).toEqual([
      expect.objectContaining({ kind: "acceptance", accepted: false, scope: "static", step: 6 }),
    ]);
  });

  it("disposeVerify on: failed, unknown, and foreign attestations keep scope at source with reasons", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    const failed = attest({ exitCode: 1, failureClass: "missing_input" });
    const foreign = attest({ run_id: "run-other" });
    const a = fullDevAcceptance({
      run_id: "run-ledger",
      reviewComplete: gate(),
      skepticOutputPassed: gate(),
      verifyAttestationIds: [failed, "nope", foreign],
    });
    expect(a).toMatchObject({ accepted: false, verifyEarned: false, scope: "source" });
    expect(a !== "unearned" && a.reasons).toEqual(
      expect.arrayContaining([
        `verify_failed:${failed}:missing_input`,
        "unknown_attestation:nope",
        `attestation_run_mismatch:${foreign}`,
      ])
    );
  });

  it("disposeVerify on: a passing attestation without the run's own run_id earns nothing", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    const other = attest({ run_id: "some-other-run" });
    const state = {
      reviewComplete: gate(),
      skepticOutputPassed: gate(),
      verifyAttestationIds: [other],
    };
    const missing = fullDevAcceptance(state);
    expect(missing).toMatchObject({ accepted: false, verifyEarned: false, scope: "source" });
    expect(missing !== "unearned" && missing.reasons).toContain("run_id_missing");
    const padded = fullDevAcceptance({ ...state, run_id: " some-other-run " }, {});
    // No gate check on record is not a passed gate check.
    expect(fullDevAcceptance({ ...state, run_id: "some-other-run" })).toMatchObject({
      accepted: false,
      humanEarned: false,
    });
    expect(padded).toMatchObject({ accepted: true, verifyEarned: true, scope: "static" });
  });

  it("disposeVerify on: no attestations, bare or missing gates, and no_go are not accepted", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    const a = fullDevAcceptance({ reviewComplete: true });
    expect(a).toMatchObject({ accepted: false, phasesPassed: false, humanEarned: false });
    expect(a !== "unearned" && a.reasons).toEqual(
      expect.arrayContaining([
        "reviewComplete_not_structured",
        "skepticOutputPassed_missing",
        "run_id_missing",
      ])
    );
    const none = fullDevAcceptance({ run_id: "run-ledger" });
    expect(none !== "unearned" && none.reasons).toContain("no_verify_attestations");
    const noGo = fullDevAcceptance({ reviewComplete: gate("no_go"), skepticOutputPassed: gate() });
    expect(noGo !== "unearned" && noGo.reasons).toContain("reviewComplete_no_go");
    const softened = fullDevAcceptance(
      { reviewComplete: { ...gate("no_go"), go_no_go: "go" }, skepticOutputPassed: gate() },
      {}
    );
    expect(softened).toMatchObject({ phasesPassed: false, humanEarned: false });
  });

  describe("ADR-0035: the run's whole record on the delivered tree decides", () => {
    const base = { run_id: "run-ledger", reviewComplete: gate(), skepticOutputPassed: gate() };
    const verify = (state: Record<string, unknown>) => {
      vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
      const a = fullDevAcceptance({ ...base, ...state }, {});
      if (a === "unearned") throw new Error("unexpected unearned");
      return a;
    };

    it("an unlisted red on the delivered tree fails a listed green", () => {
      const red = attest({ exitCode: 1, failureClass: "behavioral" });
      const green = attest();
      const a = verify({ verifyAttestationIds: [green] });
      expect(a).toMatchObject({ verifyEarned: false, accepted: false, scope: "source" });
      expect(a.reasons).toContain(`verify_failed:${red}:behavioral`);
    });

    it("a red on an earlier tree does not block a green on the delivered tree", () => {
      attest({ exitCode: 1, subject: OLD_TREE });
      const green = attest();
      expect(verify({ verifyAttestationIds: [green] })).toMatchObject({
        verifyEarned: true,
        accepted: true,
        scope: "static",
      });
    });

    it("a red retry on the delivered tree outranks an earlier green on it", () => {
      attest();
      const red = attest({ exitCode: 1 });
      expect(verify({}).reasons).toContain(`verify_failed:${red}:behavioral`);
    });

    it("a red filed under another run_id on the same tree still counts", () => {
      const hidden = attest({ run_id: "throwaway", exitCode: 1 });
      const green = attest();
      const a = verify({ verifyAttestationIds: [green] });
      expect(a.verifyEarned).toBe(false);
      expect(a.reasons).toContain(`verify_failed:${hidden}:behavioral`);
    });

    it("a green only on an earlier tree is stale", () => {
      const old = attest({ subject: OLD_TREE });
      const a = verify({ verifyAttestationIds: [old] });
      expect(a.verifyEarned).toBe(false);
      expect(a.reasons).toContain("stale_attestation:npm_test");
    });

    it("a report without a tree is stale", () => {
      attest({ subject: undefined });
      expect(verify({}).reasons).toContain("stale_attestation:npm_test");
    });

    it("a green that changed its own tree proves nothing", () => {
      const mutated = attest({ treeChanged: true });
      expect(verify({}).reasons).toContain(`tree_changed_during_verify:${mutated}`);
    });

    it("a detected test command is required: a green lint alone earns nothing", () => {
      attest({ commandId: "npm_validate", argv: ["npm", "run", "validate"] });
      const a = verify({});
      expect(a.verifyEarned).toBe(false);
      expect(a.reasons.some((r) => r.startsWith("required_command_missing:"))).toBe(true);
      attest();
      expect(verify({}).verifyEarned).toBe(true);
    });

    it("no readable tree at acceptance time earns nothing", () => {
      attest();
      vi.mocked(treeSubjects.resolve).mockReturnValue(null);
      expect(verify({}).reasons).toContain("tree_unavailable:npm_test");
    });
  });

  it("step 0 and step 5 carry the relevance guidance; review stays a hard gate", () => {
    const s0 = getWorkflowStep("full_dev", 0, {});
    const s5 = getWorkflowStep("full_dev", 5, { specialistsComplete: true });
    if ("error" in s0 || "error" in s5) throw new Error("unexpected error");
    expect(s0.instruction).toContain("do not re-ask a decision already recorded");
    expect(s5.instruction).toContain("Independent review and integration remain hard gates");
    expect(s5.gate).toBe("human");
    const involved = getWorkflowStep("full_dev", 5, {
      specialistsComplete: true,
      intent: "involved",
    });
    if ("error" in involved) throw new Error(involved.error);
    expect(involved.instruction).toContain("relevance filtering never skips them");
  });
});
