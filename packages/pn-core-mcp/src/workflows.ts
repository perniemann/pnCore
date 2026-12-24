/**
 * Deterministic workflow definitions.
 * Control flow lives here; the LLM assists each step but does not decide sequence.
 * 2026 best practice: "Gating LLM invocation behind deterministic routing decisions."
 */

import { getResource } from "./content.js";
import {
  disposeVerifyEnabled,
  loadBestOfNFeatures,
  loadFeatures,
  typedEnvelopesEnabled,
} from "./features.js";
import { applyTournamentDisposeVerify } from "./dispose-verify-bind.js";
import { validateTaskResults } from "./specialist-envelopes.js";
import type { Acceptance } from "./acceptance.js";
import { fullDevAcceptance } from "./delivery-acceptance.js";
import { mediaModelError } from "./media-models.js";
import {
  applySkepticGateStateChecks,
  ipClearanceError,
  isNoGoRecord,
  isSkepticGateRecord,
} from "./skeptic-gate-state.js";
import { debug } from "./debug.js";
import { applyOrchestrationLead, type OrchestrationMode } from "./orchestration-lead.js";
import { detectHarness, type HarnessId } from "./harness.js";
import {
  applyTierAlias,
  buildSuggestedTier,
  isModelTier,
  renderTierHint,
  type ModelHarnessSource,
  resolveTournamentBuilderModel,
  type ModelTier,
  type SubagentRole,
  type SuggestedModelTier,
} from "./model-tiers.js";

export type WorkflowType =
  | "design"
  | "full_dev"
  | "project_kickoff"
  | "prompt_optimize"
  | "frontend_audit"
  | "backend_audit"
  | "image_create"
  | "visual_tweak"
  | "game_feature"
  | "engine_feature"
  | "unreal_feature"
  | "godot_feature"
  | "fsi_analyst_draft"
  | "business_strategy"
  | "media_director"
  | "feature_program"
  | "implementation_tournament";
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
  workflowPhase?:
    | "merge"
    | "github_issues"
    | "probe"
    | "tournament_fanout"
    | "tournament_gate"
    | "tournament_judge"
    | "tournament_handoff";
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

/** Terminal-step reminder — only emitted when Paperclip env vars are configured. */
function paperclipWorkflowHint(): string {
  if (!process.env.PAPERCLIP_API_URL || !process.env.PAPERCLIP_API_KEY) return "";
  return " Paperclip: load get_skill('pn-paperclip'); use paperclip_issue({ action: 'checkout' }) before work when governance requires it; when finished, call paperclip_issue({ action: 'update' }) with status done (issueId from context or PAPERCLIP_ISSUE_ID) and an optional comment.";
}

const HANDOFF_AFTER_STEP =
  " After completing this step, checkpoint it in one call: workflow_state_save({ state, run_id: <run_id from the latest workflow_step response>, step: <this step index>, summary: <short bullet summary>, expected_revision: <meta.revision from your last workflow_state_load or the revision your last save returned; 0 for a new file> }) — it appends the handoff line and commits the state under one revision; on REVISION_CONFLICT reload and retry. Only if commit mode is unavailable, call workflow_handoff_append with run_id, this step index, and the summary. Echo run_id on every workflow_step call.";

const GATE_STATE_FROM_CONFIRM =
  " Pass gate keys as structured records from workflow_confirm: { verdict, gate_id, confirmed_at } — not bare true (required when intent is involved or strictSkepticGates is enabled). Call workflow_confirm with run_id, workflowType and step so the gate is bound to this run; one gate_id backs one key. A record with verdict revise never advances: fix the must_fix items and confirm a new gate. In full auto a bare true still passes.";

/** Appended to plan steps whose next step can run the probe phase (ADR-0030). */
const PROBE_OPT_IN =
  " Optional: set probe: true when the plan rests on an unproven tool route or a performance ceiling; the next step then runs a 10-15 minute feasibility probe with a stop rule before any build work.";

function withHandoff(steps: StepDef[]): StepDef[] {
  return steps.map((s) => ({ ...s, instruction: s.instruction + HANDOFF_AFTER_STEP }));
}

const designSteps: StepDef[] = [
  {
    instruction:
      "Load get_skill('pn-discovery-questionnaire'), section 3 (design subsections 3a-3g). Present all subsections. Use ask_question when available. Do not infer. After user answers, call workflow_step(step=1) with state: { discoverySpec }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Structured design Q&A presentation; synthesis happens in step 1.",
  },
  {
    instruction:
      "Load pn-core://reference/design-intent.md. Emit Design Read one-liner and tuning dials (DESIGN_VARIANCE, MOTION_INTENSITY, VISUAL_DENSITY). If narrative intent is present (user asked for a scroll-told story, Design Read is editorial scroll-story, or the brief names a scroll narrative), load get_skill('pn-scroll-narrative') and emit a Narrative Map; do not load it because MOTION_INTENSITY is high. From discoverySpec, produce a design plan (Design Read + dials, narrative-intent yes/no, page mode, typography, tokens, components). Reference get_skill('pn-frontend-design-philosophy') Phase 0 then Phase 1–3. REQUIRED: run get_skill('pn-skeptic-challenge') on the plan — output both plan and skeptic verdict. After user confirms, call workflow_step(step=2) with state: { plan, skepticPassed: <gate record from workflow_confirm>, skepticVerdict }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 2,
    requiredFromState: ["discoverySpec"],
    modelTier: "premium",
    tierRationale: "Design plan + skeptic: page mode, typography, token, and philosophy tradeoffs.",
  },
  {
    instruction:
      "Run pn-assets-manager in batch mode with discoverySpec and plan. Create logo, hero, icons per taxonomy. Do NOT invoke the image_create workflow. Output ASSET_PHASE_FAILED if nothing created; fix and re-run. When done, call workflow_step(step=3) with state: { assetsComplete: true }.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["plan", "skepticPassed", "skepticVerdict"],
    modelTier: "fast",
    tierRationale: "Mechanical asset taxonomy fan-out; image generation is offloaded.",
  },
  {
    instruction:
      "Build the design using get_skill('pn-frontend-design'), get_skill('pn-frontend-design-philosophy'), get_skill('pn-frontend-scaffolding'). If narrative intent is present, also load get_skill('pn-scroll-narrative') and run get_skill('pn-evidence-qa') timeline sampling; do not use the pn-landing-page SaaS recipe for that page. If discoverySpec specifies a component library, enforce library-first via get_skill('pn-ui-component-libraries'). Apply best practices (pn-core://reference/best-practices.md). When page mode is Portfolio, Product marketing, or Editorial, run get_command('pn-preflight') (studio tier if embedded-studio DNA applies; emit N-01–N-04 when narrative intent applies); do not complete on SHIP: NO-GO. When done, call workflow_step(step=4) with state: { buildComplete: true }.",
    gate: "model",
    nextStep: 4,
    requiredFromState: ["plan", "skepticPassed", "skepticVerdict", "assetsComplete"],
  },
  {
    instruction:
      "REQUIRED: Run get_skill('pn-skeptic-challenge') in post-build mode. Review output against plan and philosophy. Output skeptic verdict. After user confirms, call workflow_step(step=5) with state: { skepticOutputPassed: <gate record from workflow_confirm>, skepticOutputVerdict }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 5,
    requiredFromState: ["buildComplete"],
    modelTier: "premium",
    tierRationale:
      "Rigorous post-build critique of built output against plan and aesthetics baseline.",
  },
  {
    instruction:
      "Run get_skill('pn-docs-sync'). Output summary: what was built, skeptic findings, success metrics status. Design workflow complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 5,
    requiredFromState: ["skepticOutputPassed", "skepticOutputVerdict"],
    modelTier: "fast",
    tierRationale: "Mechanical docs-sync and brief terminal summary.",
  },
];

const ANSWERED_FIRST =
  " Before asking, check state and docs/refs/context-index.json pointers: do not re-ask a decision already recorded there; cite where it was answered and ask only what remains.";

const RELEVANT_GUIDANCE_ONLY =
  " Surface only guidance that applies to the files and decisions this run changed; skip checklist items that do not apply and do not re-litigate decisions already recorded in state or context-index pointers. Independent review and integration remain hard gates — relevance filtering never skips them.";

const DELIVERY_LEDGER_STEP =
  "Full-dev workflow complete. Output the final summary as a delivery ledger: { accepted[], implementedUnaccepted[], open[], remainingGates[], evidenceReuse[], nextAction }. Every item is { item, scope, evidence } with scope 'source' (code exists and was reviewed), 'static' (attested verify or tests passed), 'runtime' (exercised in a running environment), or 'product' (a human accepted it against the goal) — the strongest evidence actually observed, never wider. evidenceReuse lists earlier receipts (attestationId, gate_id) you relied on instead of re-running. If this response carries acceptance: 'unearned', the server attested nothing (disposeVerify and strictSkepticGates are off): do not present anything as server-accepted; put the unearned gates under remainingGates. If it carries an acceptance object, no accepted item may claim a scope above acceptance.scope, and acceptance.reasons go under remainingGates.";

const fullDevStep0Base =
  "Load get_skill('pn-discovery-questionnaire'). Present all sections (Technical, Backend tech if applicable, Security, Design, Requirements, Scope). Use ask_question when available. Do not infer for security or backend tech. ALSO ask this exact question and capture the answer into state.includeGenerativeMedia (boolean): \"Does this run involve generative media beyond standard UI placeholders — campaigns, film, ComfyUI/T2V pipelines? (yes/no). If yes, set includeGenerativeMedia: true.\" After user confirms, call workflow_step(step=1) with state: { discoverySpec, includeGenerativeMedia }." +
  ANSWERED_FIRST;
const fullDevStep0Involved =
  "REQUIRED (intent=involved): Load get_skill('pn-discovery-questionnaire'). Present each section ONE BY ONE — wait for user answers before proceeding. Do not infer. Use ask_question per section when available. ALSO ask this exact question and capture the answer into state.includeGenerativeMedia (boolean): \"Does this run involve generative media beyond standard UI placeholders — campaigns, film, ComfyUI/T2V pipelines? (yes/no). If yes, set includeGenerativeMedia: true.\" After all sections answered and confirmed, call workflow_step(step=1) with state: { discoverySpec, intent: 'involved', includeGenerativeMedia }." +
  ANSWERED_FIRST;

const fullDevSteps: StepDef[] = [
  {
    instruction: fullDevStep0Base,
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Structured discovery Q&A; no plan synthesis yet.",
  },
  {
    instruction:
      "If no project-context exists for the active harness (Cursor .cursor/rules/project-context.mdc, Claude Code .claude/rules/project-context.md, Codex/Pi pncore block in AGENTS.md): call harness_detect, then harness_scaffold({ harnesses, project: { name, goal, stack, scope, constraints } from discoverySpec, include: ['project_context'] }) — writes only the detected harness's folder (≤25 lines; triangle tag, pn-build-gate + pn-mcp-proactive references). Then load get_skill('pn-prior-art-research'), run it from discoverySpec, save to docs/research/. Recommend adapt vs build. After user confirms, call workflow_step(step=2) with state: { priorArt }.",
    gate: "human",
    nextStep: 2,
    requiredFromState: ["discoverySpec"],
  },
  {
    instruction:
      "Load get_skill('pn-writing-plans'). Create plan from discoverySpec and priorArt. Save to docs/plans/. Set state.planArtifactPath and state.planSummary (≤800 words). Update the project-context file (or AGENTS.md pncore block) if present. Run get_skill('pn-skeptic-challenge') on the plan — output both. After user confirms, call workflow_step(step=3) with state: { plan, skepticPassed: <gate record from workflow_confirm>, planArtifactPath, planSummary }." +
      GATE_STATE_FROM_CONFIRM +
      " Optional: set **createGithubIssues: true** to run gated GitHub Issue slicing on step 3 (get_skill('pn-github-vertical-slices') via official GitHub MCP) before specialist routing." +
      PROBE_OPT_IN,
    gate: "human",
    nextStep: 3,
    requiredFromState: ["priorArt"],
    modelTier: "premium",
    tierRationale: "Plan writing across full feature scope plus skeptic challenge.",
  },
  {
    instruction:
      "Read pn-core://config/specialists.json. Select specialists and order. REQUIRED inclusions: pn-assets-manager when UI in scope; pn-backend-developer when backend/data layer in scope. OPTIONAL OPT-IN: include pn-generative-media-director ONLY when state.includeGenerativeMedia === true (captured at step 0); do NOT infer from prompt content. Agents listed in specialists.json `optInOnly` are not auto-included. When pn-generative-media-director IS included, step 4 MUST hand its work off to workflow_step('media_director', 0, {}) rather than load the agent ad-hoc. Routing: parallelGroup 0 runs sequentially (Phase A), group 1 runs parallel (Phase B) — see pn-core://reference/parallel-rules.md. Present list to user for confirmation. After confirmed, call workflow_step(step=4) with state: { specialistList, routeConfirmed: <gate record from workflow_confirm> }.",
    gate: "human",
    nextStep: 4,
    requiredFromState: ["plan", "skepticPassed"],
  },
  {
    instruction:
      "Run specialists per workflow_step response. Sequential: run in order, then workflow_step(step=5) with specialistsComplete: true. Phased: complete Phase A, call workflow_step(step=4) with specialistSequentialComplete: true and partial taskResults. Then run Phase B parallel tasks, merge summaries. Single-shot parallel: run tasks, then step=5 with taskResults. For pn-assets-manager: batch mode, create logo/hero/icons per taxonomy; fix ASSET_PHASE_FAILED before proceeding. For pn-generative-media-director: MUST call workflow_step('media_director', 0, {}) for the gated deep flow (intent → topics+inline-grill → brief → plan+pipeline+skeptic → produce → review → delivery); do NOT load the agent and deliver ad-hoc.",
    gate: "model",
    nextStep: 5,
    requiredFromState: ["specialistList", "routeConfirmed"],
  },
  {
    instruction:
      "Load get_command('pn-review'). Run review+optimize pass (quality gates, deslop, pn-reality-check). Apply best practices (pn-core://reference/best-practices.md). Fix and re-run once if issues found. Run get_skill('pn-skeptic-challenge') post-build. Run get_skill('pn-docs-sync'). Update the project-context file (or AGENTS.md pncore block) if scope changed. Output summary. After user confirms, call workflow_step(step=6) with state: { reviewComplete: <gate record>, skepticOutputPassed: <gate record>, verifyAttestationIds } (verifyAttestationIds from workflow_verify when disposeVerify is on; acceptance scores every workflow_verify report of this run on the delivered tree, so run verify again after the last change, including the project's test command)." +
      RELEVANT_GUIDANCE_ONLY +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 6,
    requiredFromState: ["specialistsComplete"],
    modelTier: "premium",
    tierRationale: "Quality gates, deslop, post-build skeptic across all specialist outputs.",
  },
  {
    instruction:
      DELIVERY_LEDGER_STEP + paperclipWorkflowHint() + " Do not call workflow_step again.",
    gate: "model",
    nextStep: 6,
    requiredFromState: ["reviewComplete", "skepticOutputPassed"],
    modelTier: "fast",
    tierRationale: "Terminal delivery ledger assembled from recorded evidence.",
  },
];

