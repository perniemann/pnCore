/**
 * Server-written verify attestations. Agents cannot invent kind=verify rows.
 */

import { randomUUID } from "crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import { basename, dirname, resolve } from "path";
import type { AcceptanceScope } from "./acceptance.js";
import { readFileTail } from "./file-tail.js";
import { realpathDeepest, resolveSafePath } from "./safe-path.js";
import type { TreeSubject } from "./tree-subject.js";

/**
 * Why a verify did not pass. Diagnostic only: gates still pass on exit 0 alone, and no class
 * refunds an attempt or relaxes a gate.
 * - missing_input: the command or a declared input/env was absent or not executable
 *   (exit 126/127, spawn ENOENT/EACCES, preflight)
 * - infrastructure: timeout, signal, or spawn failure other than a missing command
 * - behavioral: the command ran and exited non-zero
 */
export type FailureClass = "none" | "missing_input" | "infrastructure" | "behavioral";

export function classifyVerify(r: {
  exitCode: number;
  timedOut: boolean;
  signal?: string | null;
  spawnErrorCode?: string | null;
}): FailureClass {
  if (r.spawnErrorCode) {
    return r.spawnErrorCode === "ENOENT" || r.spawnErrorCode === "EACCES"
      ? "missing_input"
      : "infrastructure";
  }
  if (r.timedOut || r.signal) return "infrastructure";
  if (r.exitCode === 0) return "none";
  if (r.exitCode === 126 || r.exitCode === 127) return "missing_input";
  return "behavioral";
}

export type PreflightCheck = {
  kind: "command" | "input" | "env";
  target: string;
  ok: boolean;
  reason?: string;
};

export type PreflightEvent = {
  kind: "preflight";
  run_id: string;
  ts: string;
  preflightId: string;
  ok: boolean;
  failureClass: "none" | "missing_input";
  checks: PreflightCheck[];
  argv: string[];
  cwd: string;
  commandId?: string;
  candidate_id?: string;
  owner?: string;
  workflowType?: string;
  step?: number;
};

export type GateReport = {
  kind: "verify";
  run_id: string;
  commandId?: string;
  argv: string[];
  cwd: string;
  exitCode: number;
  timedOut: boolean;
  stdoutTail: string;
  stderrTail: string;
  startedAt: string;
  finishedAt: string;
  attestationId: string;
  candidate_id?: string;
  workflowType?: string;
  step?: number;
  sandbox: {
    backend: "bubblewrap" | "docker" | "seatbelt" | "unavailable";
    jailed: boolean;
  };
  failureClass?: FailureClass;
  signal?: string | null;
  spawnError?: string;
  preflightId?: string;
  owner?: string;
  /** Tree the command ran on, taken before the spawn (ADR-0035). Absent outside a git repo. */
  subject?: TreeSubject;
  /** The command changed the tree it ran on: a pass then proves nothing about any tree. */
  treeChanged?: boolean;
  /** media_conform only: sha256 of the contract the report measured against (ADR-0039). */
  contractDigest?: string;
};

export type RunEvent =
  | GateReport
  | PreflightEvent
  | {
      kind: "acceptance";
      run_id: string;
      ts: string;
      workflowType: string;
      step: number;
      phasesPassed: boolean;
      verifyEarned: boolean;
      humanEarned: boolean;
      accepted: boolean;
      reasons: string[];
      scope?: AcceptanceScope;
    };

export function defaultRunEventsPath(): string {
  return process.env.PNCORE_RUN_EVENTS_PATH || ".pncore/run-events.jsonl";
}

const SCAN_MAX = 786_432;

export function newAttestationId(): string {
  return randomUUID();
}

export function appendRunEvent(
  event: RunEvent,
  filePath?: string
): { path: string } | { error: string } {
  const rel = filePath ?? defaultRunEventsPath();
  const safe = resolveSafePath(rel);
  if ("error" in safe) return { error: safe.error };
  const dir = dirname(safe.resolved);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  appendFileSync(safe.resolved, JSON.stringify(event) + "\n", "utf-8");
  return { path: safe.resolved };
}

function parseEvent(line: string): RunEvent | null {
  try {
    const o = JSON.parse(line) as Record<string, unknown>;
    if (
      o.kind === "verify" &&
      typeof o.attestationId === "string" &&
      typeof o.run_id === "string"
    ) {
      return o as GateReport;
    }
    if (
      o.kind === "preflight" &&
      typeof o.preflightId === "string" &&
      typeof o.run_id === "string"
    ) {
      return o as PreflightEvent;
    }
    if (o.kind === "acceptance" && typeof o.run_id === "string") {
      return o as Extract<RunEvent, { kind: "acceptance" }>;
    }
    return null;
  } catch {
    return null;
  }
}

export function readRunEvents(
  run_id: string,
  opts?: { path?: string; kinds?: string[]; limit?: number }
): { events: RunEvent[]; path: string } | { error: string } {
  const rel = opts?.path ?? defaultRunEventsPath();
  const safe = resolveSafePath(rel);
  if ("error" in safe) return { error: safe.error };
  if (!existsSync(safe.resolved)) return { events: [], path: safe.resolved };
  const raw = readFileTail(safe.resolved, SCAN_MAX);
  const kinds = opts?.kinds;
  const matched: RunEvent[] = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const ev = parseEvent(t);
    if (!ev || ev.run_id !== run_id) continue;
    if (kinds && kinds.length > 0 && !kinds.includes(ev.kind)) continue;
    matched.push(ev);
  }
  const cap = opts?.limit && opts.limit > 0 ? Math.min(opts.limit, 200) : 80;
  return { events: matched.slice(-cap), path: safe.resolved };
}

/**
 * Every verify report in the events file, oldest first. Gates read the whole file: a tail read
 * would let an early red fall out of view (ADR-0035).
 */
export function readAllVerifyReports(filePath?: string): GateReport[] {
  const rel = filePath ?? defaultRunEventsPath();
  const safe = resolveSafePath(rel);
  if ("error" in safe || !existsSync(safe.resolved)) return [];
  const out: GateReport[] = [];
  for (const line of readFileSync(safe.resolved, "utf-8").split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const ev = parseEvent(t);
    if (ev && ev.kind === "verify") out.push(ev);
  }
  return out;
}

/** Commands that run a test suite. When one is detected for a cwd, acceptance requires it. */
export const TEST_COMMAND_IDS: readonly string[] = ["npm_test", "npm_test_full", "pytest"];

/**
 * One verify command in one directory: the unit reports are grouped by for scoring. The directory
 * is its real path and the command is the argv that ran, with the program reduced to its name, so
 * a symlinked cwd, a catalog id and the same command passed as argv share one group (WR-6 part 1b).
 */
export function verifyCommandKey(
  r: Pick<GateReport, "cwd" | "argv">,
  realpath: (p: string) => string = (p) => realpathDeepest(resolve(p))
): string {
  const [program = "", ...rest] = r.argv;
  return [realpath(r.cwd), basename(program), ...rest].join("\0");
}

export function gatePassed(report: GateReport): boolean {
  return report.exitCode === 0 && report.timedOut === false;
}
