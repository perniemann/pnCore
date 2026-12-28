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
import { existsSync } from "fs";
import { dirname, join, relative, resolve, sep } from "path";
import { realpathDeepest, safeBase } from "./safe-path.js";
import { sameTree, treeSubjects } from "./tree-subject.js";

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

/** Files that make a directory a project root for the nearest-manifest rule (WR-6 part 1b). */
export const PROJECT_MANIFESTS: readonly string[] = [
  "package.json",
  "pyproject.toml",
  "setup.py",
  "setup.cfg",
  "pytest.ini",
];

function within(base: string, target: string): boolean {
  return target === base || target.startsWith(base + sep);
}

/**
 * Nearest directory at or above `abs` (a changed path) and inside `workspace` that holds a project
 * manifest. Falls back to the workspace root.
 */
function nearestManifestDir(abs: string, workspace: string): string {
  let dir = dirname(abs);
  while (within(workspace, dir)) {
    if (PROJECT_MANIFESTS.some((m) => existsSync(join(dir, m)))) return dir;
    if (dir === workspace) break;
    dir = dirname(dir);
  }
  return workspace;
}

function displayDir(dir: string, workspace: string): string {
  const rel = relative(workspace, dir);
  return rel === "" ? "." : rel.split(sep).join("/");
}

/**
 * Verify evidence for one run (ADR-0035, scoring rule b of the 2026-12-12 war room; WR-6 part 1b).
 *
 * The run's whole record counts, not the ids the model lists: `verifyAttestationIds` only has to
 * name reports that exist and belong to the run. Reports are grouped per real directory and the
 * argv that ran. For each group the reports on the delivered tree decide: a red on that tree
 * outranks a green retry, and the red counts whichever run_id, cwd spelling or command form it was
 * filed under. A group with no green from this run on the delivered tree is stale.
 *
 * The delivered tree is the git repository of the workspace. A report from another repository
 * (a nested `git init`, a directory outside it) proves nothing about it. The server, not the
 * caller, decides which directories need a green test command: the workspace root, the nearest
 * manifest directory of every path the run changed, and every directory with reports. Where a
 * catalog test command is detected for one of them, a catalog test command must be green there;
 * free argv never satisfies it.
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

  const realpaths = new Map<string, string>();
  const real = (p: string) => {
    if (!realpaths.has(p)) realpaths.set(p, realpathDeepest(resolve(p)));
    return realpaths.get(p)!;
  };
  const tops = new Map<string, string | null>();
  const topOf = (dir: string) => {
    if (!tops.has(dir)) tops.set(dir, treeSubjects.top(dir));
    return tops.get(dir) ?? null;
  };
  const keyOf = (r: GateReport) => verifyCommandKey(r, real);

  const workspace = real(safeBase);
  const workspaceTop = topOf(workspace);
  const tree = treeSubjects.resolve(workspace);

  const groups = new Map<string, GateReport[]>();
  for (const r of runReports) {
    const key = keyOf(r);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }

  const greenCommands = new Map<string, Set<string>>();
  const reportDirs = new Set<string>();
  for (const [key, reports] of groups) {
    const sample = reports[0]!;
    const label = commandLabel(sample);
    if (!tree || !workspaceTop) {
      ok = false;
      reasons.push(`tree_unavailable:${label}`);
      continue;
    }
    const dir = real(sample.cwd);
    if (topOf(dir) !== workspaceTop) {
      ok = false;
      reasons.push(`foreign_tree:${label}:${dir}`);
      continue;
    }
    reportDirs.add(dir);
    const onTree = all.filter((r) => keyOf(r) === key && sameTree(r.subject, tree));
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
    // Only a catalog test command satisfies a required directory; the same argv passed as free
    // argv shares the group (so its red counts) but never earns the requirement.
    for (const r of onTree) {
      if (r.run_id !== runId || !gatePassed(r) || r.treeChanged === true) continue;
      if (r.commandId && TEST_COMMAND_IDS.includes(r.commandId)) {
        greenCommands.set(dir, (greenCommands.get(dir) ?? new Set()).add(r.commandId));
      }
    }
  }
  if (!tree || !workspaceTop) return { earned: false, reasons };

  const required = new Set<string>([workspace, ...reportDirs]);
  const base = runReports.find((r) => r.subject && topOf(real(r.cwd)) === workspaceTop)?.subject
    ?.headSha;
  const changed = treeSubjects.changed(workspaceTop, base);
  if (changed === null) {
    ok = false;
    reasons.push("changed_paths_unavailable");
  } else {
    const top = real(workspaceTop);
    for (const rel of changed) {
      const abs = join(top, rel);
      if (within(workspace, abs)) required.add(nearestManifestDir(abs, workspace));
    }
  }

  for (const dir of [...required].sort()) {
    const detected = TEST_COMMAND_IDS.filter((id) => {
      const entry = getCatalogEntry(id);
      return entry !== undefined && safeDetect(entry, dir);
    });
    if (detected.length === 0) continue;
    const greens = greenCommands.get(dir) ?? new Set();
    if (!detected.some((id) => greens.has(id))) {
      ok = false;
      reasons.push(`required_command_missing:${displayDir(dir, workspace)}:${detected.join("|")}`);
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
