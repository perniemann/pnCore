/**
 * Step spans (ADR-0020): answer *where* a workflow run spent its time.
 *
 * Every `workflow_step` call is one span in a run. The span carries a monotonic `stepIndex`
 * per run_id, `sinceLastStepMs` (agent wall time since the previous step of the same run —
 * the time the agent spent doing the previous step's work), and `engineMs` (time inside
 * `getWorkflowStep` and gate checks). `get_*` loads are tagged with the stepIndex they were
 * made under, so a timeline can show which skills each step pulled.
 *
 * The cursor per run_id lives in memory (one MCP server process per session) and is
 * recovered from the run-log tail when a run_id is first seen after a restart.
 *
 * `buildRunTimeline` joins the five `.pncore/*.jsonl` trails by run_id and time window into
 * one per-step view; `workflow_run_query` exposes it.
 */

import { existsSync } from "fs";
import { readFileTail } from "./file-tail.js";
import { resolveSafePath } from "./safe-path.js";
import { parseRunLog, type RunLogEntry } from "./trajectory.js";

// ─── Trails ─────────────────────────────────────────────────────────────────

export type TrailId = "steps" | "loads" | "usage" | "handoff" | "gate" | "events";

/** Default path per trail, honouring the same env overrides the writers use. */
export function trailPaths(env: NodeJS.ProcessEnv = process.env): Record<TrailId, string> {
  return {
    steps: env.PNCORE_RUN_LOG || ".pncore/workflow-runs.jsonl",
    loads: env.PNCORE_SKILL_LOAD_LOG || ".pncore/skill-load-log.jsonl",
    usage: ".pncore/usage.jsonl",
    handoff: env.PNCORE_HANDOFF_LOG || ".pncore/workflow-handoff.jsonl",
    gate: ".pncore/gate-log.jsonl",
    events: env.PNCORE_RUN_EVENTS_PATH || ".pncore/run-events.jsonl",
  };
}

export const TRAIL_SCAN_MAX = 786_432;

export type TrailRecord = Record<string, unknown> & { ts: string };

/**
 * Tail-read one JSONL trail and return the records for `runId` (matching `run_id` or `runId`),
 * in file order. Unsafe paths return an error; a missing file returns an empty list.
 */
export function readTrail(
  relPath: string,
  runId: string,
  opts: { scanMax?: number } = {}
): { records: TrailRecord[]; path: string } | { error: string } {
  const safe = resolveSafePath(relPath);
  if ("error" in safe) return { error: safe.error };
  if (!existsSync(safe.resolved)) return { records: [], path: safe.resolved };
  const raw = readFileTail(safe.resolved, opts.scanMax ?? TRAIL_SCAN_MAX);
  const records: TrailRecord[] = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      const o = JSON.parse(t) as Record<string, unknown>;
      if (o.run_id !== runId && o.runId !== runId) continue;
      records.push({ ...o, ts: typeof o.ts === "string" ? o.ts : "" });
    } catch {
      /* partial or malformed line */
    }
  }
  return { records, path: safe.resolved };
}

// ─── Span cursor ────────────────────────────────────────────────────────────

type RunCursor = { stepIndex: number; lastTsMs: number };
const cursors = new Map<string, RunCursor>();

/** Test hook: forget every in-memory cursor. */
export function resetStepSpans(): void {
  cursors.clear();
}

/** Rebuild the cursor for `runId` from the run-log tail (after a server restart). */
export function recoverCursorFromLog(runId: string, logPath: string): RunCursor | null {
  const r = readTrail(logPath, runId);
  if ("error" in r || r.records.length === 0) return null;
  const { entries } = parseRunLog(r.records.map((x) => JSON.stringify(x)).join("\n"));
  const mine = entries.filter((e) => e.runId === runId);
  if (mine.length === 0) return null;
  let maxIndex = -1;
  let lastTsMs = 0;
  mine.forEach((e, i) => {
    const idx = typeof e.stepIndex === "number" ? e.stepIndex : i;
    if (idx > maxIndex) maxIndex = idx;
    const ms = Date.parse(e.ts);
    if (Number.isFinite(ms) && ms > lastTsMs) lastTsMs = ms;
  });
  return { stepIndex: maxIndex, lastTsMs };
}

