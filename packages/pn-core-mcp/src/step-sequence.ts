/**
 * Server-side step sequencing (ADR-0025). The engine decides the next step; a caller may only
 * request a step the engine already served or pointed to for this run. Strict gate records must
 * carry a gate_id that workflow_confirm issued, with the verdict it logged.
 */

import { existsSync } from "fs";
import { readFileTail } from "./file-tail.js";
import {
  GATE_RECORD_KEYS,
  SKEPTIC_GATE_KEYS,
  isSkepticGateRecord,
  strictGateRecordsRequired,
  type SkepticGateRecord,
} from "./skeptic-gate-state.js";

const SCAN_BYTES = 786_432;

export type ServedStep = {
  workflowType: string;
  step: number;
  nextStep: number | null;
  done: boolean;
  ts?: string;
  workflowPhase?: string;
  /** Intent the run carried when this step was served (ADR-0033 latch). */
  intent?: string;
  /** Gate key → gate_id consumed at this step (ADR-0033 single use). */
  gateRecords?: Record<string, string>;
};

/** Every step the run log recorded for `runId`, in file order. */
export function readServedSteps(logAbsPath: string, runId: string): ServedStep[] {
  if (!existsSync(logAbsPath)) return [];
  const out: ServedStep[] = [];
  for (const line of readFileTail(logAbsPath, SCAN_BYTES).split("\n")) {
    const t = line.trim();
    if (!t) continue;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(t) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (o.runId !== runId || typeof o.workflowType !== "string" || typeof o.step !== "number") {
      continue;
    }
    const gateRecords =
      o.gateRecords && typeof o.gateRecords === "object" && !Array.isArray(o.gateRecords)
        ? Object.fromEntries(
            Object.entries(o.gateRecords as Record<string, unknown>).filter(
              (e): e is [string, string] => typeof e[1] === "string"
            )
          )
        : undefined;
    out.push({
      workflowType: o.workflowType,
      step: o.step,
      nextStep: typeof o.nextStep === "number" ? o.nextStep : null,
      done: o.done === true,
      ...(typeof o.ts === "string" ? { ts: o.ts } : {}),
      ...(typeof o.workflowPhase === "string" ? { workflowPhase: o.workflowPhase } : {}),
      ...(typeof o.intent === "string" ? { intent: o.intent } : {}),
      ...(gateRecords ? { gateRecords } : {}),
    });
  }
  return out;
}

/**
 * Error text when `step` is not reachable for this run, else undefined.
 * Step 0 always starts (or restarts) a run. Any later step needs the run_id from step 0 and must
 * be a step the engine served or returned as nextStep for this workflow type. One cross-workflow
 * entry exists: full_dev step 5 with tournamentHandoff after implementation_tournament finished.
 */
export function stepSequenceError(opts: {
  workflowType: string;
  step: number;
  state: Record<string, unknown>;
  explicitRunId: string | undefined;
  served: ServedStep[];
}): string | undefined {
  const { workflowType, step, state, explicitRunId, served } = opts;
  if (step === 0) return undefined;
  if (!explicitRunId) {
    return `Step ${step} needs state.run_id: pass the run_id that step 0 returned. Steps after 0 are served only within a run.`;
  }
  const mine = served.filter((s) => s.workflowType === workflowType);
  const reachable = new Set<number>();
  for (const s of mine) {
    reachable.add(s.step);
    if (s.nextStep != null) reachable.add(s.nextStep);
  }
  if (reachable.has(step)) return undefined;
  if (
    workflowType === "full_dev" &&
    step === 5 &&
    state.tournamentHandoff === true &&
    served.some((s) => s.workflowType === "implementation_tournament" && s.done)
  ) {
    return undefined;
  }
  const list = [...reachable].sort((a, b) => a - b);
  return list.length === 0
    ? `Step ${step} is not reachable: run ${explicitRunId} has no served ${workflowType} step. Start at step 0.`
    : `Step ${step} is not reachable for run ${explicitRunId}: the engine served or pointed to ${workflowType} steps [${list.join(", ")}]. Call one of those; the engine decides the next step.`;
}

export type GateLogEntry = {
  gate_id: string;
  verdict?: string;
  gate_type?: string;
  run_id?: string;
  workflow_type?: string;
  step?: number;
  /** State key → sha256 of the value this gate approved (ADR-0038). */
  approved?: Record<string, string>;
};

function approvedMap(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out = Object.fromEntries(
    Object.entries(v as Record<string, unknown>).filter(
      (e): e is [string, string] => typeof e[1] === "string" && /^[a-f0-9]{64}$/.test(e[1])
    )
  );
  return Object.keys(out).length > 0 ? out : undefined;
}

