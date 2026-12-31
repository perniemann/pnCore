/**
 * Approval digest (WR-42 part 2, ADR-0038).
 *
 * A gate binds run, workflow type, step and gate type (ADR-0033), but not what it approved: a
 * later step re-reads the plan from state, so a plan changed after the gate still passed. Here
 * workflow_confirm takes the values the gate approves (`approves`) and the server writes their
 * sha256 into the gate record. Every later step of the run compares the state value's digest with
 * the logged one and refuses a mismatch. The digest is computed by the server at the gate, never
 * at the consuming step, so it binds what passed the gate, not what the model sends later.
 *
 * Limit: the digest binds the approved value to what gets built; it does not prove a person read
 * it (WR-2).
 */

import { sha256, stableStringify } from "./checkpoint.js";
import {
  GATE_RECORD_KEYS,
  isSkepticGateRecord,
  strictGateRecordsRequired,
} from "./skeptic-gate-state.js";
import type { GateLogEntry, ServedStep } from "./step-sequence.js";

/**
 * Workflow type → gate key → the state keys that gate must approve. The engine refuses a gate
 * record for these keys under strict records unless its logged gate carries their digests.
 */
export const APPROVED_VALUES: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  design: { skepticPassed: ["plan"] },
  media_director: { skepticPassed: ["shotPlan", "pipelineSpec", "mediaContract"] },
};

const MAX_APPROVED_KEYS = 8;

export function approvalDigest(value: unknown): string {
  return sha256(stableStringify(value));
}

/** Server-computed digests for workflow_confirm `approves`, or why they cannot be computed. */
export function approvedDigests(
  approves: Record<string, unknown> | undefined
): Record<string, string> | undefined | { error: string } {
  if (approves === undefined) return undefined;
  const keys = Object.keys(approves);
  if (keys.length === 0) return undefined;
  if (keys.length > MAX_APPROVED_KEYS) {
    return { error: `approves takes at most ${MAX_APPROVED_KEYS} state keys.` };
  }
  const out: Record<string, string> = {};
  for (const key of keys) {
    const value = approves[key];
    if (value === undefined || value === null) {
      return { error: `approves.${key} has no value: pass the value the gate approves.` };
    }
    out[key] = approvalDigest(value);
  }
  return out;
}

type Binding = { digest: string; gateId: string; order: number };

/**
 * Why this call may not proceed because a state value differs from what a gate of this run
 * approved, or because a strict gate record lacks the approval it must carry. Undefined when fine.
 *
 * Bindings come from gates this run consumed (the run log's gateRecords) and from gate records in
 * the current state, logged for this run and workflow type with a verdict other than revise. A
 * binding applies only to steps after the gate's own step, so the step that re-plans is free to
 * change the value; the next gate approves the new one. When two gates approve the same key, the
 * later one in the gate log decides, and a gate record in state must also match its own gate's
 * approvals, so an old record cannot carry a value only a newer gate approved.
 */
export function approvalBindingError(opts: {
  workflowType: string;
  step: number;
  runId: string | undefined;
  state: Record<string, unknown>;
  entries: Map<string, GateLogEntry>;
  served: ServedStep[];
}): string | undefined {
  const { workflowType, step, runId, state, entries, served } = opts;
  if (runId === undefined) return undefined;
  const order = new Map<string, number>();
  let i = 0;
  for (const id of entries.keys()) order.set(id, i++);

  const bindings = new Map<string, Binding>();
  const own: Array<[string, Binding]> = [];
  const binds = (gateId: string): GateLogEntry | undefined => {
    const entry = entries.get(gateId);
    if (!entry?.approved) return undefined;
    if (entry.run_id !== runId || entry.workflow_type !== workflowType) return undefined;
    if (entry.verdict === "revise") return undefined;
    if (typeof entry.step !== "number" || entry.step >= step) return undefined;
    return entry;
  };
  const consider = (gateId: string) => {
    const entry = binds(gateId);
    if (!entry?.approved) return;
    const o = order.get(gateId) ?? -1;
    for (const [key, digest] of Object.entries(entry.approved)) {
      const prev = bindings.get(key);
      if (!prev || prev.order <= o) bindings.set(key, { digest, gateId, order: o });
    }
  };
  for (const s of served) {
    if (s.workflowType !== workflowType) continue;
    for (const id of Object.values(s.gateRecords ?? {})) consider(id);
  }
  for (const key of GATE_RECORD_KEYS) {
    const val = state[key];
    if (!isSkepticGateRecord(val)) continue;
    consider(val.gate_id);
    // A record in state also vouches only for the values its own gate approved.
    for (const [k, digest] of Object.entries(binds(val.gate_id)?.approved ?? {})) {
      own.push([k, { digest, gateId: val.gate_id, order: -1 }]);
    }
  }

  if (strictGateRecordsRequired(state)) {
    const declared = APPROVED_VALUES[workflowType] ?? {};
    for (const [gateKey, keys] of Object.entries(declared)) {
      const val = state[gateKey];
      if (!isSkepticGateRecord(val)) continue;
      const entry = entries.get(val.gate_id);
      if (!entry) continue; // provenance reports an unlogged gate
      const missing = keys.filter((k) => entry.approved?.[k] === undefined);
      if (missing.length > 0) {
        return `${gateKey}.gate_id ${val.gate_id} does not record what it approved: call workflow_confirm with approves { ${missing.join(", ")} } set to the values the person confirmed, and use the new gate_id.`;
      }
    }
  }

  const checks: Array<[string, Binding]> = [...own, ...bindings];
  for (const [key, b] of checks) {
    if (state[key] === undefined) continue;
    if (approvalDigest(state[key]) !== b.digest) {
      return `state.${key} differs from the value gate ${b.gateId} approved. Re-plan and pass a new gate; a gate approves one value.`;
    }
  }
  return undefined;
}