export type StepSpanStart = {
  stepIndex: number;
  /** Wall time since the previous step of this run; null on the first step. */
  sinceLastStepMs: number | null;
};

/**
 * Open the span for the next `workflow_step` call of `runId`: advances the cursor and returns
 * the monotonic stepIndex plus the wall time since the previous step.
 */
export function beginStepSpan(
  runId: string,
  opts: { nowMs?: number; logPath?: string } = {}
): StepSpanStart {
  const nowMs = opts.nowMs ?? Date.now();
  let cursor = cursors.get(runId);
  if (!cursor && opts.logPath) cursor = recoverCursorFromLog(runId, opts.logPath) ?? undefined;
  const stepIndex = cursor ? cursor.stepIndex + 1 : 0;
  const sinceLastStepMs = cursor ? Math.max(0, nowMs - cursor.lastTsMs) : null;
  cursors.set(runId, { stepIndex, lastTsMs: nowMs });
  return { stepIndex, sinceLastStepMs };
}

/** stepIndex of the most recent `workflow_step` seen for `runId` in this process, if any. */
export function currentStepIndex(runId: string | undefined): number | undefined {
  if (!runId) return undefined;
  return cursors.get(runId)?.stepIndex;
}

/** Round engine timings to 0.01 ms; sub-microsecond noise is not information. */
export function roundMs(ms: number): number {
  return Math.round(ms * 100) / 100;
}

// ─── Timeline ───────────────────────────────────────────────────────────────

export type TimelineLoad = { ts: string; tool: string; id: string };

/** Requested vs observed model for one usage line (OTel gen_ai.request.model / response.model). */
export type TimelineModel = {
  requestModel: string | null;
  responseModel: string | null;
  reasoningEffort: string | null;
  workerId: string | null;
  /** agent_claim / unavailable from report_usage; hook only for lines a harness hook wrote. */
  observedBy: "agent_claim" | "hook" | "unavailable";
};

export type TimelineStep = {
  stepIndex: number;
  ts: string;
  step: number;
  nextStep: number;
  gate: string;
  done: boolean;
  workflowPhase?: string;
  parallel?: boolean;
  taskIds?: string[];
  sinceLastStepMs: number | null;
  engineMs: number | null;
  stateKeys: string[];
  loads: TimelineLoad[];
  verify: number;
  handoff: string | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  gates: number;
  models?: TimelineModel[];
};

export type RunTimeline = {
  run_id: string;
  workflowType: string | null;
  startedAt: string | null;
  endedAt: string | null;
  /** First step ts → last step ts. */
  wallMs: number | null;
  done: boolean;
  steps: TimelineStep[];
  totals: {
    steps: number;
    engineMs: number;
    loads: number;
    verify: number;
    gates: number;
    inputTokens: number;
    outputTokens: number;
  };
  /** Step whose preceding agent work took longest (by sinceLastStepMs). */
  slowest: { stepIndex: number; step: number; sinceLastStepMs: number } | null;
  accepted: boolean | null;
  /**
   * Usage lines whose observed responseModel differs from the requested model. Names match
   * exactly after trimming and case folding; an alias vs a dated snapshot counts as a mismatch.
   */
  modelMismatches: Array<{
    stepIndex: number;
    step: number;
    requestModel: string;
    responseModel: string;
    observedBy: TimelineModel["observedBy"];
  }>;
  /**
   * Per-worker cost rollup (ADR-0030) from usage lines that carry a workerId. costUsd is null
   * when no line for that worker reported a cost; it is never estimated.
   */
  workers: TimelineWorker[];
  /** Sum of reported costUsd over all usage lines; null when none reported a cost. */
  costUsd: number | null;
};

export type TimelineWorker = {
  workerId: string;
  lines: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  modelTiers: string[];
  models: string[];
};