/** gate_id → logged entry, from the gate log workflow_confirm writes. */
export function readGateEntries(gateLogAbsPath: string): Map<string, GateLogEntry> {
  const out = new Map<string, GateLogEntry>();
  if (!existsSync(gateLogAbsPath)) return out;
  for (const line of readFileTail(gateLogAbsPath, SCAN_BYTES).split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      const o = JSON.parse(t) as Record<string, unknown>;
      if (typeof o.gate_id !== "string") continue;
      out.set(o.gate_id, {
        gate_id: o.gate_id,
        ...(typeof o.verdict === "string" ? { verdict: o.verdict } : {}),
        ...(typeof o.gate_type === "string" ? { gate_type: o.gate_type } : {}),
        ...(typeof o.run_id === "string" ? { run_id: o.run_id } : {}),
        ...(typeof o.workflow_type === "string" ? { workflow_type: o.workflow_type } : {}),
        ...(typeof o.step === "number" ? { step: o.step } : {}),
        ...(approvedMap(o.approved) ? { approved: approvedMap(o.approved) } : {}),
      });
    } catch {
      continue;
    }
  }
  return out;
}

/** Gate key → gate_id for every structured gate record in state. */
export function gateRecordIds(state: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of GATE_RECORD_KEYS) {
    const val = state[key];
    if (isSkepticGateRecord(val)) out[key] = val.gate_id;
  }
  return out;
}

export type GateBindingContext = {
  workflowType: string;
  step: number;
  runId: string | undefined;
  served: ServedStep[];
};

/**
 * Under strict gate records (ADR-0025, bound by ADR-0033) the first unproven gate record refuses
 * the step. Outside strict records nothing is refused here; acceptance reads the same check.
 */
export function gateRecordProvenanceError(
  state: Record<string, unknown>,
  entries: Map<string, GateLogEntry>,
  ctx: GateBindingContext
): string | undefined {
  if (!strictGateRecordsRequired(state)) return undefined;
  return Object.values(gateRecordProblems(state, entries, ctx))[0];
}

/**
 * The logged verdict decides (ADR-0034): a gate record whose gate_id is in the gate log takes the
 * verdict workflow_confirm logged, not the one the caller wrote next to the id.
 */
export function withLoggedVerdicts(
  state: Record<string, unknown>,
  entries: Map<string, GateLogEntry>
): Record<string, unknown> {
  let out = state;
  for (const key of GATE_RECORD_KEYS) {
    const val = state[key];
    if (!isSkepticGateRecord(val)) continue;
    const verdict = entries.get(val.gate_id)?.verdict;
    if (verdict === undefined || verdict === val.verdict) continue;
    out = { ...out, [key]: { ...val, verdict } };
  }
  return out;
}

/**
 * Gate key → why its record is not proven, for every gate record in state, in every mode. A record
 * is proven when its gate_id is one workflow_confirm logged for this run, this workflow type and a
 * step at or before this one, with the same verdict and a gate type that fits the key. One gate_id
 * backs one key: not two keys in the same state, not a key other than the one it first backed in
 * this run, and not the same key again after it sent the run back from this step.
 */
export function gateRecordProblems(
  state: Record<string, unknown>,
  entries: Map<string, GateLogEntry>,
  ctx: GateBindingContext
): Record<string, string> {
  const firstKey = new Map<string, string>();
  for (const s of ctx.served) {
    for (const [key, id] of Object.entries(s.gateRecords ?? {})) {
      if (!firstKey.has(id)) firstKey.set(id, key);
    }
  }
  const seen = new Map<string, string>();
  const problem = (key: string, val: SkepticGateRecord): string | undefined => {
    const id = val.gate_id;
    const logged = entries.get(id);
    if (!logged) {
      return `${key}.gate_id ${id} was not issued by workflow_confirm (not in the gate log). Call workflow_confirm and use the gate_id it returns.`;
    }
    if (logged.verdict === undefined) {
      return `${key}.gate_id ${id} was logged without a verdict, so the record's verdict "${val.verdict}" cannot be checked. Call workflow_confirm with verdict set.`;
    }
    if (logged.verdict !== val.verdict) {
      return `${key}.verdict "${val.verdict}" does not match the verdict "${logged.verdict}" logged for gate ${id}.`;
    }
    if (
      logged.run_id === undefined ||
      logged.workflow_type === undefined ||
      logged.step === undefined
    ) {
      return `${key}.gate_id ${id} is not bound to a run: call workflow_confirm with run_id, workflowType and step.`;
    }
    if (ctx.runId === undefined || logged.run_id !== ctx.runId) {
      return `${key}.gate_id ${id} was issued for run ${logged.run_id}, not run ${ctx.runId ?? "(none)"}.`;
    }
    if (logged.workflow_type !== ctx.workflowType) {
      return `${key}.gate_id ${id} was issued for workflow ${logged.workflow_type}, not ${ctx.workflowType}.`;
    }
    if (logged.step > ctx.step) {
      return `${key}.gate_id ${id} was issued at step ${logged.step}, after step ${ctx.step}. A gate backs only a later or the same step.`;
    }
    const isSkepticGate = logged.gate_type === "skeptic";
    if (SKEPTIC_GATE_KEYS.has(key) && !isSkepticGate) {
      return `${key} needs a skeptic gate; gate ${id} has gate_type "${logged.gate_type ?? "plan"}".`;
    }
    if (!SKEPTIC_GATE_KEYS.has(key) && isSkepticGate) {
      return `${key} is not a skeptic gate key; gate ${id} is a skeptic gate. Call workflow_confirm for this gate.`;
    }
    const dup = seen.get(id);
    if (dup) return `${key} and ${dup} carry the same gate_id ${id}. One gate backs one key.`;
    seen.set(id, key);
    const prior = firstKey.get(id);
    if (prior && prior !== key) {
      return `${key}.gate_id ${id} already backed ${prior} in this run. One gate backs one key.`;
    }
    const loopedBack =
      key === "skepticOutputPassed" &&
      ctx.served.some(
        (s) =>
          s.workflowType === ctx.workflowType &&
          s.step === ctx.step &&
          s.nextStep != null &&
          s.nextStep < s.step &&
          s.gateRecords?.[key] === id
      );
    if (loopedBack) {
      return `${key}.gate_id ${id} already sent this run back from step ${ctx.step}. Run the skeptic on the rebuilt output and call workflow_confirm for a new gate.`;
    }
    return undefined;
  };
  const out: Record<string, string> = {};
  for (const key of GATE_RECORD_KEYS) {
    const val = state[key];
    if (!isSkepticGateRecord(val)) continue;
    const p = problem(key, val);
    if (p) out[key] = p;
  }
  return out;
}

