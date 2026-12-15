/**
 * Per-step LLM model-tier suggestions.
 *
 * pnCore workflow steps have wildly different cognitive demand: a discovery
 * questionnaire is fine on an efficiency model, while pn-skeptic-challenge,
 * a security audit, or a strategic-frame step benefits from a premium model
 * (and sometimes MAX Mode / extended thinking).
 *
 * This module owns tier names, per-harness rows and the inline hint format.
 * Model ids themselves are declared in `model-registry.ts` (WR-24, ADR-0032);
 * `check-model-ids` fails on any id used here that the registry lacks or retired.
 *
 * Disambiguation: pnCore already uses the word "tier" for *delivery* tiers
 * (MVP/Full, see `pn-core://reference/delivery-tier-criteria.md`) and
 * *context* tiers (1–4, see pn-context-engineering). This file deals only
 * with *model* tiers — the LLM-power axis surfaced in Cursor's model picker.
 */
import type { HarnessId } from "./harness.js";
export declare const MODEL_TIERS: readonly ["fast", "standard", "premium", "premium_thinking", "long_horizon"];
export type ModelTier = (typeof MODEL_TIERS)[number];
export declare function isModelTier(v: unknown): v is ModelTier;
export type TierMeta = {
    exemplar: string;
    alternates: string[];
    description: string;
};
export declare const TIER_META: Record<ModelTier, TierMeta>;
/** One harness's concrete model for a tier: the id the harness accepts and its effort setting. */
export type HarnessTierModel = {
    /** Model id or alias the harness accepts (Claude Code `--model` / Task `model`, Codex `model`, Pi `--model`). */
    model: string;
    /** Effort / reasoning level in the harness's own vocabulary; null when the id carries it (Cursor). */
    effort: string | null;
    alternates: string[];
};
/**
 * Per-harness model catalog (ADR-0030). One row per tier per harness; bump here when a
 * harness rotates models. Cursor rows are TIER_META. Claude Code has no MAX mode, so
 * premium and premium_thinking resolve to the same opus/high. Codex and Pi rows are
 * exemplars: the effort words are the ones each harness documents (Codex
 * `model_reasoning_effort`, Pi thinking levels).
 */
export declare const HARNESS_MODEL_CATALOG: Record<HarnessId, Record<ModelTier, HarnessTierModel>>;
/** Where the harness for a hint came from: detection, an explicit argument, or the Cursor default. */
export type ModelHarnessSource = "explicit" | "env" | "workspace" | "argument" | "default";
export type SuggestedModelTier = {
    tier: ModelTier;
    /** Model id for the harness below (same as `model`; kept for older readers). */
    exemplar: string;
    rationale: string;
    harness: HarnessId;
    model: string;
    effort: string | null;
    harnessSource?: ModelHarnessSource;
};
/**
 * Subagent role → model tier (routing). Cost-aware (ADR-0030): the heaviest tier only for
 * core builds, skeptic gates and the first review of a risky slice; standard for builders on
 * proven foundations and checkers; fast for imports, tooltips, docs, small repairs and delta
 * re-reviews.
 */
export type SubagentRole = "explorer" | "builder" | "core_builder" | "mechanical" | "judge" | "checker" | "skeptic" | "first_reviewer" | "delta_reviewer" | "orchestrator";
export declare const SUBAGENT_ROLE_TIERS: Record<SubagentRole, ModelTier>;
export declare const SUBAGENT_ROLES: SubagentRole[];
export declare function isSubagentRole(v: unknown): v is SubagentRole;
/** Tier suggestion for Task subagent_type routing (explorer/builder/judge/checker). */
export declare function resolveRoleTier(role: SubagentRole, tierAliases?: Partial<Record<ModelTier, ModelTier>>, harness?: HarnessId): SuggestedModelTier;
/**
 * Build the structured suggestedModelTier field for one harness (default Cursor).
 * Falls back to TIER_META.description when no rationale given.
 */
export declare function buildSuggestedTier(tier: ModelTier, rationale: string | undefined, harness?: HarnessId, harnessSource?: ModelHarnessSource): SuggestedModelTier;
/** Re-target a suggestion at another harness, keeping tier and rationale. */
export declare function forHarness(suggested: SuggestedModelTier, harness: HarnessId, harnessSource?: ModelHarnessSource): SuggestedModelTier;
/** "opus, effort high" on Claude Code; the bare id on Cursor, where the id carries the effort. */
export declare function describeTierModel(s: Pick<SuggestedModelTier, "model" | "effort" | "harness">): string;
/** One-line inline hint suitable for prepending to an instruction. Kept terse. */
export declare const FRONTIER_ROUTER_SENTENCE = "Load matching skills as routers; do not preload unrelated recipes; run local disposable tests without asking; stop only for irreversible or option-lock gates.";
export declare function renderTierHint(suggested: SuggestedModelTier): string;
/**
 * Apply a global tier alias (e.g. downgrade `premium_thinking` -> `premium` for
 * users without MAX Mode access). Returns the input tier when no alias matches.
 */
export declare function applyTierAlias(tier: ModelTier, aliases?: Partial<Record<ModelTier, ModelTier>>): ModelTier;
/** Clamp `tier` to at most `maxTier` (for bestOfN.maxCostTier builder cap). */
export declare function capModelTier(tier: ModelTier, maxTier: ModelTier): ModelTier;
/**
 * Resolve the builder model for a tournament path, enforcing maxCostTier. The path's preferred
 * model is a Cursor picker id, so it applies only on Cursor; every other harness gets its own
 * row for the (capped) tier. When capped on Cursor, returns the max tier's Cursor row.
 */
export declare function resolveTournamentBuilderModel(preferredModel: string, builderTier: ModelTier, maxCostTier: ModelTier, harness?: HarnessId): {
    tier: ModelTier;
    model: string;
    capped: boolean;
};
