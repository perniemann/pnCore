/**
 * Server-side step sequencing (ADR-0025). The engine decides the next step; a caller may only
 * request a step the engine already served or pointed to for this run. Strict gate records must
 * carry a gate_id that workflow_confirm issued, with the verdict it logged.
 */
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
export declare function readServedSteps(logAbsPath: string, runId: string): ServedStep[];
/**
 * Error text when `step` is not reachable for this run, else undefined.
 * Step 0 always starts (or restarts) a run. Any later step needs the run_id from step 0 and must
 * be a step the engine served or returned as nextStep for this workflow type. One cross-workflow
 * entry exists: full_dev step 5 with tournamentHandoff after implementation_tournament finished.
 */
export declare function stepSequenceError(opts: {
    workflowType: string;
    step: number;
    state: Record<string, unknown>;
    explicitRunId: string | undefined;
    served: ServedStep[];
}): string | undefined;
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
/** gate_id → logged entry, from the gate log workflow_confirm writes. */
export declare function readGateEntries(gateLogAbsPath: string): Map<string, GateLogEntry>;
/** Gate key → gate_id for every structured gate record in state. */
export declare function gateRecordIds(state: Record<string, unknown>): Record<string, string>;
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
export declare function gateRecordProvenanceError(state: Record<string, unknown>, entries: Map<string, GateLogEntry>, ctx: GateBindingContext): string | undefined;
/**
 * The logged verdict decides (ADR-0034): a gate record whose gate_id is in the gate log takes the
 * verdict workflow_confirm logged, not the one the caller wrote next to the id.
 */
export declare function withLoggedVerdicts(state: Record<string, unknown>, entries: Map<string, GateLogEntry>): Record<string, unknown>;
/**
 * Gate key → why its record is not proven, for every gate record in state, in every mode. A record
 * is proven when its gate_id is one workflow_confirm logged for this run, this workflow type and a
 * step at or before this one, with the same verdict and a gate type that fits the key. One gate_id
 * backs one key: not two keys in the same state, not a key other than the one it first backed in
 * this run, and not the same key again after it sent the run back from this step.
 */
export declare function gateRecordProblems(state: Record<string, unknown>, entries: Map<string, GateLogEntry>, ctx: GateBindingContext): Record<string, string>;
/**
 * Intent latch (ADR-0033): once a served step of this run carried intent "involved", every later
 * step must carry it too, so strict gate records cannot be switched off mid-run.
 */
export declare function intentLatchError(state: Record<string, unknown>, served: ServedStep[], step: number): string | undefined;
/**
 * Loop-backs the engine served for this run at `step`: entries whose next step went backwards.
 * Loop caps count these, never a counter in state (ADR-0033).
 */
export declare function servedLoopBacks(served: ServedStep[], workflowType: string, step: number): number;
/**
 * Probe binding (ADR-0033). A probeResult at the build-entry step counts only after the engine
 * served the probe phase at that step in this run; the server measures the minutes from that
 * entry. Once served, the probe must be answered: a call that drops probe or probeResult while
 * the last entry at this step is the open probe phase is refused.
 * Returns an error, or the server-measured minutes when a probeResult is present.
 */
export declare function probeBinding(opts: {
    workflowType: string;
    step: number;
    probeStep: number | undefined;
    state: Record<string, unknown>;
    served: ServedStep[];
    now?: number;
}): {
    error: string;
} | {
    minutes: number;
} | null;
