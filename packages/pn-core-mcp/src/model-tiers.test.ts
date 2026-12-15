import { describe, it, expect, vi, afterEach } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("model-tiers helpers (pure)", () => {
  it("isModelTier accepts the five canonical values", async () => {
    const { isModelTier } = await import("./model-tiers.js");
    expect(isModelTier("fast")).toBe(true);
    expect(isModelTier("standard")).toBe(true);
    expect(isModelTier("premium")).toBe(true);
    expect(isModelTier("premium_thinking")).toBe(true);
    expect(isModelTier("long_horizon")).toBe(true);
  });

  it("isModelTier rejects junk values", async () => {
    const { isModelTier } = await import("./model-tiers.js");
    expect(isModelTier("medium")).toBe(false);
    expect(isModelTier("")).toBe(false);
    expect(isModelTier(undefined)).toBe(false);
    expect(isModelTier(42)).toBe(false);
  });

  it("buildSuggestedTier uses the centralized exemplar and falls back to TIER_META.description", async () => {
    const { buildSuggestedTier, TIER_META } = await import("./model-tiers.js");
    const s = buildSuggestedTier("premium", undefined);
    expect(s.tier).toBe("premium");
    expect(s.exemplar).toBe(TIER_META.premium.exemplar);
    expect(s.rationale).toBe(TIER_META.premium.description);
  });

  it("buildSuggestedTier prefers the supplied rationale when present", async () => {
    const { buildSuggestedTier } = await import("./model-tiers.js");
    const s = buildSuggestedTier("premium", "custom rationale");
    expect(s.rationale).toBe("custom rationale");
  });

  it("renderTierHint produces a one-line markdown hint for standard/fast", async () => {
    const { renderTierHint, buildSuggestedTier } = await import("./model-tiers.js");
    const hint = renderTierHint(buildSuggestedTier("fast", "quick scan"));
    expect(hint).toMatch(/^\*\*Suggested model tier:\*\* fast \(e\.g\. .+\) — quick scan$/);
    expect(hint.includes("\n")).toBe(false);
    expect(hint).not.toContain("Load matching skills as routers");
  });

  it("renderTierHint appends the frontier router sentence on premium+", async () => {
    const { renderTierHint, buildSuggestedTier, FRONTIER_ROUTER_SENTENCE } =
      await import("./model-tiers.js");
    for (const tier of ["premium", "premium_thinking", "long_horizon"] as const) {
      const hint = renderTierHint(buildSuggestedTier(tier, "deep critique"));
      expect(hint.startsWith(`**Suggested model tier:** ${tier}`)).toBe(true);
      expect(hint).toContain("deep critique");
      expect(hint).toContain(FRONTIER_ROUTER_SENTENCE);
      expect(hint.includes("\n")).toBe(false);
    }
  });

  it("applyTierAlias is identity when no alias matches", async () => {
    const { applyTierAlias } = await import("./model-tiers.js");
    expect(applyTierAlias("premium_thinking")).toBe("premium_thinking");
    expect(applyTierAlias("premium_thinking", { fast: "standard" })).toBe("premium_thinking");
  });

  it("applyTierAlias remaps when an alias matches", async () => {
    const { applyTierAlias } = await import("./model-tiers.js");
    expect(applyTierAlias("premium_thinking", { premium_thinking: "premium" })).toBe("premium");
    expect(applyTierAlias("premium", { premium: "standard" })).toBe("standard");
  });

  it("capModelTier clamps to max tier", async () => {
    const { capModelTier } = await import("./model-tiers.js");
    expect(capModelTier("standard", "fast")).toBe("fast");
    expect(capModelTier("fast", "standard")).toBe("fast");
    expect(capModelTier("premium_thinking", "premium")).toBe("premium");
  });

  it("resolveTournamentBuilderModel uses path model when within cap", async () => {
    const { resolveTournamentBuilderModel } = await import("./model-tiers.js");
    const r = resolveTournamentBuilderModel("gpt-5.3-codex", "standard", "standard");
    expect(r.tier).toBe("standard");
    expect(r.model).toBe("gpt-5.3-codex");
    expect(r.capped).toBe(false);
  });

  it("resolveTournamentBuilderModel caps to maxCostTier exemplar", async () => {
    const { resolveTournamentBuilderModel, TIER_META } = await import("./model-tiers.js");
    const r = resolveTournamentBuilderModel("gpt-5.3-codex", "standard", "fast");
    expect(r.tier).toBe("fast");
    expect(r.model).toBe(TIER_META.fast.exemplar);
    expect(r.capped).toBe(true);
  });

  it("isSubagentRole accepts canonical roles and rejects junk", async () => {
    const { isSubagentRole } = await import("./model-tiers.js");
    expect(isSubagentRole("builder")).toBe(true);
    expect(isSubagentRole("checker")).toBe(true);
    expect(isSubagentRole("nope")).toBe(false);
    expect(isSubagentRole(undefined)).toBe(false);
  });
});

