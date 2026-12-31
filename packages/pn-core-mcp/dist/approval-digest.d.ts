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
import type { GateLogEntry, ServedStep } from "./step-sequence.js";
/**
 * Workflow type → gate key → the state keys that gate must approve. The engine refuses a gate
 * record for these keys under strict records unless its logged gate carries their digests.
 */
export declare const APPROVED_VALUES: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
export declare function approvalDigest(value: unknown): string;
/** Server-computed digests for workflow_confirm `approves`, or why they cannot be computed. */
export declare function approvedDigests(approves: Record<string, unknown> | undefined): Record<string, string> | undefined | {
    error: string;
};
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
export declare function approvalBindingError(opts: {
    workflowType: string;
    step: number;
    runId: string | undefined;
    state: Record<string, unknown>;
    entries: Map<string, GateLogEntry>;
    served: ServedStep[];
}): string | undefined;