const projectKickoffSteps: StepDef[] = [
  {
    instruction:
      "Load get_skill('pn-discovery-questionnaire'). Present all sections. Use ask_question when available. Do not infer for security/backend tech. Save to docs/discovery/. After user confirms, call workflow_step(step=1) with state: { discoverySpec, discoveryPath }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Structured discovery Q&A; doc authoring starts in step 1.",
  },
  {
    instruction:
      "Load get_skill('pn-create-prd'). Run from discoverySpec (feature-matrix for full app/multi-phase, else 8-section). Save to docs/refs/PRD.md. After user confirms, call workflow_step(step=2) with state: { discoverySpec, prdPath: 'docs/refs/PRD.md' }.",
    gate: "human",
    nextStep: 2,
    requiredFromState: ["discoverySpec"],
    modelTier: "premium",
    tierRationale: "Cross-cutting product requirements doc; structured spec authoring.",
  },
  {
    instruction:
      "Load get_skill('pn-create-design-doc'). Run from discoverySpec. Save to docs/refs/DESIGN-DOC.md. After user confirms, call workflow_step(step=3) with state: { designDocPath: 'docs/refs/DESIGN-DOC.md' }.",
    gate: "human",
    nextStep: 3,
    requiredFromState: ["discoverySpec", "prdPath"],
    modelTier: "premium",
    tierRationale: "Architecture and design-decision document.",
  },
  {
    instruction:
      "Load get_skill('pn-create-domain-doc'). Run from discoverySpec. Creates docs/refs/DOMAIN-DOC.md if scope includes mechanics; skips otherwise. After user confirms, call workflow_step(step=4) with state: { domainDocPath } (omit if skipped).",
    gate: "human",
    nextStep: 4,
    requiredFromState: ["discoverySpec", "designDocPath"],
    modelTier: "premium",
    tierRationale: "Domain mechanics and entities; needs careful synthesis.",
  },
  {
    instruction:
      "Load get_skill('pn-prior-art-research'). Run from discoverySpec. Save to docs/research/. Recommend adapt vs build. After user confirms, call workflow_step(step=5) with state: { priorArtPath }.",
    gate: "human",
    nextStep: 5,
    requiredFromState: ["discoverySpec", "designDocPath"],
  },
  {
    instruction:
      "Optional refs (run when applicable): multi-stack → get_skill('pn-create-stack-doc') → docs/refs/STACK.md; multiple MCPs → get_skill('pn-create-mcp-architecture') → docs/refs/MCP-ARCHITECTURE.md; UI in scope → get_skill('pn-design-system') → docs/refs/UI-DESIGN-SPEC.md. Skip non-applicable. After user confirms, call workflow_step(step=6) with state: { stackDocPath?, mcpArchPath?, uiSpecPath? }.",
    gate: "human",
    nextStep: 6,
    requiredFromState: ["priorArtPath"],
  },
  {
    instruction:
      "Load get_skill('pn-create-refs-index'). Create docs/refs/README.md indexing all created refs. After user confirms, call workflow_step(step=7) with state: { refsIndexPath: 'docs/refs/README.md' }.",
    gate: "human",
    nextStep: 7,
    requiredFromState: ["prdPath", "designDocPath", "priorArtPath"],
    modelTier: "fast",
    tierRationale: "Mechanical index of created refs.",
  },
  {
    instruction:
      "Call harness_detect, then harness_scaffold({ harnesses, project: { name, goal, stack, scope, constraints } from the refs, include: ['project_context', 'project_skill', 'no_trailers_rule'] }). This writes project-context (Cursor .cursor/rules/*.mdc, Claude Code .claude/rules/*.md, Codex/Pi managed AGENTS.md block) and <skillsDir>/project/SKILL.md only for the detected harness(es); fill the '(fill in)' placeholders with domain guidance. Output: 'Refs complete. Next: run full_dev or design workflow.' Project kickoff complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 7,
    requiredFromState: ["refsIndexPath"],
    modelTier: "fast",
    tierRationale: "Mechanical project-context and skill stub from locked refs.",
  },
];

const promptOptimizeSteps: StepDef[] = [
  {
    instruction:
      "Load get_skill('pn-prompt-optimize'). Present questionnaire. Use ask_question when available. Do not infer. After user replies, call workflow_step(step=1) with state: { promptSpec }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Structured prompt-intake questionnaire.",
  },
  {
    instruction:
      "From promptSpec, produce draft optimized prompt (4-Block layout per pn-prompt-optimize). Output: draft, notes, usage tips. After user confirms or provides feedback, call workflow_step(step=2) with state: { draft, notes, usage, reviewComplete: <gate record from workflow_confirm>, userFeedback? }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 2,
    requiredFromState: ["promptSpec"],
    modelTier: "premium",
    tierRationale: "Meta-prompting: producing a 4-Block optimized prompt is reasoning-heavy.",
  },
  {
    instruction:
      "If userFeedback provided, revise draft. Output final prompt (copy-pasteable), notes, usage. Do not execute the prompt. Prompt_optimize complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 2,
    requiredFromState: ["draft", "reviewComplete"],
  },
];

const frontendAuditSteps: StepDef[] = [
  {
    instruction:
      "Confirm audit scope. If state.scope exists, use it. Otherwise ask which pages/sections to audit. Use ask_question when available. After confirmed, call workflow_step(step=1) with state: { scope }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Scoping a small list of pages — light reasoning.",
  },
  {
    instruction:
      "Run 5 surgical audit phases in order: (1) get_command('pn-audit-typography') — type scale, font, hierarchy; (2) get_command('pn-audit-layout') — spacing tokens, grid, rhythm; (3) get_command('pn-audit-design-tokens') — CSS variables, dark mode; (4) get_command('pn-audit-a11y') — WCAG contrast, keyboard, ARIA; (5) get_command('pn-audit-performance-fe') — Core Web Vitals, bundle, images. Also run Phase 1 (page mode), Phase 4 (motion/scroll/media), Phase 5 (state architecture) inline from get_skill('pn-frontend-design-philosophy'). Apply best practices (pn-core://reference/best-practices.md). Output: inventory, scorecard, component/state/motion maps, performance budget, fix roadmap. Save to docs/audits/. Call workflow_step(step=2) with state: { auditComplete: true, auditPath? }.",
    gate: "model",
    nextStep: 2,
    requiredFromState: ["scope"],
    modelTier: "premium",
    tierRationale: "Five surgical audit phases across typography, layout, tokens, a11y, perf.",
  },
  {
    instruction:
      "Output summary: scorecard highlights, top risks, fast vs structural fixes, design philosophy summary. Frontend audit complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 2,
    requiredFromState: ["auditComplete"],
    modelTier: "fast",
    tierRationale: "Scorecard recap.",
  },
];

const imageCreateSteps: StepDef[] = [
  {
    instruction:
      "Load get_skill('pn-image-creator'). Ask the format first: PNG (raster) or SVG (logo, icon, illustration, animation). PNG: also load get_skill('pn-cinematography-lighting'); present the raster questionnaire (subject, environment, lighting, camera, style, output, constraints). SVG: present the SVG questionnaire from the skill (purpose, identity, style, animation, colors, size, constraints). Use ask_question when available. Do not infer. After user replies, call workflow_step(step=1) with state: { imageSpec } where imageSpec.format is 'png' or 'svg'.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Structured image-intake questionnaire.",
  },
  {
    instruction:
      "Produce the image spec (summary, format, dimensions, path). SVG: write it as Markdown via get_skill('pn-documentation') to docs/svg/ and set imageSpec.specPath. Present the output contract for confirmation. Do not generate until confirmed. After confirmed, call workflow_step(step=2) with state: { specConfirmed: <gate record from workflow_confirm>, imageSpec }.",
    gate: "human",
    nextStep: 2,
    requiredFromState: ["imageSpec"],
  },
  {
    instruction:
      "Generate per imageSpec. PNG: finalize the prompt via pn-cinematography-lighting, then generate; save to assets/. SVG: hand-author per spec using get_skill('pn-svg'); write to assets/ or the spec path. When done, call workflow_step(step=3) with state: { imageComplete: true, outputPath }.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["specConfirmed", "imageSpec"],
    modelTier: "premium",
    tierRationale:
      "SVG paths and animation are hand-authored reasoning; PNG generation is offloaded to the gen-image tool.",
  },
  {
    instruction:
      "REQUIRED: PNG: run get_skill('pn-render-verify') on outputPath. Then run get_skill('pn-skeptic-challenge') post-build on the image (PNG or SVG). Output skeptic verdict. After user confirms, call workflow_step(step=4) with state: { skepticOutputPassed: <gate record from workflow_confirm>, skepticOutputVerdict }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 4,
    requiredFromState: ["imageComplete", "outputPath"],
    modelTier: "premium",
    tierRationale: "Skeptic review of the generated image or SVG against spec.",
  },
  {
    instruction:
      "Output summary: what was created, path, format, spec path (SVG), skeptic verdict. Image_create complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 4,
    requiredFromState: ["skepticOutputPassed", "skepticOutputVerdict"],
    modelTier: "fast",
    tierRationale: "Brief terminal summary.",
  },
];

const mediaDirectorSteps: StepDef[] = [
  {
    instruction:
      "Confirm this is an involved generative-media run (campaigns, film, ComfyUI/T2V pipelines — not standard UI placeholders). Ask the user: (a) deliverable kind: stills | video | pipeline | mix; (b) optional grillTopics flag (true = force Socratic interrogation on every required topic; false = skip even on weak answers with a logged warning; omit = adaptive auto-trigger per rules in step 1). Use ask_question when available. After user confirms, call workflow_step(step=1) with state: { request, grillTopics? }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Run-intent confirmation and flags only.",
  },
  {
    instruction:
      "Required-topics questionnaire with INLINE ADAPTIVE GRILL. Load get_skill('pn-cinematography-lighting') and get_skill('pn-image-creator'); add get_skill('pn-generative-video-pipelines') when video is in scope and get_skill('pn-tts') when narration or voice-over is in scope. Present these six sections ONE BY ONE via ask_question: (1) Purpose, (2) Audience-goal, (3) Visual direction, (4) Deliverable contract (format/dimensions/duration/aspect), (5) Technical-pipeline (ComfyUI / closed API / hybrid; checkpoints; VAEs; seeds; dtype; VRAM), (6) Licensing-policy (commercial use, realistic-person/celebrity/minor risk, training-data provenance). Licensing-policy ALWAYS includes this fixed question, asked verbatim and never skipped by grill rules: 'Does the subject use third-party characters, franchises, trademarks or recognizable protected designs?' If yes, the run continues only with an original design (its own name, shape and colors) or a license the person names; do not describe or recreate the protected design. Record the person's answer with workflow_confirm (gate_type 'discovery'; verdict 'proceed' only when the subject is original or licensed, otherwise 'revise'). After EACH answer, apply the GRILL TRIGGER RULES verbatim — fire get_skill('pn-grill') inline on that branch when ANY of: (a) blank; (b) answer length < 10 characters; (c) single-word value for visual_direction or purpose; (d) the answer contradicts a previously answered topic. ALSO: when state.grillTopics === true, force grill on every topic regardless of answer quality; when state.grillTopics === false (explicitly set), skip grill even on weak answers and emit gate_log_append { outcome: 'grill_skipped_explicit' }. After all six topics are answered and any triggered grill branches resolved, call workflow_step(step=2) with state: { requiredTopics, grillComplete: true, ipClearance: <gate record from workflow_confirm> }.",
    gate: "human",
    nextStep: 2,
    requiredFromState: ["request"],
    modelTier: "premium",
    tierRationale: "Six-section adaptive interrogation with inline grill.",
  },
  {
    instruction:
      "Synthesize requiredTopics into a creative brief. Write to docs/media/<slug>-brief.md covering: look/tone, motion grammar (for video), must-have list, never-have list, visual references, and target color space / display intent. Use get_skill('pn-documentation') for structure. Present brief for confirmation. After user confirms, call workflow_step(step=3) with state: { briefPath, brief }.",
    gate: "human",
    nextStep: 3,
    requiredFromState: ["requiredTopics", "grillComplete", "ipClearance"],
    modelTier: "premium",
    tierRationale: "Synthesize requiredTopics into a creative brief.",
  },
  {
    instruction:
      "Produce the plan + pipeline spec, then run skeptic. For stills: shot list with prompts, camera (mm lens, f-stop when relevant) and lighting specs (key-to-fill ratio, color temperature in K) per shot. For video: segment plan (fps, resolution, aspect, duration, consistency strategy — single-pass vs chunked). Pick pipeline: ComfyUI graph (load get_skill('pn-comfyui-workflows') for graph patterns) / closed API / hybrid. Pin checkpoints, VAEs, samplers, seeds, dtype (fp16/bf16), VRAM assumptions. pipelineSpec is an object whose models array lists every generative model the pipeline calls as { id, kind, source }: kind is image | video | music | tts | stt | llm; source 'api' takes the exact model-registry id (the engine refuses unknown, retired or wrong-kind ids and names the registered ones); source 'local' (ComfyUI checkpoints, VAEs, LoRAs) takes the sha256 of the weights file. REQUIRED: run get_skill('pn-skeptic-challenge') on the plan — output verdict. After user confirms, call workflow_step(step=4) with state: { shotPlan, pipelineSpec, skepticPassed: <gate record from workflow_confirm> }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 4,
    requiredFromState: ["briefPath", "brief"],
    modelTier: "premium_thinking",
    tierRationale:
      "ComfyUI graphs, shot lists, lighting specs, pipeline pinning — multi-dimensional.",
  },
  {
    instruction:
      "Generate per shotPlan and pipelineSpec. ComfyUI: save workflow JSON + record seeds; document custom node pack versions and ComfyUI version. Closed API: record endpoint, model name, parameters. Save outputs to assets/ (or path from brief). For video: emit segment files and document container/codec/fps/duration. Use only the models pipelineSpec.models pins; changing a model means re-planning at step 3. When done, call workflow_step(step=5) with state: { produceComplete: true, outputPaths, modelsUsed: [ids of every model called], pipelineSpec }.",
    gate: "model",
    nextStep: 5,
    requiredFromState: ["shotPlan", "pipelineSpec", "skepticPassed"],
  },
  {
    instruction:
      "Human review gate. Read each output against the brief — assert physical consistency (lighting, shadows, perspective) using get_skill('pn-cinematography-lighting'). Check must-have / never-have list. Optional: one reroll if specific gaps; if reroll, regenerate that shot/segment only with seed change documented. Present review summary. After user confirms, call workflow_step(step=6) with state: { reviewPassed }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 6,
    requiredFromState: ["produceComplete", "outputPaths", "modelsUsed"],
    modelTier: "premium",
    tierRationale: "Read outputs against brief; assert physical consistency.",
  },
  {
    instruction:
      "Output summary: brief path, output paths, seeds, pipeline notes (ComfyUI version + custom nodes if applicable, or API endpoint + model + parameters), and any reroll notes. Media_director workflow complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 6,
    requiredFromState: ["reviewPassed"],
    modelTier: "fast",
    tierRationale: "Brief terminal summary.",
  },
];

const visualTweakSteps: StepDef[] = [
  {
    instruction:
      "Clarify tweak target. Ask what should change. Use ask_question when available. If multiple options, ask before locking. After confirmed, call workflow_step(step=1) with state: { target }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Lightweight clarification.",
  },
  {
    instruction:
      "Produce short plan (what, which files, approach). Non-trivial changes: run get_skill('pn-skeptic-challenge'). Minor adjustments: skip skeptic. After user confirms, call workflow_step(step=2) with state: { plan, planConfirmed: <gate record from workflow_confirm> }.",
    gate: "human",
    nextStep: 2,
    requiredFromState: ["target"],
  },
  {
    instruction:
      "Implement tweak using pn-frontend-design, pn-design-system, or pn-game-logic as appropriate. When done, call workflow_step(step=3) with state: { tweakComplete: true }.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["plan", "planConfirmed"],
    modelTier: "fast",
    tierRationale: "Localized change against an existing surface.",
  },
  {
    instruction:
      "Output summary: what changed, files touched. Visual_tweak complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["tweakComplete"],
    modelTier: "fast",
    tierRationale: "Brief terminal summary.",
  },
];