describe("PNCORE_FEATURES modelTierOverrides", () => {
  it("overrides the suggested tier for a specific (workflowType, step)", async () => {
    vi.stubEnv(
      "PNCORE_FEATURES",
      JSON.stringify({ modelTierOverrides: { "design.0": "premium_thinking" } })
    );
    const { resolveStepTier } = await import("./workflows.js");
    const r = resolveStepTier("design", 0);
    expect(r).not.toBeNull();
    expect(r!.tier).toBe("premium_thinking");
  });

  it("override affects the inline hint emitted by workflow_step", async () => {
    vi.stubEnv(
      "PNCORE_FEATURES",
      JSON.stringify({ modelTierOverrides: { "design.0": "premium" } })
    );
    const { getWorkflowStep } = await import("./workflows.js");
    const result = getWorkflowStep("design", 0, {});
    expect(result).not.toHaveProperty("error");
    const r = result as { instruction: string; suggestedModelTier: { tier: string } };
    expect(r.suggestedModelTier.tier).toBe("premium");
    expect(r.instruction.startsWith("**Suggested model tier:**")).toBe(true);
  });

  it("rejects invalid tier values in overrides (sanitized away)", async () => {
    vi.stubEnv(
      "PNCORE_FEATURES",
      JSON.stringify({ modelTierOverrides: { "design.1": "ultra-mega" } })
    );
    const { resolveStepTier } = await import("./workflows.js");
    // design step 1 default is "premium"; bad override is dropped, default wins
    const r = resolveStepTier("design", 1);
    expect(r!.tier).toBe("premium");
  });
});

describe("PNCORE_FEATURES tierAliases", () => {
  it("globally remaps premium_thinking -> premium for users without MAX access", async () => {
    vi.stubEnv("PNCORE_FEATURES", JSON.stringify({ tierAliases: { premium_thinking: "premium" } }));
    const { resolveStepTier } = await import("./workflows.js");
    // backend_audit.2 (security) is premium_thinking by default
    const r = resolveStepTier("backend_audit", 2);
    expect(r!.tier).toBe("premium");
  });

  it("alias applies after per-step override", async () => {
    vi.stubEnv(
      "PNCORE_FEATURES",
      JSON.stringify({
        modelTierOverrides: { "design.0": "premium_thinking" },
        tierAliases: { premium_thinking: "premium" },
      })
    );
    const { resolveStepTier } = await import("./workflows.js");
    const r = resolveStepTier("design", 0);
    expect(r!.tier).toBe("premium");
  });

  it("rejects invalid alias values (sanitized away)", async () => {
    vi.stubEnv(
      "PNCORE_FEATURES",
      JSON.stringify({ tierAliases: { premium_thinking: "nonsense" } })
    );
    const { resolveStepTier } = await import("./workflows.js");
    const r = resolveStepTier("backend_audit", 2);
    expect(r!.tier).toBe("premium_thinking");
  });
});

