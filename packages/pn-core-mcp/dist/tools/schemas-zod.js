import { z } from "zod";
import { runIdOptArg } from "./tool-runtime.js";
/** Public workflow types exposed to workflow_step and related tools. */
export const workflowTypeEnum = z.enum([
    "design",
    "full_dev",
    "project_kickoff",
    "prompt_optimize",
    "frontend_audit",
    "backend_audit",
    "image_create",
    "visual_tweak",
    "game_feature",
    "engine_feature",
    "fsi_analyst_draft",
    "business_strategy",
    "media_director",
    "feature_program",
    "implementation_tournament",
]);
export const workflowGateTypeEnum = z
    .enum(["skeptic", "plan", "design", "discovery"])
    .optional()
    .describe("Gate kind for audit log (default plan). Use skeptic after pn-skeptic-challenge.");
export const workflowGateVerdictEnum = z
    .enum(["proceed", "revise", "conditional_go"])
    .optional()
    .describe("Skeptic or plan verdict; required context when gate_type=skeptic and verdict=revise.");
export const healthSchema = {};
export const projectContextSchema = {
    mode: z
        .enum(["operator", "agent"])
        .optional()
        .describe("operator = counts, resume, drift summary; agent = full artifact list + JSONL trail (default agent)"),
    run_id: z
        .string()
        .optional()
        .describe("Optional run_id; explicit selection. Without it the state file's run_id is selected only when no other source (run log, handoff log, last save) disagrees; see consistency.mismatches"),
    state_path: z
        .string()
        .optional()
        .describe("Optional workflow state path (same as workflow_state_save path); default PNCORE_STATE_PATH, then .pncore/workflow-state.json; must be within the workspace"),
    max_trail: z
        .number()
        .int()
        .min(1)
        .max(80)
        .optional()
        .describe("Max trail lines in agent mode (default 20)"),
    max_tokens: z
        .number()
        .int()
        .min(200)
        .max(200_000)
        .optional()
        .describe("Token budget (chars ÷ 4) for the packet. When set, sections are shrunk/dropped in a fixed order (trail oldest-first, settled artifacts' notes, settled artifacts, pointers, trail, artifacts, drift notes) until it fits; `budget.steps` lists what was cut. Drift, next_incomplete, resume, counts are never dropped."),
};
export const listWorkflowTypesSchema = {};
export const harnessIdEnum = z.enum(["cursor", "claude_code", "codex", "pi"]);
export const harnessDetectSchema = {
    harness: harnessIdEnum
        .optional()
        .describe("Return the layout for one harness only. Omit to detect the active harness(es) and return all layouts."),
};
export const harnessScaffoldSchema = {
    harnesses: z
        .array(harnessIdEnum)
        .min(1)
        .optional()
        .describe("Target harnesses. Default: detected via PNCORE_HARNESS, process env, then workspace folders. Error when nothing is detected and this is omitted."),
    project: z
        .object({
        name: z.string().min(1),
        goal: z.string().optional(),
        stack: z.string().optional(),
        scope: z.string().optional(),
        constraints: z.array(z.string()).optional(),
    })
        .describe("Project facts written into project-context and the project skill."),
    include: z
        .array(z.enum(["project_context", "project_skill", "no_trailers_rule", "mcp_config"]))
        .optional()
        .describe("Artifacts to generate. Default: project_context, project_skill, no_trailers_rule. mcp_config adds the pn-core server entry (Cursor .cursor/mcp.json, Claude .mcp.json, Codex .codex/config.toml, Pi .pi/settings.json packages)."),
    dryRun: z
        .boolean()
        .optional()
        .describe("Return the file plan with full contents and write nothing (default false)."),
    overwrite: z
        .boolean()
        .optional()
        .describe("Replace existing generated files (default false: existing files are skipped)."),
};
export const suggestModelTierSchema = {
    workflowType: workflowTypeEnum
        .optional()
        .describe("Workflow type (same as workflow_step). Required unless role is set."),
    step: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Specific step index. Omit to get the full per-step table for this workflow."),
    role: z
        .enum([
        "explorer",
        "builder",
        "core_builder",
        "mechanical",
        "judge",
        "checker",
        "skeptic",
        "first_reviewer",
        "delta_reviewer",
        "orchestrator",
    ])
        .optional()
        .describe("Subagent role tier. Heaviest only where it pays: core_builder, skeptic, first_reviewer (first review of a risky slice) = premium; judge = premium_thinking; orchestrator = long_horizon. builder (proven foundation) and checker = standard. explorer, mechanical (imports, tooltips, docs, small repairs) and delta_reviewer = fast. When set, workflowType/step are optional."),
    harness: harnessIdEnum
        .optional()
        .describe("Name models for this harness. Omit to use the detected harness (PNCORE_HARNESS > process env > workspace; cursor when none)."),
};
export const listSkillsSchema = {
    category: z
        .string()
        .optional()
        .describe("Filter by category folder (e.g. frontend, backend, gamedev, media, orchestration, ci, discipline, integrations, learning, marketing, pm, review, support, plugin, fsi)"),
    filter: z
        .string()
        .optional()
        .describe("Keyword filter — matches against id, name, and description (case-insensitive)"),
    limit: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Max results to return. 0 = all skills (no limit). Omit for default behavior."),
};
export const getSkillSchema = {
    id: z
        .string()
        .describe("Skill id (e.g. pn-discovery-questionnaire, pn-writing-plans, pn-image-creator, pn-frontend-design-philosophy)"),
    run_id: runIdOptArg,
};
export const listAgentsSchema = {
    include: z
        .enum(["external", "internal", "all"])
        .optional()
        .describe("Which agents to include: 'external' (default, public-facing), 'internal' (orchestration-only), or 'all'"),
};
export const getAgentSchema = {
    id: z
        .string()
        .describe("Agent id (e.g. pn-project-builder, pn-reviewer, pn-skeptic, pn-frontend-developer)"),
    run_id: runIdOptArg,
};
export const listCommandsSchema = {};
export const getCommandSchema = {
    id: z
        .string()
        .describe("Command id (e.g. pn-build, pn-new, pn-design, pn-setup, pn-backend-audit)"),
    run_id: runIdOptArg,
};
export const listRulesSchema = {};
export const getRuleSchema = {
    id: z
        .string()
        .describe("Rule id (e.g. pn-react, pn-nextjs, pn-build-gate, pn-mcp-proactive, pn-no-cursor-commit-trailers)"),
    run_id: runIdOptArg,
};
export const workflowStepSchema = {
    workflowType: workflowTypeEnum.describe("Workflow type: design (6), full_dev (7), project_kickoff (8), prompt_optimize (3), frontend_audit (3), backend_audit (7), image_create (5; state.imageSpec.format: png or svg), visual_tweak (4), game_feature (5), engine_feature (5; requires state.engine: 'unreal'|'godot'), fsi_analyst_draft (6), business_strategy (9), media_director (7), feature_program (6; requires featureProgram: true), implementation_tournament (6; requires bestOfN.enabled: true)"),
    step: z.number().int().min(0).describe("Current step number (0 = start)"),
    state: z
        .record(z.string(), z.unknown())
        .default({})
        .describe("State object: run_id? (UUID; echo on every call after first), request?, intent? (full_auto|design_focused|involved), discoverySpec?, priorArt?, plan?, skepticPassed?, specialistList?, routeConfirmed?, specialistSequentialComplete?, taskResults?, mergeComplete?, pncoreHumanGateTicket? (mandatory human gates when env PNCORE_REQUIRE_APPROVAL_FOR_WORKFLOWS includes this workflow), etc."),
};
export const reportUsageSchema = {
    workflowType: workflowTypeEnum.describe("Workflow type (same as workflow_step)"),
    step: z.number().int().min(0).describe("Step number"),
    inputTokens: z.number().int().min(0).describe("Input token count"),
    outputTokens: z.number().int().min(0).describe("Output token count"),
    costUsd: z.number().min(0).optional().describe("Cost in USD (optional)"),
    latencyMs: z.number().min(0).optional().describe("Latency in milliseconds (optional)"),
    run_id: z.string().optional().describe("Workflow run_id from workflow_step; include for totals"),
    path: z
        .string()
        .optional()
        .describe("Optional file path to append to (e.g. .pncore/usage.jsonl); must be within process cwd"),
    requestModel: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe("Model the agent asked for (OTel gen_ai.request.model)"),
    responseModel: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe("Model that answered, as the harness reported it (OTel gen_ai.response.model); omit when the harness does not expose it"),
    reasoningEffort: z
        .string()
        .min(1)
        .max(40)
        .optional()
        .describe("Reasoning effort / thinking level requested (e.g. low, medium, high)"),
    workerId: z
        .string()
        .min(1)
        .max(200)
        .optional()
        .describe("Subagent / worker id that produced the usage"),
    modelTier: z
        .enum(["fast", "standard", "premium", "premium_thinking", "long_horizon"])
        .optional()
        .describe("Model tier the worker was routed to (from suggestedModelTier or subagentTierHints); with workerId and costUsd it gives the per-worker cost rollup"),
    observedBy: z
        .enum(["agent_claim", "unavailable"])
        .optional()
        .describe("Provenance of the model fields: agent_claim (default when any is set) or unavailable (the harness exposes no model). 'hook' is reserved for lines written by a harness hook and cannot be set here"),
};
export const workflowHandoffAppendSchema = {
    run_id: z.string().min(1).describe("Echo run_id from workflow_step"),
    step: z.number().int().min(0).describe("Workflow step index just completed"),
    summary: z.string().min(1).max(4000).describe("Short summary (max 4000 chars)"),
    path: z
        .string()
        .optional()
        .describe("Optional JSONL path (default .pncore/workflow-handoff.jsonl)"),
};
export const workflowConfirmSchema = {
    question: z
        .string()
        .describe("The confirmation question to present (e.g. 'Skeptic pass: apply revisions and proceed?')"),
    options: z
        .array(z.string())
        .min(1)
        .max(10)
        .describe("Option labels (e.g. ['proceed', 'revise_plan', 'add_correction']). Avoid yes/no-only when real choices exist."),
    context: z.string().optional().describe("Optional context or summary to include"),
    gate_type: workflowGateTypeEnum,
    verdict: workflowGateVerdictEnum,
    must_fix_summary: z
        .string()
        .optional()
        .describe("Short must-fix list for revise gates (satisfies context when gate_type=skeptic)"),
    run_id: z
        .string()
        .optional()
        .describe("run_id of the workflow run this gate belongs to. Required under strict gate records (ADR-0033): the gate then backs only this run."),
    workflowType: workflowTypeEnum
        .optional()
        .describe("Workflow type the gate belongs to (required under strict gate records)"),
    step: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Workflow step that asks this gate (required under strict gate records); the gate backs this or a later step"),
    path: z
        .string()
        .optional()
        .describe("Optional JSONL path for gate audit log (default .pncore/gate-log.jsonl)"),
    approves: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("State key → the exact value this gate approves (e.g. { plan } or { shotPlan, pipelineSpec }). The server logs its sha256 and refuses a later step of the run whose state value differs (ADR-0038)."),
};
export const approvalCheckpointSchema = {
    approval_token: z
        .string()
        .describe("Must match PNCORE_APPROVAL_TOKEN on the server (user provides this value)"),
    action_label: z
        .string()
        .describe("Short label for the gated action (e.g. delete_prod_data, publish_release)"),
    workflow_type: workflowTypeEnum
        .optional()
        .describe("Optional. When set with workflow_step, issues a human-gate ticket for workflow_step after token validates."),
    workflow_step: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Optional. Step index for the ticket (same as workflow_step tool argument)."),
    run_id: z
        .string()
        .optional()
        .describe("Required when issuing a human-gate ticket (workflow_type + workflow_step). Ties the ticket to this workflow run_id; workflow_step state must echo the same run_id when consuming."),
};
export const gateLogAppendSchema = {
    gate_type: z.string().min(1).describe("Gate kind (e.g. human, model, approval_checkpoint)"),
    workflowType: workflowTypeEnum.describe("Workflow type"),
    step: z.number().int().min(0).describe("Step index"),
    outcome: z.string().min(1).describe("Short outcome (e.g. approved, rejected, skipped)"),
    action_label: z.string().optional().describe("Optional label (e.g. from approval_checkpoint)"),
    run_id: z.string().optional().describe("Optional workflow run_id for correlation"),
    path: z
        .string()
        .optional()
        .describe("Optional JSONL path (default .pncore/gate-log.jsonl); must be within process cwd"),
};
export const workflowStateSaveSchema = {
    state: z
        .record(z.string(), z.unknown())
        .describe("State object (same shape passed to workflow_step)"),
    path: z
        .string()
        .optional()
        .describe("Optional file path; default PNCORE_STATE_PATH, then .pncore/workflow-state.json; must be within process cwd"),
    run_id: z
        .string()
        .min(1)
        .optional()
        .describe("Commit mode (with step + summary): binds the save to this run; the state file must hold the same run unless overwrite_run is true"),
    step: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Commit mode: workflow step index just completed"),
    summary: z
        .string()
        .min(1)
        .max(4000)
        .optional()
        .describe("Commit mode: handoff summary appended to the handoff log with the new revision (replaces a separate workflow_handoff_append)"),
    expected_revision: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Commit mode: revision you loaded (meta.revision from workflow_state_load; 0 for a new file). A mismatch returns REVISION_CONFLICT and writes nothing"),
    handoff_path: z
        .string()
        .optional()
        .describe("Commit mode: handoff JSONL path (default PNCORE_HANDOFF_LOG or .pncore/workflow-handoff.jsonl)"),
    history: z
        .boolean()
        .optional()
        .describe("Commit mode: append the prior state to <path>.history.jsonl before replacing it"),
    overwrite_run: z
        .boolean()
        .optional()
        .describe("Commit mode: replace a state file that holds a different run (otherwise RUN_MISMATCH)"),
};
export const workflowStateLoadSchema = {
    path: z
        .string()
        .optional()
        .describe("Optional file path; default .pncore/workflow-state.json; must be within process cwd"),
};
export const paperclipIssueSchema = {
    action: z
        .enum(["checkout", "comment", "update"])
        .describe("checkout = POST /api/issues/:id/checkout (before work); comment = POST /api/issues/:id/comments (needs body); update = PATCH /api/issues/:id (needs status)"),
    issueId: z.string().optional().describe("Issue ID; defaults to PAPERCLIP_ISSUE_ID when set"),
    body: z
        .string()
        .optional()
        .describe("action comment: comment body (markdown); supports @mentions per Paperclip docs"),
    status: z
        .enum(["backlog", "todo", "in_progress", "in_review", "done", "blocked", "cancelled"])
        .optional()
        .describe("action update: new status (done = workflow complete)"),
    comment: z
        .string()
        .optional()
        .describe("action update: optional comment with the update (summary of work)"),
};
export const workflowVerifySchema = {
    run_id: z.string().min(1).describe("Workflow run_id from workflow_step"),
    commandId: z
        .string()
        .min(1)
        .optional()
        .describe("Catalog id (npm_test, npm_test_full, npm_validate, ruff_check, pytest)"),
    argv: z
        .array(z.string().min(1))
        .min(1)
        .optional()
        .describe("Free-form argv when disposeVerifyAllowArgv is on; no shell"),
    contract: z
        .string()
        .optional()
        .describe("media_conform only: path to the media contract JSON a gate of this run approved (approves { mediaContract }). The server reads output paths and targets from it (ADR-0039)."),
    cwd: z.string().optional().describe("Working directory; must stay inside process cwd"),
    timeoutMs: z.number().int().min(1000).max(300000).optional().describe("Timeout in ms (capped)"),
    candidate_id: z.string().optional().describe("Tournament path id (path-a, path-b, path-c)"),
    workflowType: workflowTypeEnum.optional().describe("Optional workflow type for attestation bind"),
    step: z.number().int().min(0).optional().describe("Optional workflow step for attestation bind"),
    inputs: z
        .array(z.object({
        path: z.string().min(1).describe("File or directory relative to cwd; inside the workspace"),
        sha256: z
            .string()
            .regex(/^[a-fA-F0-9]{64}$/)
            .optional()
            .describe("Expected content hash (files only)"),
        access: z.enum(["read", "write", "execute"]).optional(),
    }))
        .max(50)
        .optional()
        .describe("Preflight: inputs the command needs, checked immediately before spawn; a failed check returns failureClass missing_input and launches nothing"),
    env_required: z
        .array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/))
        .max(50)
        .optional()
        .describe("Preflight: environment variable names the command needs. Each must be set in the MCP server env and listed by the operator in PNCORE_VERIFY_PASS_ENV (PNCORE_* never qualifies); the value reaches the command and is redacted from stdoutTail/stderrTail"),
    preflight_only: z
        .boolean()
        .optional()
        .describe("Run only the preflight (command on PATH, inputs, env) and record it; never spawns, so it works without disposeVerify"),
    owner: z
        .string()
        .max(200)
        .optional()
        .describe("Who owns fixing a missing input (recorded on the receipt)"),
};
export const workflowRunQuerySchema = {
    run_id: z.string().min(1).describe("run_id from workflow_step / workflow_verify"),
    kinds: z
        .array(z.enum(["verify", "acceptance", "preflight", "handoff", "gate", "usage", "step", "load"]))
        .optional()
        .describe("Event kinds to include (default: verify + acceptance). preflight = workflow_verify input/env/command checks. step = workflow_step spans from workflow-runs.jsonl (stepIndex, sinceLastStepMs, engineMs, routing); load = get_* loads from skill-load-log.jsonl; usage / handoff / gate = the matching .pncore trails."),
    limit: z.number().int().min(1).max(200).optional().describe("Max events (default 80)"),
    path: z
        .string()
        .optional()
        .describe("Optional run-events JSONL path (default .pncore/run-events.jsonl)"),
    timeline: z
        .boolean()
        .optional()
        .describe("Also return a per-step timeline joining every trail by run_id: loads, usage, handoff, gates, verify per step; totals; slowest step by agent wall time; wallMs; accepted."),
};
export const contextArgSchema = {
    context: z.string().optional().describe("Additional context or user request to include"),
};