/** Group usage lines by workerId. Pure; order follows first appearance. */
export function rollupWorkers(usage: TrailRecord[]): {
  workers: TimelineWorker[];
  costUsd: number | null;
} {
  const byId = new Map<string, TimelineWorker>();
  let total: number | null = null;
  const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const addUnique = (list: string[], v: string | null) => {
    if (v && !list.includes(v)) list.push(v);
  };
  for (const u of usage) {
    const cost = typeof u.costUsd === "number" && Number.isFinite(u.costUsd) ? u.costUsd : null;
    if (cost !== null) total = (total ?? 0) + cost;
    const id = str(u.workerId);
    if (!id) continue;
    let w = byId.get(id);
    if (!w) {
      w = {
        workerId: id,
        lines: 0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: null,
        modelTiers: [],
        models: [],
      };
      byId.set(id, w);
    }
    w.lines += 1;
    w.inputTokens += num(u.inputTokens);
    w.outputTokens += num(u.outputTokens);
    if (cost !== null) w.costUsd = roundUsd((w.costUsd ?? 0) + cost);
    addUnique(w.modelTiers, str(u.modelTier));
    addUnique(w.models, str(u.responseModel) ?? str(u.requestModel));
  }
  return { workers: [...byId.values()], costUsd: total === null ? null : roundUsd(total) };
}