describe("resolveRoleTier", () => {
  it("maps judge to premium_thinking", async () => {
    const { resolveRoleTier } = await import("./model-tiers.js");
    const r = resolveRoleTier("judge");
    expect(r.tier).toBe("premium_thinking");
    expect(r.rationale).toMatch(/judge/i);
  });

  it("maps explorer to fast", async () => {
    const { resolveRoleTier } = await import("./model-tiers.js");
    expect(resolveRoleTier("explorer").tier).toBe("fast");
  });

  it("maps builder and checker to standard", async () => {
    const { resolveRoleTier } = await import("./model-tiers.js");
    expect(resolveRoleTier("builder").tier).toBe("standard");
    expect(resolveRoleTier("checker").tier).toBe("standard");
  });

  it("maps orchestrator to long_horizon", async () => {
    const { resolveRoleTier } = await import("./model-tiers.js");
    const r = resolveRoleTier("orchestrator");
    expect(r.tier).toBe("long_horizon");
    expect(r.exemplar).toBe("claude-fable-5-2");
  });

  it("names Fable 5.2 as the long_horizon exemplar", async () => {
    const { TIER_META } = await import("./model-tiers.js");
    expect(TIER_META.long_horizon.exemplar).toBe("claude-fable-5-2");
    expect(TIER_META.long_horizon.description).toMatch(/Fable 5\.2/);
  });

  it("resolves tournament builders per harness: Cursor keeps the path id, others use their row", async () => {
    const { resolveTournamentBuilderModel, HARNESS_MODEL_CATALOG } =
      await import("./model-tiers.js");
    expect(resolveTournamentBuilderModel("gemini-3.1-pro", "standard", "standard").model).toBe(
      "gemini-3.1-pro"
    );
    for (const h of ["claude_code", "codex", "pi"] as const) {
      const r = resolveTournamentBuilderModel("gemini-3.1-pro", "standard", "standard", h);
      expect(r.model).toBe(HARNESS_MODEL_CATALOG[h].standard.model);
      const capped = resolveTournamentBuilderModel("gemini-3.1-pro", "premium", "fast", h);
      expect(capped).toMatchObject({ tier: "fast", capped: true });
      expect(capped.model).toBe(HARNESS_MODEL_CATALOG[h].fast.model);
    }
  });

  it("applies tierAliases when provided", async () => {
    const { resolveRoleTier } = await import("./model-tiers.js");
    const r = resolveRoleTier("judge", { premium_thinking: "premium" });
    expect(r.tier).toBe("premium");
  });
});

