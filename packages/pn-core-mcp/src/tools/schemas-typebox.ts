import { Type, type TSchema } from "typebox";

const WORKFLOW_TYPES = [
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
] as const;

const workflowTypeSchema = Type.Union(WORKFLOW_TYPES.map((v) => Type.Literal(v)));

const HARNESS_IDS = ["cursor", "claude_code", "codex", "pi"] as const;
const harnessIdSchema = Type.Union(HARNESS_IDS.map((v) => Type.Literal(v)));

const runIdOpt = Type.Optional(
  Type.String({ description: "Workflow run_id from workflow_step; include for correlation" })
);

export const typeboxSchemas: Record<string, TSchema> = {
  health: Type.Object({}),
  project_context: Type.Object({
    mode: Type.Optional(Type.Union([Type.Literal("operator"), Type.Literal("agent")])),
    run_id: Type.Optional(Type.String()),
    state_path: Type.Optional(Type.String()),
    max_trail: Type.Optional(Type.Integer({ minimum: 1, maximum: 80 })),
    max_tokens: Type.Optional(Type.Integer({ minimum: 200, maximum: 200_000 })),
  }),
  list_workflow_types: Type.Object({}),
  harness_detect: Type.Object({
    harness: Type.Optional(harnessIdSchema),
  }),
  harness_scaffold: Type.Object({
    harnesses: Type.Optional(Type.Array(harnessIdSchema, { minItems: 1 })),
    project: Type.Object({
      name: Type.String({ minLength: 1 }),
      goal: Type.Optional(Type.String()),
      stack: Type.Optional(Type.String()),
      scope: Type.Optional(Type.String()),
      constraints: Type.Optional(Type.Array(Type.String())),
    }),
    include: Type.Optional(
      Type.Array(
        Type.Union([
          Type.Literal("project_context"),
          Type.Literal("project_skill"),
          Type.Literal("no_trailers_rule"),
          Type.Literal("mcp_config"),
        ])
      )
    ),
    dryRun: Type.Optional(Type.Boolean()),
    overwrite: Type.Optional(Type.Boolean()),
  }),
  suggest_model_tier: Type.Object({
    workflowType: Type.Optional(workflowTypeSchema),
    step: Type.Optional(Type.Integer({ minimum: 0 })),
    role: Type.Optional(
      Type.Union([
        Type.Literal("explorer"),
        Type.Literal("builder"),
        Type.Literal("core_builder"),
        Type.Literal("mechanical"),
        Type.Literal("judge"),
        Type.Literal("checker"),
        Type.Literal("skeptic"),
        Type.Literal("first_reviewer"),
        Type.Literal("delta_reviewer"),
        Type.Literal("orchestrator"),
      ])
    ),
    harness: Type.Optional(harnessIdSchema),
  }),
  list_skills: Type.Object({
    category: Type.Optional(Type.String()),
    filter: Type.Optional(Type.String()),
    limit: Type.Optional(Type.Integer({ minimum: 0 })),
  }),
  get_skill: Type.Object({
    id: Type.String(),
    run_id: runIdOpt,
  }),
  list_agents: Type.Object({
    include: Type.Optional(
      Type.Union([Type.Literal("external"), Type.Literal("internal"), Type.Literal("all")])
    ),
  }),
  get_agent: Type.Object({
    id: Type.String(),
    run_id: runIdOpt,
  }),
  list_commands: Type.Object({}),
  get_command: Type.Object({
    id: Type.String(),
    run_id: runIdOpt,
  }),
  list_rules: Type.Object({}),
  get_rule: Type.Object({
    id: Type.String(),
    run_id: runIdOpt,
  }),
  workflow_step: Type.Object({
    workflowType: workflowTypeSchema,
    step: Type.Integer({ minimum: 0 }),
    state: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  }),
  report_usage: Type.Object({
    workflowType: workflowTypeSchema,
    step: Type.Integer({ minimum: 0 }),
    inputTokens: Type.Integer({ minimum: 0 }),
    outputTokens: Type.Integer({ minimum: 0 }),
    costUsd: Type.Optional(Type.Number({ minimum: 0 })),
    latencyMs: Type.Optional(Type.Number({ minimum: 0 })),
    run_id: Type.Optional(Type.String()),
    path: Type.Optional(Type.String()),
    requestModel: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    responseModel: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    reasoningEffort: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
    workerId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    modelTier: Type.Optional(
      Type.Union([
        Type.Literal("fast"),
        Type.Literal("standard"),
        Type.Literal("premium"),
        Type.Literal("premium_thinking"),
        Type.Literal("long_horizon"),
      ])
    ),
    observedBy: Type.Optional(
      Type.Union([Type.Literal("agent_claim"), Type.Literal("unavailable")])
    ),
  }),
  workflow_handoff_append: Type.Object({
    run_id: Type.String({ minLength: 1 }),
    step: Type.Integer({ minimum: 0 }),
    summary: Type.String({ minLength: 1, maxLength: 4000 }),
    path: Type.Optional(Type.String()),
  }),
  workflow_confirm: Type.Object({
    question: Type.String(),
    options: Type.Array(Type.String(), { minItems: 1, maxItems: 10 }),
    context: Type.Optional(Type.String()),
    gate_type: Type.Optional(
      Type.Union([
        Type.Literal("skeptic"),
        Type.Literal("plan"),
        Type.Literal("design"),
        Type.Literal("discovery"),
      ])
    ),
    verdict: Type.Optional(
      Type.Union([Type.Literal("proceed"), Type.Literal("revise"), Type.Literal("conditional_go")])
    ),
    must_fix_summary: Type.Optional(Type.String()),
    run_id: Type.Optional(Type.String()),
    workflowType: Type.Optional(workflowTypeSchema),
    step: Type.Optional(Type.Integer({ minimum: 0 })),
    path: Type.Optional(Type.String()),
    approves: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  }),
  approval_checkpoint: Type.Object({
    approval_token: Type.String(),
    action_label: Type.String(),
    workflow_type: Type.Optional(workflowTypeSchema),
    workflow_step: Type.Optional(Type.Integer({ minimum: 0 })),
    run_id: Type.Optional(Type.String()),
  }),
  gate_log_append: Type.Object({
    gate_type: Type.String({ minLength: 1 }),
    workflowType: workflowTypeSchema,
    step: Type.Integer({ minimum: 0 }),
    outcome: Type.String({ minLength: 1 }),
    action_label: Type.Optional(Type.String()),
    run_id: Type.Optional(Type.String()),
    path: Type.Optional(Type.String()),
  }),
  workflow_state_save: Type.Object({
    state: Type.Record(Type.String(), Type.Unknown()),
    path: Type.Optional(Type.String()),
    run_id: Type.Optional(Type.String({ minLength: 1 })),
    step: Type.Optional(Type.Integer({ minimum: 0 })),
    summary: Type.Optional(Type.String({ minLength: 1, maxLength: 4000 })),
    expected_revision: Type.Optional(Type.Integer({ minimum: 0 })),
    handoff_path: Type.Optional(Type.String()),
    history: Type.Optional(Type.Boolean()),
    overwrite_run: Type.Optional(Type.Boolean()),
  }),
  workflow_state_load: Type.Object({
    path: Type.Optional(Type.String()),
  }),
  paperclip_issue: Type.Object({
    action: Type.Union([Type.Literal("checkout"), Type.Literal("comment"), Type.Literal("update")]),
    issueId: Type.Optional(Type.String()),
    body: Type.Optional(Type.String()),
    status: Type.Optional(
      Type.Union([
        Type.Literal("backlog"),
        Type.Literal("todo"),
        Type.Literal("in_progress"),
        Type.Literal("in_review"),
        Type.Literal("done"),
        Type.Literal("blocked"),
        Type.Literal("cancelled"),
      ])
    ),
    comment: Type.Optional(Type.String()),
  }),
  workflow_verify: Type.Object({
    run_id: Type.String({ minLength: 1 }),
    commandId: Type.Optional(Type.String({ minLength: 1 })),
    argv: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })),
    contract: Type.Optional(Type.String()),
    cwd: Type.Optional(Type.String()),
    timeoutMs: Type.Optional(Type.Integer({ minimum: 1000, maximum: 300000 })),
    candidate_id: Type.Optional(Type.String()),
    workflowType: Type.Optional(workflowTypeSchema),
    step: Type.Optional(Type.Integer({ minimum: 0 })),
    inputs: Type.Optional(
      Type.Array(
        Type.Object({
          path: Type.String({ minLength: 1 }),
          sha256: Type.Optional(Type.String({ pattern: "^[a-fA-F0-9]{64}$" })),
          access: Type.Optional(
            Type.Union([Type.Literal("read"), Type.Literal("write"), Type.Literal("execute")])
          ),
        }),
        { maxItems: 50 }
      )
    ),
    env_required: Type.Optional(
      Type.Array(Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$" }), { maxItems: 50 })
    ),
    preflight_only: Type.Optional(Type.Boolean()),
    owner: Type.Optional(Type.String({ maxLength: 200 })),
  }),
  workflow_run_query: Type.Object({
    run_id: Type.String({ minLength: 1 }),
    kinds: Type.Optional(
      Type.Array(
        Type.Union([
          Type.Literal("verify"),
          Type.Literal("acceptance"),
          Type.Literal("preflight"),
          Type.Literal("handoff"),
          Type.Literal("gate"),
          Type.Literal("usage"),
          Type.Literal("step"),
          Type.Literal("load"),
        ])
      )
    ),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
    path: Type.Optional(Type.String()),
    timeline: Type.Optional(Type.Boolean()),
  }),
};

export const PN_CORE_TOOL_NAMES = Object.keys(typeboxSchemas);
