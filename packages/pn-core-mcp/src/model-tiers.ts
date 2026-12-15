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

export const MODEL_TIERS = [
  "fast",
  "standard",
  "premium",
  "premium_thinking",
  "long_horizon",
] as const;

export type ModelTier = (typeof MODEL_TIERS)[number];

export function isModelTier(v: unknown): v is ModelTier {
  return typeof v === "string" && (MODEL_TIERS as readonly string[]).includes(v);
}

export type TierMeta = {
  exemplar: string;
  alternates: string[];
  description: string;
};

// Centralized exemplars. Bump these (and only these) when Cursor's picker rotates.
export const TIER_META: Record<ModelTier, TierMeta> = {
  fast: {
    exemplar: "composer-2.5-fast",
    alternates: ["gemini-3-flash"],
    description:
      "Efficiency tier: mechanical formatting, summaries, asset hand-off, brief terminal output, explore subagents.",
  },
  standard: {
    exemplar: "claude-4.6-sonnet-medium-thinking",
    alternates: ["gpt-5.5-medium"],
    description:
      "Daily-driver tier: scoped reasoning, implementation, structured Q&A, checker subagents. Balanced cost.",
  },
  premium: {
    exemplar: "claude-opus-4-8-thinking-high",
    alternates: [],
    description:
      "Premium tier: plan writing, skeptic challenge, design philosophy, multi-criteria audit, security-review subagent.",
  },
  premium_thinking: {
    exemplar: "claude-opus-4-8-thinking-high + MAX",
    alternates: [],
    description:
      "Premium + MAX Mode (extended thinking): security audit, financial models, strategic frame, contract design, best-of-N judge.",
  },
  long_horizon: {
    exemplar: "claude-fable-5-2",
    alternates: ["claude-opus-4-8-thinking-high"],
    description:
      "Long-horizon tier: multi-hour loop orchestration, sustained planning, escalation after cheap-tier verify failures (Anthropic Fable 5.2). Opus remains the daily-driver premium.",
  },
};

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
export const HARNESS_MODEL_CATALOG: Record<HarnessId, Record<ModelTier, HarnessTierModel>> = {
  cursor: {
    fast: { model: TIER_META.fast.exemplar, effort: null, alternates: TIER_META.fast.alternates },
    standard: {
      model: TIER_META.standard.exemplar,
      effort: null,
      alternates: TIER_META.standard.alternates,
    },
    premium: {
      model: TIER_META.premium.exemplar,
      effort: null,
      alternates: TIER_META.premium.alternates,
    },
    premium_thinking: {
      model: TIER_META.premium_thinking.exemplar,
      effort: null,
      alternates: TIER_META.premium_thinking.alternates,
    },
    long_horizon: {
      model: TIER_META.long_horizon.exemplar,
      effort: null,
      alternates: TIER_META.long_horizon.alternates,
    },
  },
  claude_code: {
    fast: { model: "sonnet", effort: "low", alternates: ["haiku"] },
    standard: { model: "sonnet", effort: "medium", alternates: [] },
    premium: { model: "opus", effort: "high", alternates: [] },
    premium_thinking: { model: "opus", effort: "high", alternates: [] },
    long_horizon: { model: "claude-fable-5-2", effort: "high", alternates: ["opus"] },
  },
  codex: {
    fast: { model: "gpt-6.3-astra", effort: "low", alternates: [] },
    standard: { model: "gpt-6.3-astra", effort: "medium", alternates: [] },
    premium: { model: "gpt-6.3-astra", effort: "high", alternates: [] },
    premium_thinking: { model: "gpt-6.3-astra", effort: "xhigh", alternates: [] },
    long_horizon: { model: "gpt-6.3-astra", effort: "xhigh", alternates: [] },
  },
  pi: {
    fast: { model: "sonnet", effort: "low", alternates: [] },
    standard: { model: "sonnet", effort: "medium", alternates: [] },
    premium: { model: "opus", effort: "high", alternates: [] },
    premium_thinking: { model: "opus", effort: "xhigh", alternates: [] },
    long_horizon: { model: "claude-fable-5-2", effort: "high", alternates: ["opus"] },
  },
};

const HARNESS_LABEL: Record<HarnessId, string> = {
  cursor: "Cursor",
  claude_code: "Claude Code",
  codex: "Codex",
  pi: "Pi",
};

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
export type SubagentRole =
  | "explorer"
  | "builder"
  | "core_builder"
  | "mechanical"
  | "judge"
  | "checker"
  | "skeptic"
  | "first_reviewer"
  | "delta_reviewer"
  | "orchestrator";

export const SUBAGENT_ROLE_TIERS: Record<SubagentRole, ModelTier> = {
  explorer: "fast",
  builder: "standard",
  core_builder: "premium",
  mechanical: "fast",
  judge: "premium_thinking",
  checker: "standard",
  skeptic: "premium",
  first_reviewer: "premium",
  delta_reviewer: "fast",
  orchestrator: "long_horizon",
};

export const SUBAGENT_ROLES = Object.keys(SUBAGENT_ROLE_TIERS) as SubagentRole[];

export function isSubagentRole(v: unknown): v is SubagentRole {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(SUBAGENT_ROLE_TIERS, v);
}