const gameFeatureSteps: StepDef[] = [
  {
    instruction:
      "Load get_skill('pn-game-logic'). Present questionnaire (mechanic type, inputs/triggers, desired states, balance/constraints). Use ask_question when available. Do not infer. After user replies, call workflow_step(step=1) with state: { gameSpec }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Structured game-mechanic intake questionnaire.",
  },
  {
    instruction:
      "Create implementation plan (game loop fit, state changes, integration points). Run get_skill('pn-skeptic-challenge') on the plan. Output both. After user confirms, call workflow_step(step=2) with state: { plan, skepticPassed: <gate record from workflow_confirm> }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 2,
    requiredFromState: ["gameSpec"],
    modelTier: "premium",
    tierRationale: "Mechanic design and integration plan with skeptic challenge.",
  },
  {
    instruction:
      "Implement using get_skill('pn-game-logic') per plan. When done, call workflow_step(step=3) with state: { gameFeatureComplete: true }.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["plan", "skepticPassed"],
  },
  {
    instruction:
      "REQUIRED: Run get_skill('pn-skeptic-challenge') in post-build mode on the implemented game mechanic. Review output against plan and game logic requirements. Output skeptic verdict. After user confirms, call workflow_step(step=4) with state: { skepticOutputPassed: <gate record from workflow_confirm>, skepticOutputVerdict }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 4,
    requiredFromState: ["gameFeatureComplete"],
    modelTier: "premium",
    tierRationale: "Skeptic on built mechanic against plan.",
  },
  {
    instruction:
      "Output summary: mechanic added, files changed, skeptic verdict. Game_feature complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 4,
    requiredFromState: ["skepticOutputPassed", "skepticOutputVerdict"],
    modelTier: "fast",
    tierRationale: "Brief terminal summary.",
  },
];

const backendAuditSteps: StepDef[] = [
  {
    instruction:
      "Confirm scope and stack. Check .pncore-stack.md; if missing, recommend pn-setup, then ask: runtime, framework, DB/ORM, auth, audit areas (all/API/security/data/errors/performance). Use ask_question when available. After confirmed, call workflow_step(step=1) with state: { scope, stackContext }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
  },
  {
    instruction:
      "Phase 1 — API Design: Load get_command('pn-audit-api'). Check naming, methods, status codes, validation, schema leaks, pagination. Output issues table with severity. Save to docs/audits/. Call workflow_step(step=2) with state: { apiAuditComplete: true, apiIssues }.",
    gate: "model",
    nextStep: 2,
    requiredFromState: ["scope", "stackContext"],
    modelTier: "premium",
    tierRationale: "Surface-level API design review with severity scoring.",
  },
  {
    instruction:
      "Phase 2 — Security: Load get_command('pn-audit-security') + get_skill('pn-auth-patterns'). Check SQLi, JWT, hashing, IDOR, secrets, CORS, headers, rate limiting. Output security issues table with severity. Save to docs/audits/. Present security findings for analyst triage — note any critical or major findings that require immediate attention. After user acknowledges security posture and confirms whether to continue, call workflow_step(step=3) with state: { securityAuditComplete: true, securityIssues }.",
    gate: "human",
    nextStep: 3,
    requiredFromState: ["apiAuditComplete"],
    modelTier: "premium_thinking",
    tierRationale:
      "Security audit — subtle vulns and chained-attack paths benefit from extended thinking.",
  },
  {
    instruction:
      "Phase 3 — Data Model: Load get_command('pn-audit-data') + get_skill('pn-database-migrations'). Check FKs, indexes, money types, nullability, migrations, N+1. Output data issues table. Save to docs/audits/. Call workflow_step(step=4) with state: { dataAuditComplete: true, dataIssues }.",
    gate: "model",
    nextStep: 4,
    requiredFromState: ["securityAuditComplete"],
    modelTier: "premium",
    tierRationale: "Schema, indexes, migrations; needs cross-section reasoning.",
  },
  {
    instruction:
      "Phase 4 — Error Handling: Load get_command('pn-audit-errors') + get_skill('pn-observability'). Check error middleware, shapes, requestId, logging, stack leaks, shutdown. Output issues table. Call workflow_step(step=5) with state: { errorAuditComplete: true, errorIssues }.",
    gate: "model",
    nextStep: 5,
    requiredFromState: ["dataAuditComplete"],
  },
  {
    instruction:
      "Phase 5 — Performance: Load get_command('pn-audit-performance') + get_skill('pn-caching'). Check N+1, indexes, pagination, caching, blocking I/O, connection pools. Output issues table with impact. Call workflow_step(step=6) with state: { perfAuditComplete: true, perfIssues }.",
    gate: "model",
    nextStep: 6,
    requiredFromState: ["errorAuditComplete"],
    modelTier: "premium",
    tierRationale: "Multi-vector perf analysis (N+1, caching, pools, blocking I/O).",
  },
  {
    instruction:
      "Output final summary: scorecard, critical findings, fix roadmap (top 5 by Impact x Confidence / Effort), quick wins. Save to docs/audits/backend-audit-summary.md. Backend audit complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 6,
    requiredFromState: ["perfAuditComplete"],
  },
];

const unrealFeatureSteps: StepDef[] = [
  {
    instruction:
      "Load get_skill('pn-engine-mcp') and use its Unreal Engine 5.x section. Present the comparison matrix and decision tree. Use ask_question when available. Collect: UE version (e.g. 5.7), chosen MCP server (ChiR24/remi/Sallah/kangnam/jim/StraySpark), and feature scope. Produce discoverySpec. After user confirms, call workflow_step(step=1) with state: { discoverySpec, ueVersion, ueMcpServer }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
  },
  {
    instruction:
      "Run get_skill('pn-api-probe') targeting the UE version and ueMcpServer tool surface from discoverySpec (focus on unreal Python module, EditorScriptingUtilities, K2Node deprecations per the UE 5.7 probe targets section). Then produce a feature plan (implementation approach, Blueprint/actor/material scope, UE subsystems, acceptance criteria). REQUIRED: run get_skill('pn-skeptic-challenge') on the plan — output both plan and skeptic verdict. After user confirms, call workflow_step(step=2) with state: { apiProbe, plan, skepticPassed: <gate record from workflow_confirm>, skepticVerdict }." +
      GATE_STATE_FROM_CONFIRM +
      PROBE_OPT_IN,
    gate: "human",
    nextStep: 2,
    requiredFromState: ["discoverySpec", "ueVersion", "ueMcpServer"],
    modelTier: "premium",
    tierRationale: "Engine API probe + feature plan + skeptic challenge.",
  },
  {
    instruction:
      "Build the feature using the connected UE MCP server's tool surface (actor, Blueprint, material, level, and sequencer tools as appropriate per plan and ueMcpServer). Follow the tool-name mapping from pn-engine-mcp for the chosen server. Address every acceptance criterion in the plan. When done, call workflow_step(step=3) with state: { buildComplete: true }.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["plan", "skepticPassed", "skepticVerdict"],
  },
  {
    instruction:
      "REQUIRED: Run get_skill('pn-render-verify') with the UE 5.7 appendix — capture viewport/render output and enumerate each spec item (Lumen, Nanite, Blueprint compile state, World Partition, MetaSounds, Niagara, PIE-vs-standalone traps as applicable). Then run get_skill('pn-skeptic-challenge') post-build using render-verify evidence. Output skeptic verdict. After user confirms, call workflow_step(step=4) with state: { skepticOutputPassed: <gate record from workflow_confirm>, skepticOutputVerdict }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 4,
    requiredFromState: ["buildComplete"],
    modelTier: "premium",
    tierRationale: "Render-verify against UE 5.7 appendix + post-build skeptic.",
  },
  {
    instruction:
      "Output summary: UE version, MCP server used, feature built, render-verify findings, skeptic verdict, acceptance criteria status. Unreal_feature workflow complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 4,
    requiredFromState: ["skepticOutputPassed", "skepticOutputVerdict"],
    modelTier: "fast",
    tierRationale: "Brief terminal summary.",
  },
];

const godotFeatureSteps: StepDef[] = [
  {
    instruction:
      "Load get_skill('pn-engine-mcp') and use its Godot 4.x section. Present the comparison matrix and decision tree. Use ask_question when available. Collect: Godot version (e.g. 4.4), chosen MCP server (Coding-Solo/gdai/ee0pdt/tugcantopaloglu/bradypp), and feature scope. Produce discoverySpec. After user confirms, call workflow_step(step=1) with state: { discoverySpec, godotVersion, godotMcpServer }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
  },
  {
    instruction:
      "Run get_skill('pn-api-probe') targeting the Godot version and godotMcpServer tool surface from discoverySpec (focus on GDScript API changes, deprecated nodes, GDExtension compatibility, TileMapLayer migration per the Godot 4.x probe targets section). Then produce a feature plan (implementation approach, node/scene/script scope, Godot subsystems, acceptance criteria). REQUIRED: run get_skill('pn-skeptic-challenge') on the plan — output both plan and skeptic verdict. After user confirms, call workflow_step(step=2) with state: { apiProbe, plan, skepticPassed: <gate record from workflow_confirm>, skepticVerdict }." +
      GATE_STATE_FROM_CONFIRM +
      PROBE_OPT_IN,
    gate: "human",
    nextStep: 2,
    requiredFromState: ["discoverySpec", "godotVersion", "godotMcpServer"],
    modelTier: "premium",
    tierRationale: "Engine API probe + feature plan + skeptic challenge.",
  },
  {
    instruction:
      "Build the feature using the connected Godot MCP server's tool surface (node creation, scene edit, script creation/fixing, project run, error capture as appropriate per plan and godotMcpServer). Follow the tool-name mapping from pn-engine-mcp for the chosen server. Address every acceptance criterion in the plan. When done, call workflow_step(step=3) with state: { buildComplete: true }.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["plan", "skepticPassed", "skepticVerdict"],
  },
  {
    instruction:
      "REQUIRED: Run get_skill('pn-render-verify') with the Godot appendix — capture viewport screenshot or SubViewport output and enumerate each spec item (scene composition, shader output, animation state, physics correctness, UI layout, headless run exit code as applicable). Then run get_skill('pn-skeptic-challenge') post-build using render-verify evidence. Output skeptic verdict. After user confirms, call workflow_step(step=4) with state: { skepticOutputPassed: <gate record from workflow_confirm>, skepticOutputVerdict }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 4,
    requiredFromState: ["buildComplete"],
    modelTier: "premium",
    tierRationale: "Render-verify against Godot appendix + post-build skeptic.",
  },
  {
    instruction:
      "Output summary: Godot version, MCP server used, feature built, render-verify findings, skeptic verdict, acceptance criteria status. Godot_feature workflow complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 4,
    requiredFromState: ["skepticOutputPassed", "skepticOutputVerdict"],
    modelTier: "fast",
    tierRationale: "Brief terminal summary.",
  },
];

// FSI analyst draft: 6-step deterministic workflow for financial-services analyst deliverables.
// Spine: scope → sources → draft → QC → human gate sign-off → deliver.
// Every client-facing or policy-adjacent step is gated "human" (pn-fsi-analyst-discipline).
const fsiAnalystDraftSteps: StepDef[] = [
  {
    instruction:
      "Load get_skill('pn-fsi-analyst-discipline'). Ask the user: (1) What deliverable is needed? Supported: comps | dcf | earnings-note | market-research | ic-memo | gl-recon | model-audit. (2) What is the subject (company, sector, deal, or account)? (3) What data sources are available (uploaded files, MCP connectors configured in workspace .mcp.json, or manual input)? (4) What is the as-of date? (5) Who is the reviewing professional (analyst / PM / compliance / counsel)? Use ask_question when available. Do not infer deliverableType or subject. After user answers, call workflow_step(step=1) with state: { fsiScope: { deliverableType, subject, sourcesAvailable, asOfDate, reviewerRole } }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
  },
  {
    instruction:
      "Do NOT call get_skill('pn-fsi-analyst-discipline') — already loaded at step 0. Ingest and validate all sources listed in fsiScope.sourcesAvailable. For each source confirm it is accessible and contains data needed for fsiScope.deliverableType. If a MCP financial data connector is configured in workspace .mcp.json, attempt to pull required structured data now. For each required input that is absent from all sources, log it as an [est.] item with the assumption that will be used. Output: sources summary table (source | status | data available) and a complete assumptionLog (list of [est.] items and data gaps). Call workflow_step(step=2) with state: { sourcesValidated: true, assumptionLog }.",
    gate: "model",
    nextStep: 2,
    requiredFromState: ["fsiScope"],
  },
  {
    instruction:
      "Do NOT call get_skill('pn-fsi-analyst-discipline') — already loaded at step 0. Based on fsiScope.deliverableType, invoke the corresponding FSI skill: comps → get_skill('pn-comps-analysis'); dcf → get_skill('pn-dcf-model'); earnings-note → get_skill('pn-earnings-analysis'); market-research → get_skill('pn-market-research'); ic-memo → get_skill('pn-ic-memo'); gl-recon → get_skill('pn-gl-reconciler'); model-audit → get_skill('pn-financial-model-audit'). Follow that skill's Instructions section in full. Include all [est.] items from assumptionLog in the deliverable. Save draft to docs/fsi/[subject]-[deliverableType]-draft.md. Call workflow_step(step=3) with state: { draftComplete: true, draftPath }.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["sourcesValidated", "assumptionLog"],
    modelTier: "premium_thinking",
    tierRationale: "Financial-model rigor: DCF/comps/IC memo construction with audit-trail.",
  },
  {
    instruction:
      "Do NOT call get_skill('pn-fsi-analyst-discipline') — already loaded at step 0. Run QC: (1) When deliverableType is dcf, comps, ic-memo, or model-audit: load get_skill('pn-financial-model-audit') and run the full audit checklist on any model content in the draft; record auditVerdict (PASS / FLAG). (2) Verify every [est.] item from assumptionLog is visibly flagged in the draft. (3) Verify scope declaration is present at the top of the deliverable. (4) Run get_skill('pn-skeptic-challenge') on the draft — output both draft and skeptic verdict. Present QC findings, auditVerdict (when applicable), and skeptic verdict for analyst review. After user confirms, call workflow_step(step=4) with state: { qcPassed: <gate record from workflow_confirm>, qcVerdict, auditVerdict? }.",
    gate: "human",
    nextStep: 4,
    requiredFromState: ["draftComplete", "draftPath"],
    modelTier: "premium_thinking",
    tierRationale: "Triple-pass QC including model-audit checklist + skeptic.",
  },
  {
    instruction:
      "MANDATORY HUMAN GATE — do not skip. Do NOT call get_skill('pn-fsi-analyst-discipline') — already loaded at step 0. Present the complete draft at draftPath for final sign-off. Confirm all four conditions before proceeding: (1) Non-advice framing is present ('This is draft analyst work product…'). (2) Scope declaration is complete (subject, as-of date, sources, reviewer). (3) All [est.] items from assumptionLog are visible in the draft body. (4) fsiScope.reviewerRole is identified as the sign-off authority. Do not finalize, distribute, or act on the deliverable until the analyst explicitly confirms. After explicit sign-off, call workflow_step(step=5) with state: { signOffConfirmed: <gate record from workflow_confirm> }.",
    gate: "human",
    nextStep: 5,
    requiredFromState: ["qcPassed", "qcVerdict"],
  },
  {
    instruction:
      "Produce final delivery summary: deliverable type, subject, draftPath, as-of date, reviewer, QC verdict, audit verdict (if applicable), [est.] item count, skeptic verdict. State explicitly: 'This draft is staged for professional review by [reviewerRole]. No distribution or downstream action should occur before sign-off.' FSI_analyst_draft workflow complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 5,
    requiredFromState: ["signOffConfirmed"],
    modelTier: "fast",
    tierRationale: "Brief terminal sign-off summary.",
  },
];