/** Round to 1/10000 USD; float sums of per-call prices otherwise print 0.30000000000000004. */
function roundUsd(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

export type TimelineTrails = {
  steps: RunLogEntry[];
  loads?: TrailRecord[];
  usage?: TrailRecord[];
  handoff?: TrailRecord[];
  gate?: TrailRecord[];
  events?: TrailRecord[];
};

function tsMs(ts: string): number {
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/** Index of the last step whose ts <= record ts (records without a usable ts go to the last step). */
function stepIndexForTs(stepTsMs: number[], ts: string): number {
  const ms = tsMs(ts);
  if (!Number.isFinite(ms) || stepTsMs.length === 0) return stepTsMs.length - 1;
  let idx = -1;
  for (let i = 0; i < stepTsMs.length; i++) {
    if (stepTsMs[i] <= ms) idx = i;
    else break;
  }
  return idx < 0 ? 0 : idx;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function usageModel(u: TrailRecord): TimelineModel | null {
  const requestModel = str(u.requestModel);
  const responseModel = str(u.responseModel);
  const reasoningEffort = str(u.reasoningEffort);
  const workerId = str(u.workerId);
  const observedBy =
    u.observedBy === "hook" || u.observedBy === "unavailable" || u.observedBy === "agent_claim"
      ? u.observedBy
      : null;
  if (!requestModel && !responseModel && !reasoningEffort && !workerId && !observedBy) return null;
  return {
    requestModel,
    responseModel,
    reasoningEffort,
    workerId,
    observedBy: observedBy ?? "agent_claim",
  };
}

/** Join the trails for one run into a per-step timeline. Pure. */
export function buildRunTimeline(runId: string, trails: TimelineTrails): RunTimeline {
  const stepsSorted = [...trails.steps].sort((a, b) => a.ts.localeCompare(b.ts));
  const steps: TimelineStep[] = stepsSorted.map((e, i) => ({
    stepIndex: typeof e.stepIndex === "number" ? e.stepIndex : i,
    ts: e.ts,
    step: e.step,
    nextStep: e.nextStep,
    gate: e.gate,
    done: e.done,
    ...(e.workflowPhase ? { workflowPhase: e.workflowPhase } : {}),
    ...(e.parallel ? { parallel: true } : {}),
    ...(e.taskIds ? { taskIds: e.taskIds } : {}),
    sinceLastStepMs: typeof e.sinceLastStepMs === "number" ? e.sinceLastStepMs : null,
    engineMs: typeof e.engineMs === "number" ? e.engineMs : null,
    stateKeys: e.stateKeys,
    loads: [],
    verify: 0,
    handoff: null,
    usage: null,
    gates: 0,
  }));
  const stepTs = steps.map((s) => tsMs(s.ts));
  const byIndex = new Map(steps.map((s, i) => [s.stepIndex, i]));
  const slot = (rec: TrailRecord): TimelineStep | undefined => {
    if (steps.length === 0) return undefined;
    if (typeof rec.stepIndex === "number" && byIndex.has(rec.stepIndex)) {
      return steps[byIndex.get(rec.stepIndex) as number];
    }
    return steps[stepIndexForTs(stepTs, rec.ts)];
  };

  for (const l of trails.loads ?? []) {
    const s = slot(l);
    if (s) s.loads.push({ ts: l.ts, tool: String(l.tool ?? ""), id: String(l.id ?? "") });
  }
  for (const u of trails.usage ?? []) {
    const s = slot(u);
    if (!s) continue;
    const it = typeof u.inputTokens === "number" ? u.inputTokens : 0;
    const ot = typeof u.outputTokens === "number" ? u.outputTokens : 0;
    s.usage = {
      inputTokens: (s.usage?.inputTokens ?? 0) + it,
      outputTokens: (s.usage?.outputTokens ?? 0) + ot,
    };
    const model = usageModel(u);
    if (model) (s.models ??= []).push(model);
  }
  for (const h of trails.handoff ?? []) {
    const s = slot(h);
    if (s && typeof h.summary === "string") s.handoff = h.summary.slice(0, 200);
  }
  for (const g of trails.gate ?? []) {
    const s = slot(g);
    if (s) s.gates += 1;
  }
  let accepted: boolean | null = null;
  for (const ev of trails.events ?? []) {
    if (ev.kind === "verify") {
      const s = slot(ev);
      if (s) s.verify += 1;
    } else if (ev.kind === "acceptance" && typeof ev.accepted === "boolean") {
      accepted = ev.accepted;
    }
  }

  const totals = steps.reduce(
    (acc, s) => {
      acc.engineMs += s.engineMs ?? 0;
      acc.loads += s.loads.length;
      acc.verify += s.verify;
      acc.gates += s.gates;
      acc.inputTokens += s.usage?.inputTokens ?? 0;
      acc.outputTokens += s.usage?.outputTokens ?? 0;
      return acc;
    },
    {
      steps: steps.length,
      engineMs: 0,
      loads: 0,
      verify: 0,
      gates: 0,
      inputTokens: 0,
      outputTokens: 0,
    }
  );
  totals.engineMs = roundMs(totals.engineMs);

  const modelMismatches: RunTimeline["modelMismatches"] = [];
  for (const s of steps) {
    for (const m of s.models ?? []) {
      if (
        m.requestModel &&
        m.responseModel &&
        m.requestModel.toLowerCase() !== m.responseModel.toLowerCase()
      ) {
        modelMismatches.push({
          stepIndex: s.stepIndex,
          step: s.step,
          requestModel: m.requestModel,
          responseModel: m.responseModel,
          observedBy: m.observedBy,
        });
      }
    }
  }

  let slowest: RunTimeline["slowest"] = null;
  for (const s of steps) {
    if (s.sinceLastStepMs != null && (!slowest || s.sinceLastStepMs > slowest.sinceLastStepMs)) {
      slowest = { stepIndex: s.stepIndex, step: s.step, sinceLastStepMs: s.sinceLastStepMs };
    }
  }

  const first = steps[0]?.ts ?? null;
  const last = steps[steps.length - 1]?.ts ?? null;
  const wallMs =
    first && last && Number.isFinite(tsMs(first)) && Number.isFinite(tsMs(last))
      ? tsMs(last) - tsMs(first)
      : null;

  return {
    run_id: runId,
    workflowType: stepsSorted[0]?.workflowType ?? null,
    startedAt: first,
    endedAt: last,
    wallMs,
    done: steps.some((s) => s.done),
    steps,
    totals,
    slowest,
    accepted,
    modelMismatches,
    ...rollupWorkers(trails.usage ?? []),
  };
}