/** Tier suggestion for Task subagent_type routing (explorer/builder/judge/checker). */
export function resolveRoleTier(
  role: SubagentRole,
  tierAliases?: Partial<Record<ModelTier, ModelTier>>,
  harness: HarnessId = "cursor"
): SuggestedModelTier {
  const tier = applyTierAlias(SUBAGENT_ROLE_TIERS[role], tierAliases);
  const roleRationale: Record<SubagentRole, string> = {
    explorer: "Explore/orient subagents: repo search, layout, quick scans.",
    builder:
      "Builder subagents on a proven foundation: scoped implementation in worktrees (best-of-n-runner, generalPurpose).",
    core_builder:
      "Core build: the foundation other slices stand on, or a slice with no proven pattern yet.",
    mechanical:
      "Mechanical work: imports, tooltips, docs, small repairs. Escalate after two failed verifies.",
    judge: "Judge pass: separate premium tier after objective gates (maker ≠ checker).",
    checker: "Checker/reviewer subagents: readonly review, bugbot, same-session verify.",
    skeptic: "Skeptic gate: plan or output challenge, controls that must fail.",
    first_reviewer:
      "First independent review of a risky slice (auth, data, payments, performance ceiling, new tool route).",
    delta_reviewer: "Delta re-review: only the fix diff after a first review already passed.",
    orchestrator:
      "Long-horizon loop lead: sustained orchestration, escalation queue, multi-hour scheduled runs (Fable 5.2).",
  };
  return buildSuggestedTier(tier, roleRationale[role] ?? TIER_META[tier].description, harness);
}

/**
 * Build the structured suggestedModelTier field for one harness (default Cursor).
 * Falls back to TIER_META.description when no rationale given.
 */
export function buildSuggestedTier(
  tier: ModelTier,
  rationale: string | undefined,
  harness: HarnessId = "cursor",
  harnessSource?: ModelHarnessSource
): SuggestedModelTier {
  const meta = TIER_META[tier];
  const row = HARNESS_MODEL_CATALOG[harness][tier];
  return {
    tier,
    exemplar: row.model,
    rationale: rationale && rationale.trim() !== "" ? rationale.trim() : meta.description,
    harness,
    model: row.model,
    effort: row.effort,
    ...(harnessSource ? { harnessSource } : {}),
  };
}

/** Re-target a suggestion at another harness, keeping tier and rationale. */
export function forHarness(
  suggested: SuggestedModelTier,
  harness: HarnessId,
  harnessSource?: ModelHarnessSource
): SuggestedModelTier {
  return buildSuggestedTier(suggested.tier, suggested.rationale, harness, harnessSource);
}

/** "opus, effort high" on Claude Code; the bare id on Cursor, where the id carries the effort. */
export function describeTierModel(
  s: Pick<SuggestedModelTier, "model" | "effort" | "harness">
): string {
  const effort = s.effort ? `, effort ${s.effort}` : "";
  const where = s.harness === "cursor" ? "" : ` on ${HARNESS_LABEL[s.harness]}`;
  return `${s.model}${effort}${where}`;
}

/** One-line inline hint suitable for prepending to an instruction. Kept terse. */
export const FRONTIER_ROUTER_SENTENCE =
  "Load matching skills as routers; do not preload unrelated recipes; run local disposable tests without asking; stop only for irreversible or option-lock gates.";

const FRONTIER_HINT_TIERS: ReadonlySet<ModelTier> = new Set([
  "premium",
  "premium_thinking",
  "long_horizon",
]);

export function renderTierHint(suggested: SuggestedModelTier): string {
  const base = `**Suggested model tier:** ${suggested.tier} (e.g. ${describeTierModel(suggested)}) — ${suggested.rationale}`;
  if (FRONTIER_HINT_TIERS.has(suggested.tier)) {
    return `${base} ${FRONTIER_ROUTER_SENTENCE}`;
  }
  return base;
}

/**
 * Apply a global tier alias (e.g. downgrade `premium_thinking` -> `premium` for
 * users without MAX Mode access). Returns the input tier when no alias matches.
 */
export function applyTierAlias(
  tier: ModelTier,
  aliases?: Partial<Record<ModelTier, ModelTier>>
): ModelTier {
  if (!aliases) return tier;
  const aliased = aliases[tier];
  return aliased && isModelTier(aliased) ? aliased : tier;
}

const TIER_RANK: Record<ModelTier, number> = {
  fast: 0,
  standard: 1,
  premium: 2,
  premium_thinking: 3,
  long_horizon: 4,
};

/** Clamp `tier` to at most `maxTier` (for bestOfN.maxCostTier builder cap). */
export function capModelTier(tier: ModelTier, maxTier: ModelTier): ModelTier {
  return TIER_RANK[tier] <= TIER_RANK[maxTier] ? tier : maxTier;
}

/**
 * Resolve the builder model for a tournament path, enforcing maxCostTier. The path's preferred
 * model is a Cursor picker id, so it applies only on Cursor; every other harness gets its own
 * row for the (capped) tier. When capped on Cursor, returns the max tier's Cursor row.
 */
export function resolveTournamentBuilderModel(
  preferredModel: string,
  builderTier: ModelTier,
  maxCostTier: ModelTier,
  harness: HarnessId = "cursor"
): { tier: ModelTier; model: string; capped: boolean } {
  const tier = capModelTier(builderTier, maxCostTier);
  const capped = tier !== builderTier;
  const row = HARNESS_MODEL_CATALOG[harness][tier];
  const model = harness === "cursor" && !capped ? preferredModel : row.model;
  return { tier, model, capped };
}
