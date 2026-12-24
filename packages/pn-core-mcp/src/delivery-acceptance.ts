/**
 * Server-earned acceptance for full_dev step 6 (delivery ledger).
 *
 * Computed only when an attestation feature is on (disposeVerify or strictSkepticGates).
 * With both off the server has nothing it could have earned acceptance from, so it returns
 * "unearned" and writes no acceptance event, instead of marking every default run not_accepted.
 */

import { computeAcceptance, type Acceptance, type AcceptanceScope } from "./acceptance.js";
import { disposeVerifyEnabled, strictSkepticGatesEnabled } from "./features.js";
import { isNoGoRecord, isSkepticGateRecord } from "./skeptic-gate-state.js";
import { getCatalogEntry, VERIFY_CATALOG } from "./verify-catalog.js";
import {
  gatePassed,
  readAllVerifyReports,
  TEST_COMMAND_IDS,
  verifyCommandKey,
  type GateReport,
} from "./verify-attest.js";
import { sameTree, treeSubjects, type TreeSubject } from "./tree-subject.js";

const DELIVERY_GATES = ["reviewComplete", "skepticOutputPassed"] as const;

/**
 * `gateProblems` maps a gate key to why its record is not proven by the gate log (ADR-0034). The
 * handler computes it; without it nothing was checked, so no gate counts as human earned.
 * `humanEarned` means both gates are bound to a logged workflow_confirm prompt. It does not prove
 * that a person answered it.
 */
export function fullDevAcceptance(
  state: Record<string, unknown>,
  gateProblems?: Readonly<Record<string, string>>
): Acceptance | "unearned" {
  const verifyOn = disposeVerifyEnabled();
  if (!verifyOn && !strictSkepticGatesEnabled()) return "unearned";

  const reasons: string[] = [];
  let phasesPassed = true;
  let humanEarned = true;
  for (const key of DELIVERY_GATES) {
    const val = state[key];
    if (!val) {
      phasesPassed = false;
      humanEarned = false;
      reasons.push(`${key}_missing`);
      continue;
    }
    if (!isSkepticGateRecord(val)) {
      humanEarned = false;
      reasons.push(`${key}_not_structured`);
      continue;
    }
    if (isNoGoRecord(val)) {
      phasesPassed = false;
      humanEarned = false;
      reasons.push(`${key}_no_go`);
    }
    if (!gateProblems || gateProblems[key]) {
      humanEarned = false;
      reasons.push(`${key}_gate_unverified:${val.gate_id}`);
    }
  }

  let verifyEarned = false;
  if (!verifyOn) {
    reasons.push("verify_unavailable");
  } else {
    const scored = scoreRunVerify(state);
    verifyEarned = scored.earned;
    reasons.push(...scored.reasons);
  }

  const scope: AcceptanceScope = verifyEarned ? "static" : "source";
  return computeAcceptance({ phasesPassed, verifyEarned, humanEarned, reasons, scope });
}

function commandLabel(r: GateReport): string {
  return r.commandId ?? r.argv.join(" ");
}

/**
 * Verify evidence for one run (ADR-0035, scoring rule b of the 2026-12-12 war room).
 *
 * The run's whole record counts, not the ids the model lists: `verifyAttestationIds` only has to
 * name reports that exist and belong to the run. Reports are grouped per command and directory.
 * For each group the reports on the delivered tree decide: a red on that tree outranks a green
 * retry, and the red counts whichever run_id it was filed under. A group with no green from this
 * run on the delivered tree is stale. Where a test command is detected for a directory, one must
 * be green there.
 */
export function scoreRunVerify(state: Record<string, unknown>): {
  earned: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  const runId = typeof state.run_id === "string" ? state.run_id.trim() : "";
  if (!runId) return { earned: false, reasons: ["run_id_missing"] };

  const all = readAllVerifyReports();
  const runReports = all.filter((r) => r.run_id === runId);
  let ok = true;

  const listed = Array.isArray(state.verifyAttestationIds)
    ? state.verifyAttestationIds.filter(
        (x): x is string => typeof x === "string" && x.trim() !== ""
      )
    : [];
  for (const id of listed) {
    const report = all.find((r) => r.attestationId === id);
    if (!report) {
      ok = false;
      reasons.push(`unknown_attestation:${id}`);
    } else if (report.run_id !== runId) {
      ok = false;
      reasons.push(`attestation_run_mismatch:${id}`);
    }
  }
  if (runReports.length === 0)
    return { earned: false, reasons: [...reasons, "no_verify_attestations"] };

  const finalTrees = new Map<string, TreeSubject | null>();
  const finalTree = (cwd: string) => {
    if (!finalTrees.has(cwd)) finalTrees.set(cwd, treeSubjects.resolve(cwd));
    return finalTrees.get(cwd) ?? null;
  };

  const groups = new Map<string, GateReport[]>();
  for (const r of runReports) {
    const key = verifyCommandKey(r);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }

  const greenCommands = new Map<string, Set<string>>();
  for (const [key, reports] of groups) {
    const sample = reports[0]!;
    const label = commandLabel(sample);
    const tree = finalTree(sample.cwd);
    if (!tree) {
      ok = false;
      reasons.push(`tree_unavailable:${label}`);
      continue;
    }
    const onTree = all.filter((r) => verifyCommandKey(r) === key && sameTree(r.subject, tree));
    const red = onTree.find((r) => !gatePassed(r));
    if (red) {
      ok = false;
      reasons.push(`verify_failed:${red.attestationId}:${red.failureClass ?? "behavioral"}`);
      continue;
    }
    const green = onTree.find((r) => r.run_id === runId && gatePassed(r) && r.treeChanged !== true);
    if (!green) {
      ok = false;
      const mutated = reports.find((r) => r.treeChanged === true && gatePassed(r));
      reasons.push(
        mutated
          ? `tree_changed_during_verify:${mutated.attestationId}`
          : `stale_attestation:${label}`
      );
      continue;
    }
    if (green.commandId) {
      greenCommands.set(
        sample.cwd,
        (greenCommands.get(sample.cwd) ?? new Set()).add(green.commandId)
      );
    }
  }

  for (const cwd of new Set(runReports.map((r) => r.cwd))) {
    const detected = TEST_COMMAND_IDS.filter((id) => {
      const entry = getCatalogEntry(id);
      return entry !== undefined && safeDetect(entry, cwd);
    });
    if (detected.length === 0) continue;
    const greens = greenCommands.get(cwd) ?? new Set();
    if (!detected.some((id) => greens.has(id))) {
      ok = false;
      reasons.push(`required_command_missing:${detected.join("|")}`);
    }
  }

  return { earned: ok, reasons };
}

function safeDetect(entry: (typeof VERIFY_CATALOG)[number], cwd: string): boolean {
  try {
    return entry.detect(cwd);
  } catch {
    return false;
  }
}