// Business strategy: 9-step workflow (idea/codebase/hybrid modes).
// Spine: framing → codebase-intake (conditional) → evidence → strategic-frame →
//        grill → pressure-test → skeptic (conditional) → verdict-lock → deliver.
// Step 5 loops back to grill on Weak verdict (cap=2, then approval_checkpoint).
// Step 5 ends the run on a Pivot verdict.
// All routing lives in getWorkflowStep, never in instruction text: idea mode passes step 1,
// step 5 answers nextStep 5 until it has a verdict, and a Strong verdict goes to step 6 only when
// state.includesImplementation === true, else to step 7.
const businessStrategySteps: StepDef[] = [
  // Step 0: Framing and mode detect
  {
    instruction:
      "Load get_skill('pn-business-strategy-orchestration'). Ask the user to describe their idea, codebase, or hybrid input. Detect mode: 'idea' if no repo path is provided; 'codebase' if a repo path is given (--from-repo or user provides one); 'hybrid' only when user explicitly requests. Collect: problem statement, target audience, initial hypotheses (1–3). Produce framing: { problem, audience, hypotheses[] }. Call workflow_step(step=1) with state: { mode, repoPath, framing }; the engine routes idea mode past codebase intake.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
  },
  // Step 1: Codebase intake (idea mode is routed to step 2 in getWorkflowStep)
  {
    instruction:
      "Load get_skill('pn-codebase-to-strategy'). Run codebase analysis on state.repoPath. Produce N≤3 candidate strategic angles, each: { id, icp, value_prop_sentence, monetization_hypothesis, evidence_refs[file:line] }. Present candidates. Use workflow_confirm with option to select one candidate id. After user selects, call workflow_step(step=2) with state: { candidates, selectedAngle }.",
    gate: "human",
    nextStep: 2,
    requiredFromState: ["mode", "framing"],
    modelTier: "premium",
    tierRationale: "Extracting strategic angles from a codebase: synthesis-heavy.",
  },
  // Step 2: Evidence gathering (companion-MCP-aware)
  {
    instruction:
      "Enumerate available companion MCPs by checking tool-name prefixes: 'mcp_user-octocode_*' or 'mcp_octocode_*' → codebase_intake; Tavily/Brave/Exa tools → web_evidence; FRED/AlphaVantage tools → market_data. For each factual claim, append an evidence JSONL entry via workflow_handoff_append: { kind:'evidence', run_id, claim, source_url, retrieved_at, quote, confidence_0_1, scorecard_row, source_kind, companion }. Valid scorecard_row values: pain | buyer | urgency | differentiation | speed | founder | fatal_flaw | competition | market_size. Gather evidence covering all 6 pressure-test scorecard rows (pain, buyer, urgency, differentiation, speed, founder). Use companion MCPs when present; fall back to host WebSearch/WebFetch (companion: 'host_websearch'). Set evidenceLogPath to '.pncore/workflow-handoff.jsonl'. Call workflow_step(step=3) with state: { evidenceLogPath }.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["framing"],
  },
  // Step 3: Strategic frame (five dimensions)
  {
    instruction:
      "Build the strategic frame across five dimensions: (1) market_sizing — TAM/SAM/SOM with citations; (2) comps — competition as today's behavior (a spreadsheet IS a competitor), not just named tools; (3) jtbd — jobs-to-be-done, switching triggers, progress milestones; (4) biz_model — revenue model, pricing hypothesis, unit economics; (5) risks — top 3 fatal flaws and kill criteria. Append evidence entries for each claim via workflow_handoff_append. Set includesImplementation: true when the frame contains a roadmap or implementation plan, else false; it decides whether the skeptic step runs. Call workflow_step(step=4) with state: { frames: { market_sizing, comps, jtbd, biz_model, risks }, includesImplementation }.",
    gate: "model",
    nextStep: 4,
    requiredFromState: ["evidenceLogPath"],
    modelTier: "premium_thinking",
    tierRationale: "TAM/SAM/SOM, JTBD, biz_model, risks — multi-dimensional reasoning.",
  },
  // Step 4: Grill discussion
  {
    instruction:
      "Load get_skill('pn-grill'). Run Socratic interrogation on the framing + strategic frame + evidence gathered so far. Focus questioning on assumptions underlying each pressure-test scorecard row. Ask one question at a time; provide recommended answers; walk every assumption branch until resolved. When grill is complete, call workflow_step(step=5) with state: { grillComplete: true }.",
    gate: "human",
    nextStep: 5,
    requiredFromState: ["frames", "evidenceLogPath"],
    modelTier: "premium",
    tierRationale: "Socratic interrogation requires depth and adversarial reasoning.",
  },
  // Step 5: Pressure-test verdict
  {
    instruction:
      "Load get_skill('pn-pressure-test'). Apply the 6-row scorecard (pain intensity, buyer clarity, urgency, differentiation, speed to validate, founder advantage) to the framing + evidence log. Call workflow_run_query({ run_id, kinds: ['handoff'] }) and verify each scorecard row has ≥1 evidence entry tagged to that row. If any row has zero entries, do not lock verdict — return to grill (set grillComplete: false and call workflow_step(step=4)). When evidence gate passes, output verdict: Strong / Weak / Pivot, plus killCriteria and firstTenCustomers. After the user confirms the verdict, call workflow_step(step=5) again with state: { pressureTestVerdict: 'Strong' | 'Weak' | 'Pivot', killCriteria, firstTenCustomers, includesImplementation }. The engine routes on the verdict; do not call a later step yourself.",
    gate: "human",
    nextStep: 5,
    requiredFromState: ["grillComplete"],
    modelTier: "premium_thinking",
    tierRationale: "6-row scorecard verdict against evidence — high-stakes verdict.",
  },
  // Step 6: Skeptic challenge (step 5 routes here only when includesImplementation === true)
  {
    instruction:
      "Load get_skill('pn-skeptic-challenge'). Run skeptic challenge on the implementation plan or roadmap in the strategic frame. Output: proceed, conditional_go or revise. On revise, change the plan in frames and run the skeptic again at this step; step 7 refuses a revise verdict. After user confirms, call workflow_step(step=7) with state: { skepticVerdict: 'proceed' | 'conditional_go' }.",
    gate: "human",
    nextStep: 7,
    requiredFromState: ["pressureTestVerdict"],
    modelTier: "premium",
    tierRationale: "Skeptic on implementation plan.",
  },
  // Step 7: Verdict lock + user spot-check
  {
    instruction:
      "Verdict lock gate. Call workflow_run_query({ run_id, kinds: ['handoff'] }) to surface the evidence log. Present the evidence count per scorecard row and per companion source. Use workflow_confirm with three options: 'confirm' (lock verdict, proceed to delivery), 'revise' (send specific rows back to grill — call workflow_step(step=4) with grillComplete: false, and drop pressureTestVerdict and skepticVerdict from state), 'audit' (render N=3 random evidence citations with verbatim quotes for side-by-side inspection, then return to this step). State explicitly to the user: 'This workflow guarantees auditable evidence, not absolute truth — citation truthfulness depends on your spot-check here.' After user confirms, call workflow_step(step=8) with state: { verdictLocked: <gate record from workflow_confirm> }.",
    gate: "human",
    nextStep: 8,
    requiredFromState: ["pressureTestVerdict"],
  },
  // Step 8: Deliver HTML brief + markdown digest
  {
    instruction:
      "Deliver the business strategy brief. (1) Write the markdown digest first using the structure from 'business-strategy-brief.md.template' (front-matter: run_id, created_at, mode, verdict, selected_angle; sections: scorecard, fatal flaws, competition, first 10 customers, MVP wedge, evidence log, open assumptions, kill criteria). Save to docs/strategy/[slug]-strategy-brief.md. (2) Render the single-file HTML brief using 'business-strategy-brief.html.template' — inline CSS, no external fetch. Section order: verdict badge → idea summary → mode and inputs → scorecard (visual, 6 rows) → fatal flaws → competition → first 10 customers → MVP wedge → evidence log (collapsible) → decision log (collapsible) → open assumptions → kill criteria. If .pncore-design.md exists in the project, apply its design tokens; otherwise use the default from pn-core://reference/aesthetics-baseline.md. Save to docs/strategy/[slug]-strategy-brief.html. (3) Optionally offer a Cursor Canvas — only if Cursor's built-in `canvas` skill is available in the user's session (it is not shipped by pnCore). Skip silently otherwise; the HTML brief is the primary stakeholder artifact. Output both file paths and a provenance summary: evidence count per companion. Business_strategy workflow complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "model",
    nextStep: 8,
    requiredFromState: ["pressureTestVerdict", "verdictLocked"],
  },
];

/**
 * Kahn's algorithm toposort for slice dependency DAGs.
 * Returns the processing order (dependencies first) or null if a cycle exists.
 * sliceIds: all slice ids; dependsOnMap: sliceId → ids it depends on.
 */
function toposortSlices(
  sliceIds: string[],
  dependsOnMap: Record<string, string[]>
): string[] | null {
  const inDegree: Record<string, number> = {};
  const adj: Record<string, string[]> = {};
  for (const id of sliceIds) {
    inDegree[id] = 0;
    adj[id] = [];
  }
  for (const id of sliceIds) {
    for (const dep of dependsOnMap[id]) {
      if (!adj[dep]) adj[dep] = [];
      adj[dep].push(id);
      inDegree[id]++;
    }
  }
  const queue = sliceIds.filter((id) => inDegree[id] === 0);
  const result: string[] = [];
  while (queue.length > 0) {
    const node = queue.shift()!;
    result.push(node);
    for (const neighbor of adj[node]) {
      inDegree[neighbor]--;
      if (inDegree[neighbor] === 0) queue.push(neighbor);
    }
  }
  return result.length === sliceIds.length ? result : null;
}

/** Cursor picker ids; other harnesses resolve their own row per tier (WR-24). */
const TOURNAMENT_PATH_DEFS: Array<{
  id: string;
  constraint: string;
  model: string;
  builderTier: ModelTier;
}> = [
  {
    id: "path-a",
    constraint: "Minimize surface area",
    model: "claude-4.6-sonnet-medium-thinking",
    builderTier: "standard",
  },
  {
    id: "path-b",
    constraint: "Optimize happy path",
    model: "gpt-5.3-codex",
    builderTier: "standard",
  },
  {
    id: "path-c",
    constraint: "Maximize extensibility",
    model: "gemini-3.1-pro",
    builderTier: "standard",
  },
];

const implementationTournamentSteps: StepDef[] = [
  {
    instruction:
      "Load get_skill('pn-best-of-n'). Restate spec in ≤5 sentences. Confirm scope is NOT auth, RLS, payments, or secrets (use parallel review panel instead). List objective gate commands (verifyCommands: [{ cmd, exit: 0 }]). Set tournamentN to 2 or 3 (default from features.bestOfN.defaultN). After user confirms scope and gates, call workflow_step('implementation_tournament', step=1) with state: { specSummary, verifyCommands, tournamentN, scopeConfirmed: <gate record from workflow_confirm> }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Scope and gate checklist before fan-out.",
  },
  {
    instruction:
      "Parallel builder fan-out (see tasks[] when tournamentN ≥ 2). Each path uses Task subagent_type best-of-n-runner in an isolated worktree under .worktrees/. Builders use standard tier (capped by features.bestOfN.maxCostTier). Do NOT merge to main. When all paths report, call workflow_step(step=2) with state: { candidates[], objectiveGateResults[] }.",
    gate: "model",
    nextStep: 2,
    requiredFromState: ["specSummary", "verifyCommands", "scopeConfirmed"],
    modelTier: "standard",
    tierRationale: "Orchestrate parallel builders; implementation runs in subagents.",
  },
  {
    instruction:
      "Hard gate: discard candidates with non-zero verify exit. If zero survivors → go_no_go: no_go. If one survivor → set selectedCandidate to that id, judgeComplete: true, skip LLM judge. If ≥2 survivors → call workflow_step(step=3) with objectiveGateResults and candidates for survivors only.",
    gate: "model",
    nextStep: 3,
    requiredFromState: ["objectiveGateResults"],
    modelTier: "fast",
    tierRationale: "Mechanical elimination from verify exit codes.",
  },
  {
    instruction:
      "Premium judge pass (maker ≠ checker). Score 0–1 per survivor. Compute auto_select with scripts/best-of-n-select.mjs (threshold: features.bestOfN.autoSelectMinDelta, default 0.15). Save audit JSON to docs/audits/best-of-n-YYYY-MM-DD-<slug>.json and validate with scripts/validate-best-of-n-contract.mjs. Human gate when human_gate_required. After winner confirmed, call workflow_step(step=4) with { selectedCandidate, judgeComplete: true, auditPath, taskResults }." +
      GATE_STATE_FROM_CONFIRM,
    gate: "human",
    nextStep: 4,
    requiredFromState: ["objectiveGateResults"],
    modelTier: "premium_thinking",
    tierRationale: "Separate judge tier after objective gates.",
  },
  {
    instruction:
      "Merge or copy winner worktree changes to main. Re-run verifyCommands from step 0. Run pn-build-gate phase-complete on merged diff. Discard loser worktrees under .worktrees/. Log report_usage per fan-out/judge/merge when MCP available. When merge and verify pass, call workflow_step('implementation_tournament', step=5) with state: { mergeComplete: true, selectedCandidate, auditPath, specSummary, taskResults: { implementation_tournament: '<merge summary>' }, plan, skepticPassed, planArtifactPath, planSummary, discoverySpec } (pass plan fields when parent full_dev supplied them; standalone tournaments must include specSummary).",
    gate: "model",
    nextStep: 5,
    requiredFromState: ["selectedCandidate", "judgeComplete"],
    modelTier: "standard",
    tierRationale: "Merge winner and run project verify gates.",
  },
  {
    instruction:
      "TOURNAMENT HANDOFF — continue delivery on main via full_dev review phase (specialists skipped; implementation came from tournament). Call workflow_step('full_dev', 5, { run_id, tournamentHandoff: true, specSummary, specialistList: ['implementation_tournament'], taskResults: { implementation_tournament: <same merge summary> }, mergeComplete: true, selectedCandidate, auditPath, plan, skepticPassed, discoverySpec }). When no parent full_dev plan exists (standalone tournament), omit plan/skepticPassed — full_dev accepts specSummary-only handoff. Follow returned full_dev instructions through step 6. Implementation tournament workflow complete after full_dev step 6." +
      paperclipWorkflowHint(),
    gate: "model",
    nextStep: 5,
    requiredFromState: ["mergeComplete", "selectedCandidate"],
    modelTier: "fast",
    tierRationale: "Hand off to full_dev review; no further tournament steps.",
  },
];