/**
 * Intent latch (ADR-0033): once a served step of this run carried intent "involved", every later
 * step must carry it too, so strict gate records cannot be switched off mid-run.
 */
export function intentLatchError(
  state: Record<string, unknown>,
  served: ServedStep[],
  step: number
): string | undefined {
  if (step === 0) return undefined;
  if (!served.some((s) => s.intent === "involved")) return undefined;
  if (state.intent === "involved") return undefined;
  return `Step ${step} refused: this run was served with intent "involved", which latches strict gate records for the rest of the run. Keep intent: "involved" in state.`;
}

/**
 * Loop-backs the engine served for this run at `step`: entries whose next step went backwards.
 * Loop caps count these, never a counter in state (ADR-0033).
 */
export function servedLoopBacks(served: ServedStep[], workflowType: string, step: number): number {
  return served.filter(
    (s) =>
      s.workflowType === workflowType && s.step === step && s.nextStep != null && s.nextStep < step
  ).length;
}

/**
 * Probe binding (ADR-0033). A probeResult at the build-entry step counts only after the engine
 * served the probe phase at that step in this run; the server measures the minutes from that
 * entry. Once served, the probe must be answered: a call that drops probe or probeResult while
 * the last entry at this step is the open probe phase is refused.
 * Returns an error, or the server-measured minutes when a probeResult is present.
 */
export function probeBinding(opts: {
  workflowType: string;
  step: number;
  probeStep: number | undefined;
  state: Record<string, unknown>;
  served: ServedStep[];
  now?: number;
}): { error: string } | { minutes: number } | null {
  const { workflowType, step, probeStep, state, served } = opts;
  if (probeStep === undefined || step !== probeStep) return null;
  const atStep = served.filter((s) => s.workflowType === workflowType && s.step === step);
  let openIdx = -1;
  atStep.forEach((s, i) => {
    if (s.workflowPhase === "probe" && s.nextStep === step) openIdx = i;
  });
  const unanswered = openIdx >= 0 && openIdx === atStep.length - 1;
  const hasResult = state.probeResult !== undefined && state.probeResult !== null;
  if (!hasResult || state.probe !== true) {
    if (unanswered) {
      return {
        error: `Step ${step} refused: the engine served the probe phase at this step and it has no answer yet. Pass probe: true and probeResult { verdict, target, stopRule, minutes, evidence }.`,
      };
    }
    return null;
  }
  if (openIdx < 0) {
    return {
      error: `Step ${step} refused: probeResult without a served probe phase. Call step ${step} with probe: true and no probeResult first; the engine serves the probe and measures its minutes.`,
    };
  }
  const startedAt = Date.parse(atStep[openIdx].ts ?? "");
  if (Number.isNaN(startedAt)) {
    return {
      error: `Step ${step} refused: the served probe phase has no timestamp to measure from.`,
    };
  }
  // The probe ends at the first entry served after it at this step, or now when this call answers it.
  const answered = atStep[openIdx + 1];
  const endedAt = answered?.ts ? Date.parse(answered.ts) : Number.NaN;
  const now = Number.isNaN(endedAt) ? (opts.now ?? Date.now()) : endedAt;
  return { minutes: Math.max(0, Math.round(((now - startedAt) / 60_000) * 10) / 10) };
}
