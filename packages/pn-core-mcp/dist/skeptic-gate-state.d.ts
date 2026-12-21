/**
 * Every state key a human gate sets (ADR-0033). Under strict gate records each must be a
 * structured record from workflow_confirm, and step-sequence checks its gate_id against the gate
 * log, bound to run, workflow type, step and gate type. One list for every check.
 */
export declare const GATE_RECORD_KEYS: readonly ["skepticPassed", "skepticOutputPassed", "reviewComplete", "reviewPassed", "ipClearance", "qcPassed", "signOffConfirmed", "verdictLocked", "specConfirmed", "planConfirmed", "scopeConfirmed", "routeConfirmed"];
export type GateRecordKey = (typeof GATE_RECORD_KEYS)[number];
/** Keys only a skeptic gate may back; every other gate key refuses a skeptic gate. */
export declare const SKEPTIC_GATE_KEYS: ReadonlySet<string>;
export type SkepticGateRecord = {
    verdict: string;
    go_no_go?: string;
    gate_id: string;
    confirmed_at: string;
};
export declare function isSkepticGateRecord(value: unknown): value is SkepticGateRecord;
/**
 * True when a gate record says no: verdict "revise", or a go_no_go of "no_go" (ADR-0034). The
 * verdict decides; go_no_go is not needed in a record and can only make it stricter.
 */
export declare function isNoGoRecord(value: unknown): value is SkepticGateRecord;
/** Strict gate records when global flag is on or workflow intent is involved. */
export declare function strictGateRecordsRequired(state: Record<string, unknown>): boolean;
/**
 * Checks on the gate keys a step consumes. A no-go record blocks in every mode unless the call
 * carries a ticket, which the handler validates and consumes (ADR-0034). Bare flags are refused
 * under strict gate records only.
 */
export declare function applySkepticGateStateChecks(step: number, state: Record<string, unknown>, requiredFromState: string[]): {
    error?: string;
    warning?: string;
} | undefined;
/**
 * True when a gate record says no. The engine then advances only on a ticket that
 * approval_checkpoint issued for this run and step; the workflow_step handler validates and
 * consumes it (a non-empty string is not enough). No state boolean exempts it (ADR-0033).
 * Under strict records any no-go record in state counts; otherwise only the keys this step
 * consumes, `requiredFromState` (ADR-0034).
 */
export declare function noGoTicketRequired(state: Record<string, unknown>, requiredFromState?: readonly string[]): boolean;
/**
 * media_director IP and likeness gate (ADR-0031). Runs in every mode, not only under strict
 * records: a failed or open clearance never advances. A record must carry verdict "proceed",
 * which the human gives only after the subject is original or licensed. A bare `true` still
 * passes in default mode; strict records require a workflow_confirm record (see above).
 */
export declare function ipClearanceError(step: number, state: Record<string, unknown>, requiredFromState: string[]): string | undefined;