const featureProgramSteps: StepDef[] = [
  {
    instruction:
      "Feature-program workflow (multi-slice hierarchical orchestration). Load get_skill('pn-discovery-questionnaire'). Present all sections and gate on user confirmation. Save spec to docs/discovery/YYYY-MM-DD-<programSlug>.md. Ask for a program slug (kebab-case, e.g. 'user-auth-payments') and confirm the program branch name (default: program/<programSlug>). After user confirms, call workflow_step('feature_program', step=1) with state: { discoveryPath, programSlug, programBranch }.",
    gate: "human",
    nextStep: 1,
    requiredFromState: [],
    modelTier: "fast",
    tierRationale: "Structured program discovery Q&A; decomposition is step 1.",
  },
  {
    instruction:
      "Decompose into vertical slices using get_skill('pn-program-orchestration') and get_skill('pn-slice-contracts'). HARD EXIT: if the program resolves to a single slice, output 'Single-slice program — run /pn-build instead.' and stop. For ≥2 slices: (a) Define each slice with id, title, ownedPaths[], dependsOn[], contractsProduced[], contractsConsumed[]. Sizing rule: target ≤4 files / ≤100 LOC per specialist task inside each slice. (b) Lock interface contracts (TS interfaces, JSON Schema, or OpenAPI stubs) in docs/refs/contracts/<programSlug>/. (c) Emit .cursor/worktrees.json with per-slice setup commands for the project stack (see get_skill('pn-slice-contracts') for templates). (d) Validate the dependency DAG — workflow_step enforces no cycles at step 1. Present slices and contracts for user confirmation. After confirmed, call workflow_step('feature_program', step=2) with state: { slices, contractsPath, worktreesConfigPath }.",
    gate: "human",
    nextStep: 2,
    requiredFromState: ["discoveryPath", "programSlug"],
    modelTier: "premium_thinking",
    tierRationale: "DAG design + contract authoring across the program.",
  },
  {
    instruction:
      "Per-slice planning. Run get_skill('pn-writing-plans') for each slice. Save each plan to docs/plans/<programSlug>/<sliceId>.md. Set slices[i].planArtifactPath and slices[i].planSummary (≤500 words each). Run get_skill('pn-skeptic-challenge') on each plan. After all plans are confirmed, call workflow_step('feature_program', step=3) with state: { slices (with planArtifactPath and planSummary populated for every slice), slicesPlanned: true }." +
      PROBE_OPT_IN,
    gate: "model",
    nextStep: 3,
    requiredFromState: ["slices", "contractsPath"],
    modelTier: "premium",
    tierRationale: "Plan per slice with skeptic challenge each.",
  },
  {
    instruction:
      "Parallel slice execution (see tasks[] from workflow_step response). Each slice runs a full_dev workflow (starting at step 3 — specialist routing) in its own git worktree. Pass the slice's plan, planArtifactPath, planSummary, and skepticPassed: <gate record from workflow_confirm> as the child state, plus discoverySpec from the program state." +
      GATE_STATE_FROM_CONFIRM +
      " When all slices complete, update each slice's runId, worktreePath, branch, and status in slices[], then call workflow_step('feature_program', step=4) with state: { slices (updated), taskResults (one entry per slice id) }.",
    gate: "model",
    nextStep: 4,
    requiredFromState: ["slices", "slicesPlanned"],
  },
  {
    instruction:
      "Integration gate. Step 4 runs in two sub-phases — call workflow_step(step=4) again after each sub-phase:\n\nSub-phase A — Verifier gate: For each slice in mergeQueueOrder, run pn-testing-specialist and contract-conformance checks in the slice worktree. Set slices[i].verifierReport = { passed: true/false, evidence: '...' }. When all slices pass, call workflow_step(step=4) with updated slices[] and mergeQueueOrder.\n\nSub-phase B — Sequential merge: Merge each verified slice into the program branch in mergeQueueOrder. After each merge: run build + tests; use get_skill('pn-merge-conflict-fix') for conflicts; commit. When all merged, call workflow_step('feature_program', step=5) with state: { mergeComplete: true, mergedSlices }.",
    gate: "human",
    nextStep: 5,
    requiredFromState: ["slices", "taskResults"],
    modelTier: "premium",
    tierRationale: "Verifier gate + sequential merge across slices.",
  },
  {
    instruction:
      "Program review. Load get_command('pn-review'). Run review+optimize pass on the merged program branch. Run get_skill('pn-skeptic-challenge') post-build on the full program. Run get_skill('pn-docs-sync'). Output a program summary covering all slices, verifier results, and skeptic verdict. Feature-program workflow complete." +
      paperclipWorkflowHint() +
      " Do not call workflow_step again.",
    gate: "human",
    nextStep: 5,
    requiredFromState: ["mergeComplete"],
    modelTier: "premium",
    tierRationale: "Cross-slice review and skeptic on the merged program.",
  },
];

// withHandoff() appends a HANDOFF_AFTER_STEP reminder so each step writes to
// .pncore/workflow-handoff.jsonl for cross-session resume. It is applied only
// to multi-phase workflows where losing context between sessions is costly:
//   design, full_dev, project_kickoff, backend_audit, unreal_feature, godot_feature,
//   fsi_analyst_draft, business_strategy, media_director, feature_program,
//   implementation_tournament.
// The remaining workflows (prompt_optimize, frontend_audit, image_create,
// visual_tweak, game_feature) are short, atomic, or single-artifact
// flows where the handoff log adds noise without recovery value. Add withHandoff()
// when a new workflow has >=4 steps OR spans multiple sessions.
/** Internal engine step keys — not exposed on workflowTypeEnum. */
export const INTERNAL_ENGINE_WORKFLOW_TYPES = ["unreal_feature", "godot_feature"] as const;

export const workflowSteps: Record<WorkflowType, StepDef[]> = {
  design: withHandoff(designSteps),
  full_dev: withHandoff(fullDevSteps),
  project_kickoff: withHandoff(projectKickoffSteps),
  prompt_optimize: promptOptimizeSteps,
  frontend_audit: frontendAuditSteps,
  backend_audit: withHandoff(backendAuditSteps),
  image_create: imageCreateSteps,
  visual_tweak: visualTweakSteps,
  game_feature: gameFeatureSteps,
  /** engine_feature routes to unreal_feature or godot_feature via state.engine in getWorkflowStep. */
  engine_feature: withHandoff(unrealFeatureSteps),
  unreal_feature: withHandoff(unrealFeatureSteps),
  godot_feature: withHandoff(godotFeatureSteps),
  fsi_analyst_draft: withHandoff(fsiAnalystDraftSteps),
  business_strategy: withHandoff(businessStrategySteps),
  media_director: withHandoff(mediaDirectorSteps),
  feature_program: withHandoff(featureProgramSteps),
  implementation_tournament: withHandoff(implementationTournamentSteps),
};

/** Workflow types exposed via MCP tools (workflowTypeEnum). */
export const PUBLIC_WORKFLOW_TYPES = (Object.keys(workflowSteps) as WorkflowType[]).filter(
  (t) => !(INTERNAL_ENGINE_WORKFLOW_TYPES as readonly string[]).includes(t)
);

/**
 * Resolve the model tier for a (workflowType, step) pair, applying per-step
 * overrides and global tier aliases from features.json / PNCORE_FEATURES.
 * Used by the suggest_model_tier MCP tool and by withTierHint() below.
 */
export function resolveStepTier(
  workflowType: WorkflowType,
  step: number,
  model: ModelHarness = modelHarness()
): SuggestedModelTier | null {
  const steps = workflowSteps[workflowType];
  if (!steps || step < 0 || step >= steps.length) return null;
  const def = steps[step];
  const stepTier: ModelTier = def.modelTier ?? "standard";
  const features = loadFeatures();
  const overrideKey = `${workflowType}.${step}`;
  const override = features.modelTierOverrides[overrideKey];
  const beforeAlias: ModelTier = override && isModelTier(override) ? override : stepTier;
  const finalTier = applyTierAlias(beforeAlias, features.tierAliases);
  return buildSuggestedTier(finalTier, def.tierRationale, model.harness, model.source);
}

export type ModelHarness = { harness: HarnessId; source: ModelHarnessSource };

/**
 * Harness whose model ids the hints name (ADR-0030): PNCORE_HARNESS, then process env, then
 * workspace folders (same precedence as harness_detect); Cursor when nothing is detected.
 */
export function modelHarness(
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; harness?: HarnessId } = {}
): ModelHarness {
  if (opts.harness) return { harness: opts.harness, source: "argument" };
  const d = detectHarness({ cwd: opts.cwd, env: opts.env });
  if (d.primary === null) return { harness: "cursor", source: "default" };
  const ev = d.evidence.find((e) => e.harness === d.primary);
  return { harness: d.primary, source: ev?.source ?? "default" };
}

/**
 * Attach `suggestedModelTier` to a WorkflowStepResult and prepend a short
 * inline hint to `instruction` when the resolved tier is non-standard. Central
 * helper so every early-return branch in getWorkflowStep is consistent.
 *
 * Pass `override` when a branch describes work whose tier differs from the
 * step's default — e.g. an iteration loop-back instructs the model to redo
 * a previous step's work, so the previous step's tier is more honest.
 */
function withTierHint(
  result: WorkflowStepResult,
  workflowType: WorkflowType,
  step: number,
  state: Record<string, unknown>,
  override?: { tier: ModelTier; rationale?: string }
): WorkflowStepResult {
  let suggested: SuggestedModelTier | null;
  const features = loadFeatures();
  const model = modelHarness();
  if (override) {
    const aliased = applyTierAlias(override.tier, features.tierAliases);
    suggested = buildSuggestedTier(aliased, override.rationale, model.harness, model.source);
  } else {
    suggested = resolveStepTier(workflowType, step, model);
  }
  let enriched: WorkflowStepResult = result;
  if (suggested !== null) {
    if (suggested.tier === "standard") {
      enriched = { ...result, suggestedModelTier: suggested };
    } else {
      enriched = {
        ...result,
        suggestedModelTier: suggested,
        instruction: `${renderTierHint(suggested)}\n\n${result.instruction}`,
      };
    }
  }
  return applyOrchestrationLead(enriched, state, {
    tierAliases: features.tierAliases,
    parallel: enriched.parallel === true,
    harness: model.harness,
  });
}

function loadSpecialistsConfig(): { parallelGroups?: Record<string, number> } | null {
  const res = getResource("pn-core://config/specialists.json");
  if (!res) return null;
  try {
    return JSON.parse(res.text) as { parallelGroups?: Record<string, number> };
  } catch (err) {
    debug("workflows", "specialists.json parse failed (treated as missing)", {
      err: String(err),
    });
    return null;
  }
}

/** parallelGroups[id] > 0 → parallel batch after sequential phase; else sequential-first (scaffold, etc.). */
function partitionSpecialistsForParallel(
  list: string[],
  groups: Record<string, number>
): {
  sequentialIds: string[];
  parallelIds: string[];
  canParallelizeParallelIds: boolean;
} {
  const sequentialIds = list.filter((id) => !(groups[id] > 0));
  const parallelIds = list.filter((id) => groups[id] > 0);
  const vals = parallelIds.map((id) => groups[id]);
  const canParallelizeParallelIds =
    parallelIds.length >= 2 && vals.length === parallelIds.length && new Set(vals).size === 1;
  return { sequentialIds, parallelIds, canParallelizeParallelIds };
}

const GATE_RESULT_KEYS = ["skepticPassed", "skepticOutputPassed", "reviewComplete"] as const;

/**
 * Steps whose definition handles a failed `skepticOutputPassed` by looping back (iteration cap,
 * approval). Every other required gate key that is `false` blocks: a failed gate never advances.
 */
const FAILED_GATE_LOOP_BACKS = new Set([
  "design:4:skepticOutputPassed",
  "unreal_feature:3:skepticOutputPassed",
  "godot_feature:3:skepticOutputPassed",
]);

/** True when this step answers a failed skepticOutputPassed by sending the run back to build. */
export function loopsBackOnFailedOutput(workflowType: string, step: number): boolean {
  return FAILED_GATE_LOOP_BACKS.has(`${workflowType}:${step}:skepticOutputPassed`);
}

export function failedGateKey(
  workflowType: string,
  step: number,
  state: Record<string, unknown>,
  requiredFromState: readonly string[]
): string | undefined {
  for (const key of GATE_RESULT_KEYS) {
    if (!requiredFromState.includes(key)) continue;
    if (state[key] !== false) continue;
    if (FAILED_GATE_LOOP_BACKS.has(`${workflowType}:${step}:${key}`)) continue;
    return key;
  }
  return undefined;
}

/** Workflow types removed from the public enum, with the replacement to name in the error. */
const RETIRED_WORKFLOW_TYPES: Record<string, string> = {
  svg_create:
    "svg_create was retired in 0.22.0 (ADR-0024): use image_create with imageSpec.format 'svg'.",
};

// ─── Probe phase (ADR-0030) ─────────────────────────────────────────────────

/** Minutes a feasibility probe may run before its stop rule ends it. */
export const PROBE_BUDGET_MINUTES = 15;

/** Build-entry step (probe runs here when state.probe is true) and the plan step a stop returns to. */
export const PROBE_STEPS: Partial<Record<WorkflowType, { step: number; planStep: number }>> = {
  full_dev: { step: 3, planStep: 2 },
  unreal_feature: { step: 2, planStep: 1 },
  godot_feature: { step: 2, planStep: 1 },
  feature_program: { step: 3, planStep: 2 },
};

export type ProbeResult = {
  verdict: "go" | "stop";
  target: string;
  stopRule: string;
  minutes: number;
  evidence: string;
};

/** Error text when `v` is not a usable probeResult record, else undefined. */
export function probeResultError(v: unknown): string | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    return "probeResult must be a record { verdict, target, stopRule, minutes, evidence }.";
  }
  const r = v as Record<string, unknown>;
  const missing: string[] = [];
  if (r.verdict !== "go" && r.verdict !== "stop") missing.push("verdict ('go' | 'stop')");
  for (const k of ["target", "stopRule", "evidence"]) {
    if (typeof r[k] !== "string" || (r[k] as string).trim() === "") missing.push(k);
  }
  if (typeof r.minutes !== "number" || !Number.isFinite(r.minutes) || r.minutes < 0) {
    missing.push("minutes (number ≥ 0)");
  }
  return missing.length > 0
    ? `probeResult is missing or invalid: ${missing.join(", ")}.`
    : undefined;
}

function probeInstruction(workflowType: WorkflowType, step: number): string {
  return (
    `PROBE PHASE (state.probe is true): before any build work, spend at most ${PROBE_BUDGET_MINUTES} minutes proving the plan's riskiest assumption: the riskiest tool route (an MCP tool, engine API, importer, exporter or file format the build depends on) or the performance ceiling (frame time, memory, latency, file size at the target scale). ` +
    "Write the stop rule before you start: the observation that ends the probe with verdict stop (e.g. 'the tool cannot write the asset type', 'frame time above 16.7 ms at the target count'). " +
    "Build the smallest throwaway that exercises it; do not start the build and do not keep the throwaway. " +
    `At minute ${PROBE_BUDGET_MINUTES} stop whether done or not: an unfinished probe is a stop. ` +
    `Then call workflow_step('${workflowType}', step=${step}) with the same state plus probeResult: { verdict: 'go' | 'stop', target, stopRule, minutes, evidence } where evidence names the command, the numbers measured and any artifact path. With the run log on, the engine measures minutes from this served probe phase and its figure replaces yours.` +
    HANDOFF_AFTER_STEP
  );
}

/**
 * Probe gate for the build-entry step. Returns a result or error to send back, or null when
 * the step proceeds normally (no probe requested, or the probe passed).
 */
