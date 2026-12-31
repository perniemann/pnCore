/**
 * Deterministic workflow definitions.
 * Control flow lives here; the LLM assists each step but does not decide sequence.
 * 2026 best practice: "Gating LLM invocation behind deterministic routing decisions."
 */
import type { Acceptance } from "./acceptance.js";
import { type MediaConformFact } from "./media-models.js";
import { type OrchestrationMode } from "./orchestration-lead.js";
import { type HarnessId } from "./harness.js";
import { type ModelHarnessSource, type ModelTier, type SubagentRole, type SuggestedModelTier } from "./model-tiers.js";
export type WorkflowType = "design" | "full_dev" | "project_kickoff" | "prompt_optimize" | "frontend_audit" | "backend_audit" | "image_create" | "visual_tweak" | "game_feature" | "engine_feature" | "unreal_feature" | "godot_feature" | "fsi_analyst_draft" | "business_strategy" | "media_director" | "feature_program" | "implementation_tournament";
export type GateType = "human" | "model";
/** Intent from pn-new: full_auto (few gates), design_focused (design workflow), involved (strict gates at every step). */
export type WorkflowIntent = "full_auto" | "design_focused" | "involved";
export interface StepDef {
    instruction: string;
    gate: GateType;
    nextStep: number;
    requiredFromState: string[];
    /**
     * Suggested LLM model tier for the work this step asks of the model.
     * Defaults to "standard" when omitted. See model-tiers.ts.
     */
    modelTier?: ModelTier;
    /** Short, step-specific rationale shown in the inline hint. Falls back to TIER_META.description. */
    tierRationale?: string;
}
export interface WorkflowTask {
    id: string;
    instruction: string;
    agentId: string;
    /** When orchestrator-lead mode is active, preferred subagent tier for Task delegation. */
    suggestedSubagentTier?: SuggestedModelTier;
}
export interface WorkflowStepResult {
    instruction: string;
    nextStep: number;
    requiredInputs: string[];
    gate: GateType;
    done?: boolean;
    parallel?: boolean;
    tasks?: WorkflowTask[];
    /** Present when full_dev step 5 requires merge reconciliation before review, step 3 GitHub Issues phase, or tournament phases. */
    workflowPhase?: "merge" | "github_issues" | "probe" | "tournament_fanout" | "tournament_gate" | "tournament_judge" | "tournament_handoff";
    /**
     * Suggested LLM model tier for the work this step asks of the model.
     * Always populated; mirrors the inline hint that is prepended to
     * `instruction` when tier !== "standard".
     */
    suggestedModelTier?: SuggestedModelTier;
    /** lead = long_horizon orchestrator; light_delegate = premium+parallel; implementer = default. */
    orchestrationMode?: OrchestrationMode;
    /** Subagent tier hints when orchestrationMode is lead or light_delegate. */
    subagentTierHints?: Partial<Record<SubagentRole, SuggestedModelTier>>;
    /**
     * Server-computed earned acceptance (disposeVerify / typed gates). full_dev step 6 returns
     * "unearned" when neither disposeVerify nor strictSkepticGates is on: nothing was attested,
     * so nothing is accepted or rejected on the server's behalf and no acceptance event is written.
     */
    acceptance?: Acceptance | "unearned";
}
/** Internal engine step keys — not exposed on workflowTypeEnum. */
export declare const INTERNAL_ENGINE_WORKFLOW_TYPES: readonly ["unreal_feature", "godot_feature"];
export declare const workflowSteps: Record<WorkflowType, StepDef[]>;
/** Workflow types exposed via MCP tools (workflowTypeEnum). */
export declare const PUBLIC_WORKFLOW_TYPES: WorkflowType[];
/**
 * Resolve the model tier for a (workflowType, step) pair, applying per-step
 * overrides and global tier aliases from features.json / PNCORE_FEATURES.
 * Used by the suggest_model_tier MCP tool and by withTierHint() below.
 */
export declare function resolveStepTier(workflowType: WorkflowType, step: number, model?: ModelHarness): SuggestedModelTier | null;
export type ModelHarness = {
    harness: HarnessId;
    source: ModelHarnessSource;
};
/**
 * Harness whose model ids the hints name (ADR-0030): PNCORE_HARNESS, then process env, then
 * workspace folders (same precedence as harness_detect); Cursor when nothing is detected.
 */
export declare function modelHarness(opts?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    harness?: HarnessId;
}): ModelHarness;
/** True when this step answers a failed skepticOutputPassed by sending the run back to build. */
export declare function loopsBackOnFailedOutput(workflowType: string, step: number): boolean;
export declare function failedGateKey(workflowType: string, step: number, state: Record<string, unknown>, requiredFromState: readonly string[]): string | undefined;
/** Minutes a feasibility probe may run before its stop rule ends it. */
export declare const PROBE_BUDGET_MINUTES = 15;
/** Build-entry step (probe runs here when state.probe is true) and the plan step a stop returns to. */
export declare const PROBE_STEPS: Partial<Record<WorkflowType, {
    step: number;
    planStep: number;
}>>;
export type ProbeResult = {
    verdict: "go" | "stop";
    target: string;
    stopRule: string;
    minutes: number;
    evidence: string;
};
/** Error text when `v` is not a usable probeResult record, else undefined. */
export declare function probeResultError(v: unknown): string | undefined;
/**
 * Step-0 instruction when the user supplied a complete brief (state.briefProvided). Returns
 * null when the workflow has no brief path or the brief flag is off.
 */
export declare function briefStep0(workflowType: WorkflowType, state: Record<string, unknown>): {
    instruction: string;
} | {
    error: string;
} | null;
/**
 * Facts the engine owns and the model cannot write (ADR-0033). `loopCount` is the number of
 * loop-backs the run log served at this step; `capApproved` is true only when the handler consumed
 * an approval_checkpoint ticket for this run and step on this call. `gateProblems` maps a gate key
 * to why its record is not proven by the gate log (ADR-0034); absent means nothing was checked.
 */
export type StepEngineFacts = {
    loopCount?: number;
    capApproved?: boolean;
    gateProblems?: Readonly<Record<string, string>>;
    /**
     * media_director step 5 with disposeVerify on: the latest media_conform report on the contract
     * a gate of this run approved (ADR-0039). The handler computes it; absent means not checked.
     */
    mediaConform?: MediaConformFact;
};
/** A loop cap refusal; the handler answers it with a consumed approval ticket or refuses. */
export type CapReachedError = {
    error: string;
    capReached: true;
};
export declare function isCapReached(r: unknown): r is CapReachedError;
export declare function getWorkflowStep(workflowType: WorkflowType, step: number, state: Record<string, unknown>, engineFacts?: StepEngineFacts): WorkflowStepResult | {
    error: string;
} | CapReachedError;
