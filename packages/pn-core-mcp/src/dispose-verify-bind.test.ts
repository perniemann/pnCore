import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, unlinkSync } from "fs";
import {
  applyTournamentDisposeVerify,
  computedObjectiveGateResults,
} from "./dispose-verify-bind.js";
import { appendRunEvent, newAttestationId, type GateReport } from "./verify-attest.js";

const eventsPath = ".pncore/test-bind-events.jsonl";

function report(over: Partial<GateReport> = {}): GateReport {
  return {
    kind: "verify",
    run_id: "run-t",
    argv: ["npm", "test"],
    cwd: ".",
    exitCode: 0,
    timedOut: false,
    stdoutTail: "",
    stderrTail: "",
    startedAt: "2026-08-20T00:00:00.000Z",
    finishedAt: "2026-08-20T00:00:01.000Z",
    attestationId: newAttestationId(),
    sandbox: { backend: "unavailable", jailed: false },
    ...over,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  if (existsSync(eventsPath)) unlinkSync(eventsPath);
});

describe("applyTournamentDisposeVerify", () => {
  it("skips when the flag is off", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "0");
    expect(applyTournamentDisposeVerify({})).toEqual({ skipped: true });
  });

  it("requires attestation ids when the flag is on", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    const r = applyTournamentDisposeVerify({
      objectiveGateResults: [{ candidate_id: "path-a", passed: true }],
    });
    expect(r).toHaveProperty("error");
  });

  it("computes survivors from attested exit codes and ignores agent passed", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    vi.stubEnv("PNCORE_RUN_EVENTS_PATH", eventsPath);
    const green = report({ candidate_id: "path-a", exitCode: 0 });
    const red = report({ candidate_id: "path-b", exitCode: 1 });
    appendRunEvent(green, eventsPath);
    appendRunEvent(red, eventsPath);
    const r = applyTournamentDisposeVerify({
      candidates: [{ id: "path-a" }, { id: "path-b" }],
      verifyAttestationIds: [green.attestationId, red.attestationId],
      objectiveGateResults: [
        { candidate_id: "path-a", passed: false },
        { candidate_id: "path-b", passed: true, attestationId: red.attestationId },
      ],
    });
    expect(r).toMatchObject({ skipped: false, survivors: ["path-a"] });
    if ("survivors" in r) {
      expect(r.acceptance.phasesPassed).toBe(true);
      expect(r.acceptance.accepted).toBe(true);
      expect(computedObjectiveGateResults(r.reports)[0]?.passed).toBe(true);
      expect(computedObjectiveGateResults(r.reports)[1]?.passed).toBe(false);
    }
  });

  it("rejects an attestation from another run", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    vi.stubEnv("PNCORE_RUN_EVENTS_PATH", eventsPath);
    const other = report({ candidate_id: "path-a", run_id: "run-other" });
    appendRunEvent(other, eventsPath);
    const r = applyTournamentDisposeVerify({
      run_id: "run-t",
      verifyAttestationIds: [other.attestationId],
    });
    expect(r).toMatchObject({ error: expect.stringMatching(/belongs to run run-other/) });
  });

  it("a red report for a candidate outranks a later green retry", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    vi.stubEnv("PNCORE_RUN_EVENTS_PATH", eventsPath);
    const red = report({ candidate_id: "path-a", exitCode: 1 });
    const green = report({ candidate_id: "path-a", exitCode: 0 });
    appendRunEvent(red, eventsPath);
    appendRunEvent(green, eventsPath);
    const r = applyTournamentDisposeVerify({
      run_id: "run-t",
      verifyAttestationIds: [red.attestationId, green.attestationId],
    });
    expect(r).toMatchObject({ skipped: false, survivors: [] });
    if ("survivors" in r) {
      expect(r.acceptance.accepted).toBe(false);
      expect(r.acceptance.humanEarned).toBe(false);
    }
  });

  it("an unlisted red for a candidate of this run kills it (ADR-0035)", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    vi.stubEnv("PNCORE_RUN_EVENTS_PATH", eventsPath);
    const hidden = report({ candidate_id: "path-a", exitCode: 1 });
    const green = report({ candidate_id: "path-a", exitCode: 0 });
    const otherRun = report({ run_id: "run-x", candidate_id: "path-b", exitCode: 1 });
    const greenB = report({ candidate_id: "path-b", exitCode: 0 });
    for (const r of [hidden, green, otherRun, greenB]) appendRunEvent(r, eventsPath);
    const r = applyTournamentDisposeVerify({
      run_id: "run-t",
      candidates: [{ id: "path-a" }, { id: "path-b" }],
      verifyAttestationIds: [green.attestationId, greenB.attestationId],
    });
    if ("error" in r || r.skipped) throw new Error("unexpected");
    expect(r.survivors).toEqual(["path-b"]);
  });

  it("errors on unknown attestation and missing candidate report", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    vi.stubEnv("PNCORE_RUN_EVENTS_PATH", eventsPath);
    expect(applyTournamentDisposeVerify({ verifyAttestationIds: ["missing"] })).toHaveProperty(
      "error"
    );
    const green = report({ candidate_id: "path-a" });
    appendRunEvent(green, eventsPath);
    const r = applyTournamentDisposeVerify({
      candidates: [{ id: "path-a" }, { id: "path-b" }],
      verifyAttestationIds: [green.attestationId],
    });
    expect(r).toHaveProperty("error");
    expect(String((r as { error: string }).error)).toContain("path-b");
  });

  it("reads attestation ids from objectiveGateResults when the array is omitted", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    vi.stubEnv("PNCORE_RUN_EVENTS_PATH", eventsPath);
    const green = report({ candidate_id: "path-a", exitCode: 0 });
    appendRunEvent(green, eventsPath);
    const r = applyTournamentDisposeVerify({
      objectiveGateResults: [
        { candidate_id: "path-a", passed: false, attestationId: green.attestationId },
      ],
    });
    expect(r).toMatchObject({ skipped: false, survivors: ["path-a"] });
  });

  it("returns accepted false with phasesPassed when all red", () => {
    vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
    vi.stubEnv("PNCORE_RUN_EVENTS_PATH", eventsPath);
    const red = report({ candidate_id: "path-a", exitCode: 1 });
    appendRunEvent(red, eventsPath);
    const r = applyTournamentDisposeVerify({
      verifyAttestationIds: [red.attestationId],
    });
    expect(r).toMatchObject({
      skipped: false,
      survivors: [],
      acceptance: { phasesPassed: true, accepted: false },
    });
  });
});