function probePhase(
  workflowType: WorkflowType,
  step: number,
  state: Record<string, unknown>
): WorkflowStepResult | { error: string } | null {
  const at = PROBE_STEPS[workflowType];
  if (!at || at.step !== step || state.probe !== true) return null;
  if (state.probeResult === undefined || state.probeResult === null) {
    return withTierHint(
      {
        instruction: probeInstruction(workflowType, step),
        nextStep: step,
        requiredInputs: ["probeResult"],
        gate: "model",
        done: false,
        workflowPhase: "probe",
      },
      workflowType,
      step,
      state,
      {
        tier: "standard",
        rationale: "Timeboxed feasibility probe; the stop rule decides, not the model.",
      }
    );
  }
  const invalid = probeResultError(state.probeResult);
  if (invalid) return { error: `Step ${step} probe: ${invalid}` };
  const r = state.probeResult as ProbeResult;
  if (r.verdict === "go" && r.minutes > PROBE_BUDGET_MINUTES) {
    return {
      error: `Step ${step} probe ran ${r.minutes} minutes, over the ${PROBE_BUDGET_MINUTES}-minute budget. The stop rule ends an overrunning probe: record verdict 'stop' and replan, or narrow the target and probe again with probeResult cleared.`,
    };
  }
  if (r.verdict === "stop") {
    return withTierHint(
      {
        instruction:
          `PROBE STOPPED on '${r.target}' (stop rule: ${r.stopRule}). Evidence: ${r.evidence}. Do not build. Return to planning: call workflow_step('${workflowType}', step=${at.planStep}) with the existing state, probeResult kept as evidence, and a revised plan that removes or replaces the blocked route. After the revised plan passes skeptic, either clear probe or set probeResult: null to probe the new route.` +
          HANDOFF_AFTER_STEP,
        nextStep: at.planStep,
        requiredInputs: requiredAt(workflowType, at.planStep),
        gate: "human",
        done: false,
        workflowPhase: "probe",
      },
      workflowType,
      step,
      state,
      { tier: "premium", rationale: "Replan around a blocked route found by the probe." }
    );
  }
  return null;
}

function requiredAt(workflowType: WorkflowType, step: number): string[] {
  return workflowSteps[workflowType]?.[step]?.requiredFromState ?? [];
}

// ─── Brief-provided discovery (ADR-0030) ────────────────────────────────────

const BRIEF_NEXT_STATE: Partial<Record<WorkflowType, string>> = {
  full_dev:
    "{ discoverySpec, includeGenerativeMedia, briefProvided: true } (put the generative-media yes/no question in the same confirm)",
  project_kickoff: "{ discoverySpec, discoveryPath, briefProvided: true }",
  feature_program:
    "{ discoveryPath, programSlug, programBranch, briefProvided: true } (put the program slug and branch in the same confirm)",
};

/**
 * Step-0 instruction when the user supplied a complete brief (state.briefProvided). Returns
 * null when the workflow has no brief path or the brief flag is off.
 */
export function briefStep0(
  workflowType: WorkflowType,
  state: Record<string, unknown>
): { instruction: string } | { error: string } | null {
  const next = BRIEF_NEXT_STATE[workflowType];
  if (!next || state.briefProvided !== true) return null;
  if (state.intent === "involved") {
    return {
      error:
        "briefProvided conflicts with intent 'involved': involved runs gate every discovery section. Drop briefProvided or change intent.",
    };
  }
  const brief = typeof state.brief === "string" ? state.brief.trim() : "";
  const briefPath = typeof state.briefPath === "string" ? state.briefPath.trim() : "";
  if (brief === "" && briefPath === "") {
    return {
      error:
        "briefProvided requires state.brief (the brief text) or state.briefPath (workspace path to it).",
    };
  }
  return {
    instruction:
      "BRIEF PROVIDED: the user supplied a complete product brief and asked not to restate it. Load get_skill('pn-discovery-questionnaire') and follow § Brief mode. " +
      `Write the discovery spec from the brief (${briefPath !== "" ? `state.briefPath: ${briefPath}` : "state.brief"}) to docs/discovery/YYYY-MM-DD-<slug>.md: map the brief onto the spec sections, do not echo the brief back, and mark every value the brief does not state as 'Assumption: <value>'. Security and backend items the brief leaves open are assumptions too, never silent defaults. ` +
      "Replace the per-section gates with one confirm (ask_question or workflow_confirm): list only the numbered assumptions with the value you chose and accept one short answer that confirms or corrects them. Record the answer in the spec with the user's words. " +
      `After the user confirms, call workflow_step(step=1) with state: ${next}.` +
      HANDOFF_AFTER_STEP,
  };
}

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
};

const STRATEGY_MODES = ["idea", "codebase", "hybrid"];
const STRATEGY_VERDICTS = ["Strong", "Weak", "Pivot"];

/**
 * business_strategy entry checks (ADR-0004 amendment, 2026-12-21). The routing keys are closed
 * enums, so an unknown value is refused instead of falling through to the default route, and the
 * steps after the verdict need the values that route to them. They hold with the run log off too,
 * where step sequencing does not run.
 */
function strategyRouteError(step: number, state: Record<string, unknown>): string | undefined {
  const mode = state.mode;
  if (step <= 1 && mode != null && !STRATEGY_MODES.includes(mode as string)) {
    return `Step ${step} blocked: mode must be one of ${STRATEGY_MODES.join(", ")}; got ${JSON.stringify(mode)}.`;
  }
  const verdict = state.pressureTestVerdict;
  if (step === 5 && verdict != null && !STRATEGY_VERDICTS.includes(verdict as string)) {
    return `Step 5 blocked: pressureTestVerdict must be one of ${STRATEGY_VERDICTS.join(", ")}; got ${JSON.stringify(verdict)}.`;
  }
  if (step >= 6 && verdict !== "Strong") {
    return `Step ${step} blocked: pressureTestVerdict is ${JSON.stringify(verdict)}. Only a Strong verdict passes step 5; call step 5 with the verdict and the engine routes it.`;
  }
  if (step >= 7 && state.includesImplementation === true) {
    const v = state.skepticVerdict;
    const skeptic = isSkepticGateRecord(v) ? v.verdict : v;
    if (skeptic !== "proceed" && skeptic !== "conditional_go") {
      return `Step ${step} blocked: includesImplementation is true and skepticVerdict is ${JSON.stringify(skeptic ?? null)}. Run step 6 and pass its verdict; only "proceed" or "conditional_go" advances.`;
    }
  }
  return undefined;
}

/** A loop cap refusal; the handler answers it with a consumed approval ticket or refuses. */
export type CapReachedError = { error: string; capReached: true };

export function isCapReached(r: unknown): r is CapReachedError {
  return typeof r === "object" && r !== null && (r as { capReached?: unknown }).capReached === true;
}

/**
 * Loop count for a cap: the engine's served count when the run log is on, else the state
 * counter (run log off: published limit, ADR-0033).
 */
function loopCount(state: Record<string, unknown>, key: string, engine: StepEngineFacts): number {
  if (typeof engine.loopCount === "number") return engine.loopCount;
  const v = state[key];
  return typeof v === "number" ? v : 0;
}

const LOOP_COUNT_NOTE = (key: string, n: number) =>
  ` The engine counts this loop-back from the run log; set ${key}: ${n} in state only when the run log is off.`;

