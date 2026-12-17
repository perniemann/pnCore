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
/** Strict gate records when global flag is on or workflow intent is involved. */
export declare function strictGateRecordsRequired(state: Record<string, unknown>): boolean;
export declare function applySkepticGateStateChecks(step: number, state: Record<string, unknown>, requiredFromState: string[]): {
    error?: string;
    warning?: string;
} | undefined;
/**
 * True when a strict gate record says no_go. The engine then advances only on a ticket that
 * approval_checkpoint issued for this run and step; the workflow_step handler validates and
 * consumes it (a non-empty string is not enough). No state boolean exempts it (ADR-0033).
 */
export declare function noGoTicketRequired(state: Record<string, unknown>): boolean;
/**
 * media_director IP and likeness gate (ADR-0031). Runs in every mode, not only under strict
 * records: a failed or open clearance never advances. A record must carry verdict "proceed",
 * which the human gives only after the subject is original or licensed. A bare `true` still
 * passes in default mode; strict records require a workflow_confirm record (see above).
 */
export declare function ipClearanceError(step: number, state: Record<string, unknown>, requiredFromState: string[]): string | undefined;
