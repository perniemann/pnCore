export declare const defaultGateLogPath = ".pncore/gate-log.jsonl";
export type WorkflowGateType = "skeptic" | "plan" | "design" | "discovery";
export type WorkflowGateVerdict = "proceed" | "revise" | "conditional_go";
export type WorkflowConfirmGateInput = {
    question: string;
    options: string[];
    context?: string;
    gate_type?: WorkflowGateType;
    verdict?: WorkflowGateVerdict;
    must_fix_summary?: string;
    run_id?: string;
    workflowType?: string;
    step?: number;
    path?: string;
    /** State key → sha256 of the approved value, computed by the server (ADR-0038). */
    approved?: Record<string, string>;
};
export declare function validateWorkflowConfirmGate(input: WorkflowConfirmGateInput, strict?: boolean): string | null;
/** Keep gate log paths within process.cwd() (same policy as gate_log_append). */
export declare function resolveUnderCwd(filePath: string, cwd?: string): {
    resolved: string;
} | {
    error: string;
};
export type WorkflowGateLogEntry = {
    timestamp: string;
    gate_type: WorkflowGateType;
    gate_id: string;
    verdict?: WorkflowGateVerdict;
    outcome: string;
    question: string;
    options: string[];
    context?: string;
    must_fix_summary?: string;
    /** Binding (ADR-0033): the run, workflow type and step this gate belongs to. */
    run_id?: string;
    workflow_type?: string;
    step?: number;
    /** State key → sha256 of the value this gate approved, computed by the server (ADR-0038). */
    approved?: Record<string, string>;
};
export declare function appendWorkflowGateLog(entry: WorkflowGateLogEntry, filePath?: string, cwd?: string): {
    ok: true;
    path: string;
} | {
    error: string;
};
export declare function createWorkflowGateLogEntry(input: WorkflowConfirmGateInput): WorkflowGateLogEntry;