export function getWorkflowStep(
  workflowType: WorkflowType,
  step: number,
  state: Record<string, unknown>,
  engineFacts: StepEngineFacts = {}
): WorkflowStepResult | { error: string } | CapReachedError {
  // engine_feature: routes to unreal_feature or godot_feature based on state.engine.
  if (workflowType === "engine_feature") {
    const engine = state.engine as string | undefined;
    if (engine !== "unreal" && engine !== "godot") {
      return {
        error:
          "engine_feature requires state.engine: 'unreal' | 'godot'. Set it in workflow state before calling workflow_step.",
      };
    }
    // Delegate to underlying engine type without emitting a deprecation note.
    return getWorkflowStep((engine + "_feature") as WorkflowType, step, state, engineFacts);
  }

  const retired = RETIRED_WORKFLOW_TYPES[workflowType as string];
  if (retired) return { error: retired };
  const steps = workflowSteps[workflowType];
  if (!steps) return { error: `Unknown workflow type: ${workflowType}` };
  if (step < 0 || step >= steps.length)
    return { error: `Invalid step ${step} for workflow ${workflowType}` };

  const def = steps[step];

  // A no-go skeptic record is a failed gate: it takes the loop-back branch, like `false` (ADR-0034).
  if (loopsBackOnFailedOutput(workflowType, step) && isNoGoRecord(state.skepticOutputPassed)) {
    state = { ...state, skepticOutputPassed: false };
  }

  // full_dev step 5: accept specialistsComplete, taskResults, or tournament handoff
  if (workflowType === "full_dev" && step === 5) {
    if (state.tournamentHandoff === true) {
      const results = state.taskResults as Record<string, unknown> | undefined;
      const summary = results?.implementation_tournament;
      if (summary === undefined || summary === null || String(summary).trim() === "") {
        return {
          error:
            "Step 5 tournamentHandoff requires taskResults.implementation_tournament with a non-empty merge summary from implementation_tournament step 5.",
        };
      }
      const hasPlan = typeof state.plan === "string" && state.plan.trim() !== "";
      const hasSpec = typeof state.specSummary === "string" && state.specSummary.trim() !== "";
      if (!hasPlan && !hasSpec) {
        return {
          error:
            "Step 5 tournamentHandoff requires plan or specSummary for review context. Standalone tournaments pass specSummary from implementation_tournament state.",
        };
      }
    } else {
      const hasComplete = state.specialistsComplete === true;
      const list = state.specialistList as string[] | undefined;
      const results = state.taskResults as Record<string, unknown> | undefined;
      const hasTaskResults =
        Array.isArray(list) &&
        list.length > 0 &&
        results &&
        typeof results === "object" &&
        list.every((id) => results[id] != null && String(results[id]).trim() !== "");
      if (!hasComplete && !hasTaskResults) {
        return {
          error:
            "Step 5 requires state: specialistsComplete (true) or taskResults (object with an entry for each specialist in specialistList). Complete step 4 first.",
        };
      }
    }
  } else {
    const missing = def.requiredFromState.filter((key) => {
      const val = state[key];
      return val === undefined || val === null || (typeof val === "string" && val.trim() === "");
    });
    if (missing.length > 0) {
      const prevStep = step - 1;
      return {
        error: `Step ${step} requires state: ${missing.join(", ")}. Complete step ${prevStep >= 0 ? prevStep : "0"} first and call workflow_step with the required state from that step.`,
      };
    }
  }

  const failedGate = failedGateKey(workflowType, step, state, def.requiredFromState);
  if (failedGate) {
    return {
      error: `Step ${step} blocked: ${failedGate} is false (the gate failed). Address the must_fix items and re-run the skeptic, or loop back, before advancing.`,
    };
  }

  if (typedEnvelopesEnabled() && state.taskResults && typeof state.taskResults === "object") {
    const envelopeCheck = validateTaskResults(state.taskResults as Record<string, unknown>);
    if ("error" in envelopeCheck) {
      return { error: envelopeCheck.error };
    }
  }

  const ipError = ipClearanceError(step, state, def.requiredFromState);
  if (ipError) return { error: ipError };

  const skepticGateCheck = applySkepticGateStateChecks(step, state, def.requiredFromState);
  if (skepticGateCheck?.error) {
    const loop =
      isNoGoRecord(state.skepticOutputPassed) && loopsBackOnFailedOutput(workflowType, step - 1)
        ? ` To loop back to build, call step ${step - 1} with this record.`
        : "";
    return { error: skepticGateCheck.error + loop };
  }
  const skepticGateWarning = skepticGateCheck?.warning;

  if (workflowType === "full_dev" && step === 3 && loadFeatures().strictPlanSummary) {
    const pa = state.planArtifactPath;
    const ps = state.planSummary;
    if (typeof pa !== "string" || pa.trim() === "" || typeof ps !== "string" || ps.trim() === "") {
      return {
        error:
          "Step 3 requires non-empty planArtifactPath (path to full plan under docs/plans/) and planSummary when strictPlanSummary is enabled (pn-core://config/features.json or PNCORE_FEATURES).",
      };
    }
  }

  if (workflowType === "business_strategy") {
    const routeError = strategyRouteError(step, state);
    if (routeError) return { error: routeError };
  }

  if (workflowType === "media_director") {
    const modelError = mediaModelError(step, state);
    if (modelError) return { error: modelError };
  }

  const probe = probePhase(workflowType, step, state);
  if (probe) return probe;

  // full_dev step 3: optional gated GitHub Issues phase before specialist routing (same step index)
  if (
    workflowType === "full_dev" &&
    step === 3 &&
    state.createGithubIssues === true &&
    state.githubVerticalSlicesComplete !== true
  ) {
    return withTierHint(
      {
        instruction:
          "GITHUB_ISSUES_PHASE (optional gated automation): State.createGithubIssues is true. Ensure the official GitHub MCP server ([github/github-mcp-server](https://github.com/github/github-mcp-server)) exposes issues + labels toolsets (see upstream docs). Load get_skill('pn-github-vertical-slices'); use discoverySpec, plan, planArtifactPath, and planSummary from state to create tracer-bullet Issues in dependency order. If MCP is unavailable or the user declines Issue creation, set githubIssuesSkipped: true. When finished, call workflow_step(step=3) with the same state keys plus githubVerticalSlicesComplete: true (preserve intent when set)." +
          HANDOFF_AFTER_STEP,
        nextStep: 3,
        requiredInputs: ["githubVerticalSlicesComplete"],
        gate: "human",
        done: false,
        workflowPhase: "github_issues",
      },
      workflowType,
      step,
      state,
      { tier: "premium", rationale: "Vertical slicing into tracer-bullet GitHub Issues." }
    );
  }

  const nextDef = step + 1 < steps.length ? steps[step + 1] : null;
  const intent = state.intent as WorkflowIntent | undefined;
  let instruction = def.instruction;
  let gate = def.gate;

  // full_dev intent=involved: stricter instructions and gates
  if (workflowType === "full_dev" && intent === "involved") {
    if (step === 0) {
      instruction = fullDevStep0Involved;
    } else if (step === 1) {
      instruction =
        "Load get_skill('pn-prior-art-research'). Run from discoverySpec, save to docs/research/. Recommend adapt vs build. REQUIRED: wait for explicit user confirmation before proceeding. After confirmed, call workflow_step(step=2) with state: { priorArt, intent: 'involved' }.";
      gate = "human";
    } else if (step === 2) {
      instruction =
        "Load get_skill('pn-writing-plans'). Create plan from discoverySpec + priorArt. Save to docs/plans/. Run get_skill('pn-skeptic-challenge') — output both. REQUIRED: wait for user confirmation. After confirmed, call workflow_step(step=3) with state: { plan, skepticPassed: <gate record from workflow_confirm>, intent: 'involved', planArtifactPath, planSummary }." +
        GATE_STATE_FROM_CONFIRM +
        " Optional: **createGithubIssues: true** for gated GitHub Issue slicing on step 3 before specialists." +
        PROBE_OPT_IN;
    } else if (step === 3) {
      instruction =
        "Read pn-core://config/specialists.json. Select specialists (same REQUIRED inclusions as standard flow — see step 3 base instruction). Present list for confirmation. REQUIRED: wait for user confirmation. After confirmed, call workflow_step(step=4) with state: { specialistList, routeConfirmed: <gate record from workflow_confirm>, intent: 'involved' }.";
    } else if (step === 5) {
      instruction =
        "Load get_command('pn-review'). Run review+optimize pass. Apply best practices (pn-core://reference/best-practices.md). Fix once if issues. Run get_skill('pn-skeptic-challenge') post-build. Run get_skill('pn-docs-sync'). Output summary. REQUIRED: wait for user confirmation. After confirmed, call workflow_step(step=6) with state: { reviewComplete: <gate record>, skepticOutputPassed: <gate record>, verifyAttestationIds, intent: 'involved' }." +
        RELEVANT_GUIDANCE_ONLY +
        GATE_STATE_FROM_CONFIRM;
    }
  }

  if (step === 0) {
    const brief = briefStep0(workflowType, state);
    if (brief && "error" in brief) return brief;
    if (brief) instruction = brief.instruction;
  }

  const baseResult: WorkflowStepResult = {
    instruction,
    nextStep: def.nextStep,
    requiredInputs: nextDef?.requiredFromState ?? [],
    gate,
    done: step >= steps.length - 1,
  };

  // full_dev step 4: parallel specialists; phased when group-0 and group-1+ both appear
  if (workflowType === "full_dev" && step === 4) {
    const list = state.specialistList as string[] | undefined;
    if (Array.isArray(list) && list.length >= 1) {
      const config = loadSpecialistsConfig();
      const groups = config?.parallelGroups;
      if (groups && typeof groups === "object") {
        const g = groups as Record<string, number>;
        const { sequentialIds, parallelIds, canParallelizeParallelIds } =
          partitionSpecialistsForParallel(list, g);
        const phased = sequentialIds.length > 0 && canParallelizeParallelIds;
        const seqDone = state.specialistSequentialComplete === true;
        const tr =
          state.taskResults && typeof state.taskResults === "object"
            ? (state.taskResults as Record<string, unknown>)
            : {};
        const seqSummariesComplete = sequentialIds.every(
          (id) => tr[id] != null && String(tr[id]).trim() !== ""
        );

        if (phased) {
          if (!seqDone) {
            const seqHint = sequentialIds.join(", ");
            const parHint = parallelIds.join(", ");
            const trKeys = sequentialIds.map((id) => `"${id}"`).join(", ");
            return withTierHint(
              {
                ...baseResult,
                instruction: `Two-phase specialist run (parallelGroups in config/specialists.json). Phase A — sequential: run these specialists in list order before any parallel work: ${seqHint}. Apply each agent's scope and skills; each runs its own post-step review where applicable. For pn-assets-manager in Phase A: pass discoverySpec and plan; use the same batch-mode prompt as in this workflow's step-4 instructions. When Phase A is complete, call workflow_step with step=4 and the same specialistList and routeConfirmed (and intent if set), plus specialistSequentialComplete: true and taskResults with a non-empty summary for each Phase A specialist (${trKeys}). You will then receive Phase B to run in parallel: ${parHint}. Do not call workflow_step with step=5 until Phase B is done and taskResults includes every id in specialistList.`,
              },
              workflowType,
              step,
              state
            );
          }
          if (!seqSummariesComplete) {
            return {
              error: `Phase A incomplete: taskResults must contain a non-empty summary for each sequential specialist before Phase B: ${sequentialIds.join(", ")}.`,
            };
          }
          const tasks: WorkflowTask[] = parallelIds.map((id) => ({
            id,
            agentId: id,
            instruction: `Apply get_agent('${id}') scope and skills. When done, set taskResults['${id}'] to a short summary (keep existing Phase A entries). When every specialist in specialistList has a summary, call workflow_step(step=5, state) with that full taskResults object.`,
          }));
          return withTierHint(
            {
              ...baseResult,
              instruction: `Phase B — parallel: run these specialists in parallel (or any order): ${parallelIds.join(", ")}. Merge summaries into taskResults; preserve Phase A keys. When all Phase B tasks are done, call workflow_step with step=5 and state containing taskResults with one entry per id in specialistList: ${list.map((id) => `"${id}": "<summary>"`).join(", ")}.`,
              parallel: true,
              tasks,
            },
            workflowType,
            step,
            state
          );
        }

        if (
          list.length >= 2 &&
          sequentialIds.length === 0 &&
          canParallelizeParallelIds &&
          parallelIds.length === list.length
        ) {
          const tasks: WorkflowTask[] = list.map((id) => ({
            id,
            agentId: id,
            instruction: `Apply get_agent('${id}') scope and skills. When done, add a short summary to taskResults['${id}'] and call workflow_step(step=5, state) with taskResults for all specialists.`,
          }));
          return withTierHint(
            {
              ...baseResult,
              instruction: `Run the following specialists in parallel (or any order). When all are done, call workflow_step with step=5 and state containing taskResults: { ${list.map((id) => `"${id}": "<summary>"`).join(", ")} }.`,
              parallel: true,
              tasks,
            },
            workflowType,
            step,
            state
          );
        }
      }
    }
  }

  if (workflowType === "full_dev" && step === 5 && loadFeatures().mergePhaseFullDev) {
    const list = state.specialistList as string[] | undefined;
    const results = state.taskResults as Record<string, unknown> | undefined;
    const multiParallel =
      Array.isArray(list) &&
      list.length >= 2 &&
      results &&
      typeof results === "object" &&
      list.every((id) => results[id] != null && String(results[id]).trim() !== "");
    if (multiParallel && state.mergeComplete !== true) {
      return withTierHint(
        {
          instruction:
            "MERGE PHASE (required before review): Check git status for conflict markers; if present, load get_skill('pn-merge-conflict-fix') and resolve. Run the project build (e.g. npm run build) and fix until it passes. Produce one reconciled summary of integrated work across all specialists. Then call workflow_step with workflowType='full_dev', step=5, same specialistList, taskResults, run_id, and mergeComplete: true (plus plan, skepticPassed, routeConfirmed as before).",
          nextStep: 5,
          requiredInputs: ["mergeComplete", "specialistList", "taskResults"],
          gate: "model",
          done: false,
          workflowPhase: "merge",
        },
        workflowType,
        step,
        state,
        { tier: "standard", rationale: "Conflict resolution + build + reconciled summary." }
      );
    }
  }

  // design step 4: when skeptic-on-output failed, loop back to build or gate on approval
  if (workflowType === "design" && step === 4 && state.skepticOutputPassed === false) {
    const iterCount = loopCount(state, "iterationCount", engineFacts);
    if (iterCount >= 2 && engineFacts.capApproved !== true) {
      return {
        capReached: true,
        error: `Design iteration cap reached (iterationCount: ${iterCount}). The skeptic-on-output has failed ${iterCount} time(s) without resolution. Call approval_checkpoint with workflow_type: "design", workflow_step: 4 and run_id to get a pncoreHumanGateTicket, then call workflow_step again with the ticket in state. The engine consumes one ticket per extra cycle. This aligns with the 3 failed attempts rule in pn-skeptic-challenge (iterationCount 2 = 3 build attempts: initial + first retry + second retry after approval).`,
      };
    }
    const nextCount = iterCount + 1;
    return withTierHint(
      {
        instruction:
          `Skeptic on output failed (iteration ${nextCount} of 2 before approval required). Address the issues listed in skepticOutputVerdict. Return to build: call workflow_step("design", 3, state) with the existing plan/skepticPassed/skepticVerdict/assetsComplete fields, clear buildComplete, skepticOutputPassed and skepticOutputVerdict from state, and keep run_id.${LOOP_COUNT_NOTE("iterationCount", nextCount)} After rebuilding, run get_skill("pn-render-verify") if the deliverable is visual, then run get_skill("pn-skeptic-challenge") post-build, then call workflow_step("design", 4, state) with the new skepticOutputPassed and skepticOutputVerdict.` +
          HANDOFF_AFTER_STEP,
        nextStep: 3,
        requiredInputs: def.requiredFromState,
        gate: "human",
        done: false,
      },
      workflowType,
      3,
      state,
      { tier: "standard", rationale: "Rebuild against skeptic-flagged issues." }
    );
  }

  // unreal_feature step 3: when skeptic-on-output failed, loop back to build or gate on approval
  if (workflowType === "unreal_feature" && step === 3 && state.skepticOutputPassed === false) {
    const iterCount = loopCount(state, "iterationCount", engineFacts);
    if (iterCount >= 2 && engineFacts.capApproved !== true) {
      return {
        capReached: true,
        error: `Engine_feature (unreal) iteration cap reached (iterationCount: ${iterCount}). The skeptic-on-output has failed ${iterCount} time(s) without resolution. Call approval_checkpoint with workflow_type: "engine_feature", workflow_step: 3, and run_id to get a pncoreHumanGateTicket, then call workflow_step again with state including engine: "unreal" and the ticket. The engine consumes one ticket per extra cycle. This aligns with the 3 failed attempts rule in pn-skeptic-challenge (iterationCount 2 = 3 build attempts: initial + first retry + second retry after approval).`,
      };
    }
    const nextCount = iterCount + 1;
    return withTierHint(
      {
        instruction:
          `Skeptic on output failed (iteration ${nextCount} of 2 before approval required). Address the issues listed in skepticOutputVerdict. Return to build: call workflow_step("engine_feature", 2, { ...state, engine: "unreal" }) with the existing plan/skepticPassed/skepticVerdict fields, clear buildComplete, skepticOutputPassed and skepticOutputVerdict from state, and keep run_id.${LOOP_COUNT_NOTE("iterationCount", nextCount)} After rebuilding, run get_skill("pn-render-verify") with the UE 5.7 appendix, then run get_skill("pn-skeptic-challenge") post-build, then call workflow_step("engine_feature", 3, { ...state, engine: "unreal" }) with the new skepticOutputPassed and skepticOutputVerdict.` +
          HANDOFF_AFTER_STEP,
        nextStep: 2,
        requiredInputs: def.requiredFromState,
        gate: "human",
        done: false,
      },
      workflowType,
      2,
      state,
      { tier: "standard", rationale: "Rebuild against render-verify and skeptic findings." }
    );
  }

  // business_strategy steps 0 and 1: idea mode has no repository, so codebase intake is passed.
  if (workflowType === "business_strategy" && step <= 1 && state.mode === "idea") {
    return withTierHint(
      {
        ...baseResult,
        instruction:
          step === 0
            ? "Load get_skill('pn-business-strategy-orchestration'). Mode is 'idea': no repository is read. Ask the user to describe the idea. Collect: problem statement, target audience, initial hypotheses (1–3). Produce framing: { problem, audience, hypotheses[] }. Call workflow_step(step=2) with state: { mode: 'idea', framing }." +
              HANDOFF_AFTER_STEP
            : "Idea mode: there is no repository to read, so codebase intake does not run. Call workflow_step(step=2) with the same state." +
              HANDOFF_AFTER_STEP,
        nextStep: 2,
        requiredInputs: steps[2].requiredFromState,
        gate: step === 0 ? "human" : "model",
      },
      workflowType,
      step,
      state,
      step === 1 ? { tier: "fast", rationale: "Routing only: no intake work." } : undefined
    );
  }

  // business_strategy step 5: pressure-test verdict routing
  // No verdict yet → the base instruction, with nextStep 5: the verdict comes back to this step.
  // Pivot → the run ends with a pivot artifact.
  // Weak → loop back to step 4 (grill) with iteration cap 2, then approval_checkpoint.
  // Strong → step 6 (skeptic) when the frame carries an implementation plan, else step 7.
  if (workflowType === "business_strategy" && step === 5) {
    const verdict = state.pressureTestVerdict as string | undefined;
    if (verdict == null) {
      return withTierHint(
        { ...baseResult, requiredInputs: ["pressureTestVerdict"] },
        workflowType,
        step,
        state
      );
    }
    if (verdict === "Strong") {
      const next = state.includesImplementation === true ? 6 : 7;
      return withTierHint(
        {
          ...baseResult,
          instruction:
            (next === 6
              ? "Verdict Strong. The frame carries an implementation plan, so the skeptic step runs: call workflow_step(step=6) with the same state."
              : "Verdict Strong. The frame carries no implementation plan, so there is nothing for the skeptic step to check: call workflow_step(step=7) with the same state.") +
            HANDOFF_AFTER_STEP,
          nextStep: next,
          requiredInputs: steps[next].requiredFromState,
        },
        workflowType,
        step,
        state,
        { tier: "fast", rationale: "Routing only: the verdict is in state." }
      );
    }
    if (verdict === "Pivot") {
      return withTierHint(
        {
          instruction:
            "Pivot verdict reached. The thesis requires a fundamental redirect — this run ends here. Deliver a pivot-path artifact: state the core assumption that failed, identify 2–3 alternative thesis directions with brief rationale for each, and recommend which to explore next. Save to docs/strategy/[slug]-strategy-pivot.md. Inform the user: start a fresh /pn-strategy run for the new thesis. Business_strategy workflow complete (Pivot path)." +
            HANDOFF_AFTER_STEP,
          nextStep: 8,
          requiredInputs: def.requiredFromState,
          gate: "human",
          done: true,
        },
        workflowType,
        step,
        state,
        { tier: "premium", rationale: "Synthesize failure-mode and alternative thesis directions." }
      );
    }
    if (verdict === "Weak") {
      const iterCount = loopCount(state, "discussionIterations", engineFacts);
      if (iterCount >= 2 && engineFacts.capApproved !== true) {
        return {
          capReached: true,
          error: `Business_strategy discussion cap reached (discussionIterations: ${iterCount}). The pressure-test has returned Weak ${iterCount} time(s). Call approval_checkpoint with workflow_type: "business_strategy", workflow_step: 5 and run_id to get a pncoreHumanGateTicket, then call workflow_step again with the ticket in state to continue the grill loop. The engine consumes one ticket per extra cycle.`,
        };
      }
      const nextCount = iterCount + 1;
      return withTierHint(
        {
          instruction:
            `Pressure-test returned Weak (iteration ${nextCount} of 2 before approval required). The scorecard shows gaps — address the weakest rows in grill. Return to grill: call workflow_step("business_strategy", 4, state) with grillComplete: false, drop pressureTestVerdict, and keep the other state fields.${LOOP_COUNT_NOTE("discussionIterations", nextCount)} After grill resolves the gaps, re-run pressure-test (step 5) with updated evidence.` +
            HANDOFF_AFTER_STEP,
          nextStep: 4,
          requiredInputs: def.requiredFromState,
          gate: "human",
          done: false,
        },
        workflowType,
        4,
        state
      );
    }
  }

  // feature_program step 0: gate on featureProgram feature flag
  if (workflowType === "feature_program" && step === 0) {
    if (!loadFeatures().featureProgram) {
      return {
        error:
          'feature_program workflow is behind the featureProgram feature flag (default: false). Enable it by adding {"featureProgram": true} to pn-core://config/features.json or the PNCORE_FEATURES env var. Alternatively, use /pn-build (workflow_step("full_dev", 0, {})) for single-pipeline development.',
      };
    }
  }

  // implementation_tournament step 0: gate on bestOfN.enabled feature flag
  if (workflowType === "implementation_tournament" && step === 0) {
    if (!loadBestOfNFeatures().enabled) {
      return {
        error:
          'implementation_tournament is behind the bestOfN.enabled feature flag (default: false). Enable it by adding {"bestOfN": {"enabled": true}} to pn-core://config/features.json or PNCORE_FEATURES. For skill-only tournaments, use get_skill(\'pn-best-of-n\') or /pn-best-of-n until the flag is on.',
      };
    }
  }

  // feature_program step 1: single-slice hard exit + DAG cycle validation
  if (workflowType === "feature_program" && step === 1) {
    const slices = state.slices as Array<{ id: string; dependsOn?: string[] }> | undefined;
    if (Array.isArray(slices)) {
      if (slices.length < 2) {
        return withTierHint(
          {
            instruction:
              "Single-slice program detected (slices.length < 2). The feature_program tier adds orchestration overhead that is not warranted for a single work stream. Run /pn-build or workflow_step('full_dev', 0, {}) instead — it delivers the same result with lower overhead. Feature-program workflow complete (single-slice exit)." +
              HANDOFF_AFTER_STEP,
            nextStep: 1,
            requiredInputs: [],
            gate: "human",
            done: true,
          },
          workflowType,
          step,
          state,
          { tier: "fast", rationale: "Terminal redirect note — no further reasoning required." }
        );
      }
      const sliceIds = slices.map((s) => s.id);
      const dependsOnMap: Record<string, string[]> = {};
      for (const s of slices) {
        dependsOnMap[s.id] = s.dependsOn ?? [];
      }
      const sorted = toposortSlices(sliceIds, dependsOnMap);
      if (sorted === null) {
        return {
          error:
            "Dependency DAG cycle detected in slices[].dependsOn. A cycle means slices transitively depend on each other, which prevents a safe merge order. Fix the dependsOn declarations (remove circular links) and call workflow_step again.",
        };
      }
    }
  }

  // implementation_tournament step 1: parallel best-of-n-runner fan-out
  if (workflowType === "implementation_tournament" && step === 1) {
    const specSummary = state.specSummary as string | undefined;
    const verifyCommands = state.verifyCommands as
      Array<{ cmd?: string; exit?: number }> | undefined;
    const tournamentNRaw =
      typeof state.tournamentN === "number" ? state.tournamentN : loadBestOfNFeatures().defaultN;
    const tournamentN = Math.min(3, Math.max(2, Math.floor(tournamentNRaw)));
    const gateList = Array.isArray(verifyCommands)
      ? verifyCommands
          .filter((v) => typeof v?.cmd === "string" && v.cmd.trim() !== "")
          .map((v) => v.cmd!.trim())
          .join("; ")
      : "";
    if (typeof specSummary === "string" && specSummary.trim() !== "" && gateList !== "") {
      const bonFeatures = loadBestOfNFeatures();
      const rawMaxCostTier = isModelTier(bonFeatures.maxCostTier)
        ? bonFeatures.maxCostTier
        : "standard";
      const maxCostTier = applyTierAlias(rawMaxCostTier, loadFeatures().tierAliases);
      const paths = TOURNAMENT_PATH_DEFS.slice(0, tournamentN);
      const { harness } = modelHarness();
      const tasks: WorkflowTask[] = paths.map((p) => {
        const builder = resolveTournamentBuilderModel(p.model, p.builderTier, maxCostTier, harness);
        const capNote = builder.capped
          ? ` (capped to ${builder.tier} tier per bestOfN.maxCostTier=${maxCostTier})`
          : "";
        return {
          id: p.id,
          agentId: p.id,
          instruction:
            `Implement: ${specSummary.trim()}\n` +
            `Worktree: .worktrees/bon-${p.id} (create from HEAD; implement ONLY in worktree).\n` +
            `Constraint: ${p.constraint}.\n` +
            `Required builder model tier: ${builder.tier} — use ${builder.model}${capNote}. Do not exceed maxCostTier.\n` +
            `Run before submit: ${gateList}.\n` +
            (disposeVerifyEnabled()
              ? `Call workflow_verify with a catalog commandId (do not self-report exit codes). Pass attestationId in parent state verifyAttestationIds and objectiveGateResults[].attestationId for id "${p.id}".\n`
              : "") +
            `Output: summary, files touched, verify exit codes. Append to parent state objectiveGateResults[] (and candidates[] when available) for id "${p.id}". Do NOT merge to main.`,
        };
      });
      return withTierHint(
        {
          ...baseResult,
          instruction: `Parallel tournament fan-out (N=${tournamentN}): spawn Task subagents (subagent_type: best-of-n-runner) for each task below in isolated worktrees. Same spec, different constraint per path. When all paths complete, call workflow_step('implementation_tournament', step=2) with candidates[] and objectiveGateResults[]${disposeVerifyEnabled() ? " and verifyAttestationIds[] from workflow_verify" : ""}.`,
          parallel: true,
          tasks,
          workflowPhase: "tournament_fanout",
        },
        workflowType,
        step,
        state
      );
    }
  }

  // implementation_tournament step 2: single-survivor fast path after objective gates
  if (workflowType === "implementation_tournament" && step === 2) {
    const attested = applyTournamentDisposeVerify(state);
    if ("error" in attested) {
      return { error: attested.error };
    }
    if (attested.skipped === false) {
      const { survivors, acceptance } = attested;
      if (survivors.length === 0) {
        return withTierHint(
          {
            ...baseResult,
            instruction:
              "Zero survivors after attested objective gates. Set go_no_go: no_go. phasesPassed is true; accepted is false — a red suite is a completed verify, not a green run.",
            nextStep: 2,
            done: false,
            workflowPhase: "tournament_gate",
            acceptance,
          },
          workflowType,
          step,
          state,
          { tier: "fast", rationale: "Attested verify produced no survivors." }
        );
      }
      if (survivors.length === 1) {
        const winnerId = survivors[0]!;
        return withTierHint(
          {
            ...baseResult,
            instruction: `Single survivor "${winnerId}" after attested objective gates — skip LLM judge. Call workflow_step('implementation_tournament', step=4) with selectedCandidate: "${winnerId}", judgeComplete: true, and taskResults summarizing the merge-ready worktree.`,
            nextStep: 4,
            done: false,
            workflowPhase: "tournament_gate",
            acceptance,
          },
          workflowType,
          step,
          state,
          { tier: "fast", rationale: "Mechanical winner when only one path passes attested gates." }
        );
      }
      return withTierHint(
        {
          ...baseResult,
          instruction: `${baseResult.instruction}\n\nAttested verify kept ${survivors.length} survivors. Proceed to judge with those candidates only.`,
          nextStep: 3,
          workflowPhase: "tournament_gate",
          acceptance,
        },
        workflowType,
        step,
        state
      );
    }
    const gateResults = state.objectiveGateResults as
      Array<{ candidate_id?: string; passed?: boolean }> | undefined;
    if (Array.isArray(gateResults)) {
      const survivors = gateResults.filter(
        (g) => typeof g.candidate_id === "string" && g.passed === true
      );
      if (survivors.length === 0) {
        return {
          error:
            "Zero survivors after objective gates. Set go_no_go: no_go in audit JSON; escalate human (narrow spec, fix tests, or increase N).",
        };
      }
      if (survivors.length === 1) {
        const winnerId = survivors[0].candidate_id!;
        return withTierHint(
          {
            ...baseResult,
            instruction: `Single survivor "${winnerId}" after objective gates — skip LLM judge. Call workflow_step('implementation_tournament', step=4) with selectedCandidate: "${winnerId}", judgeComplete: true, and taskResults summarizing the merge-ready worktree.`,
            nextStep: 4,
            done: false,
            workflowPhase: "tournament_gate",
          },
          workflowType,
          step,
          state,
          { tier: "fast", rationale: "Mechanical winner when only one path passes gates." }
        );
      }
    }
  }

  // implementation_tournament step 3: remind judge of auto-select threshold
  if (workflowType === "implementation_tournament" && step === 3) {
    const minDelta = loadBestOfNFeatures().autoSelectMinDelta;
    return withTierHint(
      {
        ...baseResult,
        instruction: `${baseResult.instruction}\n\nAuto-select threshold (bestOfN.autoSelectMinDelta): ${minDelta}. Use resolveBestOfNSelection / scripts/best-of-n-select.mjs (validator reads the same threshold from features.json / PNCORE_FEATURES).`,
        workflowPhase: "tournament_judge",
      },
      workflowType,
      step,
      state
    );
  }

  // implementation_tournament step 5: explicit full_dev handoff payload
  if (workflowType === "implementation_tournament" && step === 5) {
    const selected = state.selectedCandidate as string | undefined;
    const summary =
      state.taskResults &&
      typeof state.taskResults === "object" &&
      (state.taskResults as Record<string, unknown>).implementation_tournament;
    if (typeof selected === "string" && selected.trim() !== "" && summary != null) {
      return withTierHint(
        {
          ...baseResult,
          instruction: `${baseResult.instruction}\n\nHandoff state template: workflow_step('full_dev', 5, { run_id: <same run_id>, tournamentHandoff: true, specSummary: <from state>, plan: <from state when parent full_dev>, skepticPassed: <from state when available>, specialistList: ['implementation_tournament'], taskResults: { implementation_tournament: ${JSON.stringify(String(summary))} }, mergeComplete: true, selectedCandidate: '${selected}', auditPath: <from state> })`,
          workflowPhase: "tournament_handoff",
          done: true,
        },
        workflowType,
        step,
        state
      );
    }
  }

  // feature_program step 3: return parallel tasks (one per slice)
  if (workflowType === "feature_program" && step === 3) {
    const slices = state.slices as
      | Array<{
          id: string;
          planArtifactPath?: string;
          planSummary?: string;
          worktreePath?: string;
          branch?: string;
          dependsOn?: string[];
        }>
      | undefined;
    if (Array.isArray(slices) && slices.length >= 2) {
      const tasks: WorkflowTask[] = slices.map((sl) => ({
        id: sl.id,
        agentId: sl.id,
        instruction:
          `Slice: ${sl.id}. ${sl.worktreePath ? `Work in git worktree: ${sl.worktreePath} (branch: ${sl.branch ?? sl.id}).` : `Create or use the worktree for slice '${sl.id}' per .cursor/worktrees.json.`} ` +
          `Call workflow_step('full_dev', 3, { plan: <slice plan text>, planArtifactPath: '${sl.planArtifactPath ?? ""}', planSummary: '${sl.planSummary ?? ""}', skepticPassed: <gate record from workflow_confirm>, discoverySpec: <parent program discoverySpec from state> }) and follow each returned instruction through to full_dev completion. ` +
          `When full_dev workflow_step returns done: true, record a completion summary. ` +
          `Set taskResults['${sl.id}'] in the parent program state to that summary. ` +
          `When every slice in slices[] has a taskResults entry, call workflow_step('feature_program', step=4, fullProgramState) to advance.`,
      }));
      return withTierHint(
        {
          ...baseResult,
          instruction: `Parallel slice execution: run all ${slices.length} slices in parallel, each in its own git worktree (see .cursor/worktrees.json). Each slice runs a full_dev workflow starting at step 3 (specialist routing). Load get_skill('pn-program-orchestration') for slice-level guidance. When all slices report done, call workflow_step('feature_program', step=4) with slices[] updated (runId, worktreePath, branch, status per slice) and taskResults with one summary entry per slice id.`,
          parallel: true,
          tasks,
        },
        workflowType,
        step,
        state
      );
    }
  }

  // feature_program step 4: verifier gate and sequential merge queue
  if (workflowType === "feature_program" && step === 4 && state.mergeComplete !== true) {
    const slices = state.slices as
      | Array<{
          id: string;
          verifierReport?: { passed: boolean; evidence?: string };
          dependsOn?: string[];
        }>
      | undefined;
    if (Array.isArray(slices) && slices.length >= 2) {
      const sliceIds = slices.map((s) => s.id);
      const dependsOnMap: Record<string, string[]> = {};
      for (const s of slices) {
        dependsOnMap[s.id] = s.dependsOn ?? [];
      }
      const mergeOrder = toposortSlices(sliceIds, dependsOnMap) ?? sliceIds;

      const failedOrUnverified = slices.filter(
        (s) => !s.verifierReport || s.verifierReport.passed !== true
      );
      if (failedOrUnverified.length > 0) {
        return withTierHint(
          {
            ...baseResult,
            instruction: `VERIFIER GATE (required before merge). Planned merge order: ${mergeOrder.join(" → ")}. For each slice, run pn-testing-specialist and contract-conformance checks in the slice worktree. Set slices[i].verifierReport = { passed: true/false, evidence: "..." }. Slices not yet verified or with passed: false: ${failedOrUnverified.map((s) => s.id).join(", ")}. Fix any failures. When all slices have verifierReport.passed === true, call workflow_step('feature_program', step=4) again with updated slices[] and mergeQueueOrder: ${JSON.stringify(mergeOrder)}.`,
            nextStep: 4,
            workflowPhase: "merge",
            done: false,
          },
          workflowType,
          step,
          state
        );
      }

      // All verified — proceed to merge
      return withTierHint(
        {
          ...baseResult,
          instruction: `All slices verified. MERGE PHASE — sequential. Merge each slice branch into the program branch in this order: ${mergeOrder.join(" → ")}. After each merge: (1) run build and tests, (2) use get_skill('pn-merge-conflict-fix') if conflicts arise, (3) commit to program branch. When all slices are merged, call workflow_step('feature_program', step=5) with state: { mergeComplete: true, mergedSlices: ${JSON.stringify(mergeOrder)} }.`,
          nextStep: 5,
          workflowPhase: "merge",
          done: false,
        },
        workflowType,
        step,
        state,
        { tier: "standard", rationale: "Sequential git merges with build + test gates." }
      );
    }
  }

  // godot_feature step 3: when skeptic-on-output failed, loop back to build or gate on approval
  if (workflowType === "godot_feature" && step === 3 && state.skepticOutputPassed === false) {
    const iterCount = loopCount(state, "iterationCount", engineFacts);
    if (iterCount >= 2 && engineFacts.capApproved !== true) {
      return {
        capReached: true,
        error: `Engine_feature (godot) iteration cap reached (iterationCount: ${iterCount}). The skeptic-on-output has failed ${iterCount} time(s) without resolution. Call approval_checkpoint with workflow_type: "engine_feature", workflow_step: 3, and run_id to get a pncoreHumanGateTicket, then call workflow_step again with state including engine: "godot" and the ticket. The engine consumes one ticket per extra cycle. This aligns with the 3 failed attempts rule in pn-skeptic-challenge (iterationCount 2 = 3 build attempts: initial + first retry + second retry after approval).`,
      };
    }
    const nextCount = iterCount + 1;
    return withTierHint(
      {
        instruction:
          `Skeptic on output failed (iteration ${nextCount} of 2 before approval required). Address the issues listed in skepticOutputVerdict. Return to build: call workflow_step("engine_feature", 2, { ...state, engine: "godot" }) with the existing plan/skepticPassed/skepticVerdict fields, clear buildComplete, skepticOutputPassed and skepticOutputVerdict from state, and keep run_id.${LOOP_COUNT_NOTE("iterationCount", nextCount)} After rebuilding, run get_skill("pn-render-verify") with the Godot appendix, then run get_skill("pn-skeptic-challenge") post-build, then call workflow_step("engine_feature", 3, { ...state, engine: "godot" }) with the new skepticOutputPassed and skepticOutputVerdict.` +
          HANDOFF_AFTER_STEP,
        nextStep: 2,
        requiredInputs: def.requiredFromState,
        gate: "human",
        done: false,
      },
      workflowType,
      2,
      state,
      { tier: "standard", rationale: "Rebuild against render-verify and skeptic findings." }
    );
  }

  let result = baseResult;
  if (skepticGateWarning) {
    result = {
      ...baseResult,
      instruction: `${skepticGateWarning}\n\n${baseResult.instruction}`,
    };
  }

  if (
    workflowType === "full_dev" &&
    step === 5 &&
    state.tournamentHandoff === true &&
    (state.skepticPassed === undefined ||
      state.skepticPassed === null ||
      state.skepticPassed === false)
  ) {
    result = {
      ...result,
      instruction:
        "[tournamentStandalone] No parent skepticPassed — treat specSummary and auditPath as the review baseline; run get_skill('pn-skeptic-challenge') post-build before sign-off.\n\n" +
        result.instruction,
    };
  }

  if (workflowType === "full_dev" && step === 6) {
    result = { ...result, acceptance: fullDevAcceptance(state, engineFacts.gateProblems) };
  }

  return withTierHint(result, workflowType, step, state);
}