describe("harness model catalog (ADR-0030)", () => {
  it("names Claude Code models and effort levels, not Cursor picker slugs", async () => {
    const { buildSuggestedTier } = await import("./model-tiers.js");
    const s = buildSuggestedTier("premium", "plan", "claude_code", "env");
    expect(s).toEqual({
      tier: "premium",
      exemplar: "opus",
      rationale: "plan",
      harness: "claude_code",
      model: "opus",
      effort: "high",
      harnessSource: "env",
    });
    expect(buildSuggestedTier("standard", undefined, "claude_code").model).toBe("sonnet");
    expect(buildSuggestedTier("standard", undefined, "claude_code").effort).toBe("medium");
    expect(buildSuggestedTier("fast", undefined, "claude_code").effort).toBe("low");
  });

  it("Claude Code has no MAX mode: premium and premium_thinking resolve to the same opus/high", async () => {
    const { HARNESS_MODEL_CATALOG } = await import("./model-tiers.js");
    expect(HARNESS_MODEL_CATALOG.claude_code.premium_thinking).toEqual(
      HARNESS_MODEL_CATALOG.claude_code.premium
    );
  });

  it("Cursor rows are TIER_META and carry no separate effort", async () => {
    const { HARNESS_MODEL_CATALOG, TIER_META, MODEL_TIERS } = await import("./model-tiers.js");
    for (const tier of MODEL_TIERS) {
      expect(HARNESS_MODEL_CATALOG.cursor[tier].model).toBe(TIER_META[tier].exemplar);
      expect(HARNESS_MODEL_CATALOG.cursor[tier].effort).toBeNull();
    }
  });

  it("every harness has a non-empty model and effort vocabulary for every non-Cursor tier", async () => {
    const { HARNESS_MODEL_CATALOG, MODEL_TIERS } = await import("./model-tiers.js");
    for (const harness of ["claude_code", "codex", "pi"] as const) {
      for (const tier of MODEL_TIERS) {
        const row = HARNESS_MODEL_CATALOG[harness][tier];
        expect(row.model.length).toBeGreaterThan(0);
        expect(typeof row.effort).toBe("string");
        expect(row.model).not.toMatch(/composer|thinking-high|\+ MAX/);
      }
    }
  });

  it("defaults to Cursor and omits harnessSource when none is given", async () => {
    const { buildSuggestedTier, TIER_META } = await import("./model-tiers.js");
    const s = buildSuggestedTier("fast", "x");
    expect(s.harness).toBe("cursor");
    expect(s.model).toBe(TIER_META.fast.exemplar);
    expect(s.effort).toBeNull();
    expect("harnessSource" in s).toBe(false);
  });

  it("describeTierModel and renderTierHint name the harness and effort outside Cursor", async () => {
    const { describeTierModel, renderTierHint, buildSuggestedTier, forHarness } =
      await import("./model-tiers.js");
    const cc = buildSuggestedTier("premium", "plan", "claude_code");
    expect(describeTierModel(cc)).toBe("opus, effort high on Claude Code");
    expect(renderTierHint(cc)).toContain("(e.g. opus, effort high on Claude Code)");
    const cursor = buildSuggestedTier("premium", "plan");
    expect(describeTierModel(cursor)).toBe(cursor.model);
    const moved = forHarness(cursor, "codex", "argument");
    expect(moved.harness).toBe("codex");
    expect(moved.rationale).toBe("plan");
    expect(moved.harnessSource).toBe("argument");
    expect(describeTierModel({ model: "m", effort: null, harness: "pi" })).toBe("m on Pi");
  });
});

describe("cost-aware subagent roles (ADR-0030)", () => {
  it("routes the heaviest tier only to core builds, skeptic gates and first reviews", async () => {
    const { SUBAGENT_ROLE_TIERS } = await import("./model-tiers.js");
    expect(SUBAGENT_ROLE_TIERS.core_builder).toBe("premium");
    expect(SUBAGENT_ROLE_TIERS.skeptic).toBe("premium");
    expect(SUBAGENT_ROLE_TIERS.first_reviewer).toBe("premium");
    expect(SUBAGENT_ROLE_TIERS.builder).toBe("standard");
    expect(SUBAGENT_ROLE_TIERS.mechanical).toBe("fast");
    expect(SUBAGENT_ROLE_TIERS.delta_reviewer).toBe("fast");
  });

  it("resolveRoleTier gives every role a rationale and the harness's model", async () => {
    const { resolveRoleTier, SUBAGENT_ROLES, isSubagentRole } = await import("./model-tiers.js");
    for (const role of SUBAGENT_ROLES) {
      expect(isSubagentRole(role)).toBe(true);
      const s = resolveRoleTier(role, undefined, "claude_code");
      expect(s.harness).toBe("claude_code");
      expect(s.rationale.length).toBeGreaterThan(10);
    }
    expect(resolveRoleTier("delta_reviewer", undefined, "claude_code").model).toBe("sonnet");
    expect(resolveRoleTier("delta_reviewer", undefined, "claude_code").effort).toBe("low");
    expect(resolveRoleTier("core_builder", undefined, "claude_code").model).toBe("opus");
  });

  it("isSubagentRole rejects prototype keys", async () => {
    const { isSubagentRole } = await import("./model-tiers.js");
    expect(isSubagentRole("toString")).toBe(false);
    expect(isSubagentRole("constructor")).toBe(false);
  });
});
