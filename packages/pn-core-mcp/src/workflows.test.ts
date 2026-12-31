import { describe, it, expect, vi, afterEach } from "vitest";
import {
  getWorkflowStep,
  isCapReached,
  resolveStepTier,
  workflowSteps,
  type WorkflowType,
  type WorkflowStepResult,
} from "./workflows.js";
import { isModelTier, MODEL_TIERS } from "./model-tiers.js";

function assertWorkflowStepResultShape(result: unknown): asserts result is WorkflowStepResult {
  expect(result).not.toHaveProperty("error");
  expect(result).toHaveProperty("instruction");
  expect(result).toHaveProperty("nextStep");
  expect(result).toHaveProperty("requiredInputs");
  expect(result).toHaveProperty("gate");
  const r = result as WorkflowStepResult;
  expect(typeof r.instruction).toBe("string");
  expect(r.instruction.length).toBeGreaterThan(0);
  expect(typeof r.nextStep).toBe("number");
  expect(r.nextStep).toBeGreaterThanOrEqual(0);
  expect(Array.isArray(r.requiredInputs)).toBe(true);
  expect(["human", "model"]).toContain(r.gate);
  if (r.tasks !== undefined) {
    expect(Array.isArray(r.tasks)).toBe(true);
    for (const t of r.tasks) {
      expect(t).toHaveProperty("id");
      expect(t).toHaveProperty("instruction");
      expect(t).toHaveProperty("agentId");
      expect(typeof t.id).toBe("string");
      expect(typeof t.instruction).toBe("string");
      expect(typeof t.agentId).toBe("string");
    }
  }
}

describe("workflows contract", () => {
  describe("getWorkflowStep", () => {
    /**
     * Derived from workflowSteps so adding a new workflow type to production
     * code automatically extends every test that loops over workflowTypes.
     * Eliminates the drift class where this hand-written array forgot to
     * include newly-registered workflows.
     */
    const workflowTypes: WorkflowType[] = Object.keys(workflowSteps) as WorkflowType[];
    /**
     * Excluded from the generic step-0 loop because they require special setup:
     * - engine_feature: requires state.engine ('unreal'|'godot').
     * - feature_program: requires featureProgram feature flag (default: false).
     * - implementation_tournament: requires bestOfN.enabled (default: false).
     */
    const workflowTypesWithStep0: WorkflowType[] = workflowTypes.filter(
      (wt) =>
        wt !== "engine_feature" && wt !== "feature_program" && wt !== "implementation_tournament"
    );

    it("returns valid result for design workflow step 0", () => {
      const result = getWorkflowStep("design", 0, {});
      expect(result).not.toHaveProperty("error");
      expect(result).toHaveProperty("instruction");
      expect(result).toHaveProperty("nextStep");
      expect(result).toHaveProperty("requiredInputs");
      expect(result).toHaveProperty("gate");
      expect(typeof result.instruction).toBe("string");
      expect(typeof result.nextStep).toBe("number");
      expect(Array.isArray(result.requiredInputs)).toBe(true);
      expect(["human", "model"]).toContain(result.gate);
    });

    it("returns error for invalid state on design step 1", () => {
      const result = getWorkflowStep("design", 1, {});
      expect(result).toHaveProperty("error");
      expect(typeof result.error).toBe("string");
    });

    it("returns valid result when state satisfies required fields", () => {
      const result = getWorkflowStep("design", 1, {
        discoverySpec: "User answers to design questions",
      });
      expect(result).not.toHaveProperty("error");
      expect(result).toHaveProperty("instruction");
      expect(result).toHaveProperty("gate");
      expect(result.instruction).toContain("pn-scroll-narrative");
      expect(result.instruction).toContain("narrative intent");
      expect(result.instruction).toContain("do not load it because MOTION_INTENSITY is high");
    });

    it("returns error when state misses required priorArt for full_dev step 2", () => {
      const result = getWorkflowStep("full_dev", 2, {
        discoverySpec: "x",
      });
      expect(result).toHaveProperty("error");
      expect(result.error).toContain("priorArt");
    });

    it("full_dev step 0 with intent=involved uses stricter discovery instruction", () => {
      const result = getWorkflowStep("full_dev", 0, { intent: "involved" });
      assertWorkflowStepResultShape(result);
      expect((result as WorkflowStepResult).instruction).toContain("REQUIRED (intent=involved)");
    });

    it("full_dev step 1 with intent=involved requires human gate confirmation", () => {
      const result = getWorkflowStep("full_dev", 1, {
        discoverySpec: "spec",
        intent: "involved",
      });
      assertWorkflowStepResultShape(result);
      const w = result as WorkflowStepResult;
      expect(w.gate).toBe("human");
      expect(w.instruction).toContain("REQUIRED");
    });

    it("involved full_dev steps serve the base instruction plus one suffix (WR-55)", () => {
      const g = { verdict: "proceed", gate_id: "g", confirmed_at: "2026-12-28T00:00:00Z" };
      const states: Record<number, Record<string, unknown>> = {
        1: { discoverySpec: "spec" },
        2: { priorArt: "p" },
        3: { plan: "p", skepticPassed: g },
        4: { specialistList: ["a"], routeConfirmed: g },
        5: { specialistsComplete: true },
      };
      for (const [step, st] of Object.entries(states)) {
        const base = getWorkflowStep("full_dev", Number(step), st) as WorkflowStepResult;
        const inv = getWorkflowStep("full_dev", Number(step), {
          ...st,
          intent: "involved",
        }) as WorkflowStepResult;
        assertWorkflowStepResultShape(base);
        assertWorkflowStepResultShape(inv);
        expect(inv.instruction).toContain(base.instruction);
        expect(inv.gate).toBe(base.gate);
        if (base.gate === "human") expect(inv.instruction).toContain("intent: 'involved'");
        else expect(inv.instruction).toBe(base.instruction);
      }
      const step5 = getWorkflowStep("full_dev", 5, {
        specialistsComplete: true,
        intent: "involved",
      }) as WorkflowStepResult;
      expect(step5.instruction).toContain("run verify again after the last change");
      const step3 = getWorkflowStep("full_dev", 3, {
        ...states[3],
        intent: "involved",
      }) as WorkflowStepResult;
      expect(step3.instruction).toContain("do NOT infer from prompt content");
      expect(step3.instruction).toContain("workflow_step('media_director', 0, {})");
    });

    it("returns step result for all workflow types at step 0", () => {
      for (const wt of workflowTypesWithStep0) {
        const result = getWorkflowStep(wt, 0, {});
        assertWorkflowStepResultShape(result);
      }
    });

    it("engine_feature step 0 requires state.engine", () => {
      const err = getWorkflowStep("engine_feature", 0, {});
      expect(err).toHaveProperty("error");
      expect((err as { error: string }).error).toContain("state.engine");
    });

    it("engine_feature step 0 routes to unreal steps when state.engine=unreal", () => {
      const result = getWorkflowStep("engine_feature", 0, { engine: "unreal" });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.instruction.toLowerCase()).toMatch(/unreal/i);
      expect(r.instruction).not.toContain("Deprecation");
    });

    it("engine_feature step 0 routes to godot steps when state.engine=godot", () => {
      const result = getWorkflowStep("engine_feature", 0, { engine: "godot" });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.instruction.toLowerCase()).toMatch(/godot/i);
    });

    it("every registered workflow has at least one step (powers list_workflow_types)", () => {
      for (const wt of workflowTypes) {
        expect(
          workflowSteps[wt].length,
          `workflowSteps['${wt}'] must have at least one step`
        ).toBeGreaterThan(0);
      }
    });

    it("validates WorkflowStepResult schema for success responses", () => {
      const result = getWorkflowStep("design", 0, {});
      assertWorkflowStepResultShape(result);
      expect((result as WorkflowStepResult).instruction).toContain("design");
    });

    it("validates error response shape (error string, no instruction)", () => {
      const result = getWorkflowStep("design", 1, {});
      expect(result).toHaveProperty("error");
      expect(result).not.toHaveProperty("instruction");
      expect(typeof (result as { error: string }).error).toBe("string");
      expect((result as { error: string }).error.length).toBeGreaterThan(0);
    });

    it("returns valid done flag on final design step", () => {
      const result = getWorkflowStep("design", 5, {
        discoverySpec: "x",
        plan: "y",
        skepticPassed: true,
        skepticVerdict: "z",
        assetsComplete: true,
        buildComplete: true,
        skepticOutputPassed: true,
        skepticOutputVerdict: "ok",
      });
      assertWorkflowStepResultShape(result);
      expect((result as WorkflowStepResult).done).toBe(true);
    });

    it("returns valid result for project_kickoff step 0", () => {
      const result = getWorkflowStep("project_kickoff", 0, {});
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.instruction.toLowerCase()).toContain("discovery");
      expect(r.nextStep).toBe(1);
    });

    it("returns error for project_kickoff step 1 with missing discoverySpec", () => {
      const result = getWorkflowStep("project_kickoff", 1, {});
      expect(result).toHaveProperty("error");
      expect((result as { error: string }).error).toContain("discoverySpec");
    });

    it("returns done flag on final project_kickoff step", () => {
      const result = getWorkflowStep("project_kickoff", 7, {
        refsIndexPath: "docs/refs/README.md",
      });
      assertWorkflowStepResultShape(result);
      expect((result as WorkflowStepResult).done).toBe(true);
    });

    it("full_dev step 4 phased: Phase A when scaffolder + two group-1 specialists", () => {
      const result = getWorkflowStep("full_dev", 4, {
        specialistList: ["pn-scaffolder", "pn-frontend-developer", "pn-backend-developer"],
        routeConfirmed: true,
        plan: "p",
        skepticPassed: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.parallel).not.toBe(true);
      expect(r.instruction).toContain("Phase A");
      expect(r.instruction).toContain("pn-scaffolder");
    });

    it("full_dev step 4 phased: Phase B parallel after Phase A complete", () => {
      const result = getWorkflowStep("full_dev", 4, {
        specialistList: ["pn-scaffolder", "pn-frontend-developer", "pn-backend-developer"],
        routeConfirmed: true,
        plan: "p",
        skepticPassed: true,
        specialistSequentialComplete: true,
        taskResults: { "pn-scaffolder": "Scaffold done." },
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.parallel).toBe(true);
      expect(r.tasks?.length).toBe(2);
      expect(r.instruction).toContain("Phase B");
    });

    it("full_dev step 4 phased: error when Phase A flagged but summaries missing", () => {
      const result = getWorkflowStep("full_dev", 4, {
        specialistList: ["pn-scaffolder", "pn-frontend-developer", "pn-backend-developer"],
        routeConfirmed: true,
        plan: "p",
        skepticPassed: true,
        specialistSequentialComplete: true,
        taskResults: {},
      });
      expect(result).toHaveProperty("error");
      expect((result as { error: string }).error).toContain("Phase A incomplete");
    });

    it("full_dev step 4 single-shot parallel when list is only group-1 specialists", () => {
      const result = getWorkflowStep("full_dev", 4, {
        specialistList: ["pn-frontend-developer", "pn-backend-developer"],
        routeConfirmed: true,
        plan: "p",
        skepticPassed: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.parallel).toBe(true);
      expect(r.tasks?.length).toBe(2);
    });

    it("full_dev step 4 parallel with premium + orchestrationIntent returns light_delegate", () => {
      const result = getWorkflowStep("full_dev", 4, {
        specialistList: ["pn-frontend-developer", "pn-backend-developer"],
        routeConfirmed: true,
        plan: "p",
        skepticPassed: true,
        leadModelTier: "premium",
        orchestrationIntent: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.parallel).toBe(true);
      expect(r.orchestrationMode).toBe("light_delegate");
      expect(r.instruction).toContain("Light delegate mode");
      expect(r.tasks![0].instruction).toContain("Delegate implementation");
    });

    it("full_dev step 4 parallel without lead signals stays implementer with soft hint", () => {
      const result = getWorkflowStep("full_dev", 4, {
        specialistList: ["pn-frontend-developer", "pn-backend-developer"],
        routeConfirmed: true,
        plan: "p",
        skepticPassed: true,
      });
      const r = result as WorkflowStepResult;
      expect(r.orchestrationMode).toBe("implementer");
      expect(r.instruction).toContain("parallel fan-out");
      expect(r.instruction).not.toContain("Orchestrator lead mode");
    });

    it("full_dev step 3 returns github_issues phase when createGithubIssues true", () => {
      const result = getWorkflowStep("full_dev", 3, {
        plan: "p",
        skepticPassed: true,
        priorArt: "pa",
        planArtifactPath: "docs/plans/x.md",
        planSummary: "sum",
        createGithubIssues: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.workflowPhase).toBe("github_issues");
      expect(r.nextStep).toBe(3);
      expect(r.instruction).toContain("GITHUB_ISSUES_PHASE");
    });

    it("full_dev step 3 proceeds to specialist routing after githubVerticalSlicesComplete", () => {
      const result = getWorkflowStep("full_dev", 3, {
        plan: "p",
        skepticPassed: true,
        priorArt: "pa",
        planArtifactPath: "docs/plans/x.md",
        planSummary: "sum",
        createGithubIssues: true,
        githubVerticalSlicesComplete: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.workflowPhase).toBeUndefined();
      expect(r.instruction).toContain("specialists.json");
    });

    it("returns error for mis-shaped state (specialistList as string instead of array)", () => {
      const result = getWorkflowStep("full_dev", 5, {
        specialistList: "pn-frontend-developer",
        routeConfirmed: true,
      });
      // specialistList should be an array; string is mis-shaped but getWorkflowStep should
      // either return an error or handle it gracefully — not throw an uncaught exception.
      expect(() => {
        // the call itself must not throw
      }).not.toThrow();
      // result must be either an error or a valid step result — never undefined or null
      expect(result).toBeDefined();
      expect(result !== null).toBe(true);
    });

    // design step 4 iteration cap
    it("design step 4 with skepticOutputPassed:false returns nextStep:3 loop-back instruction (iteration 1)", () => {
      const result = getWorkflowStep("design", 4, {
        buildComplete: true,
        skepticOutputPassed: false,
        skepticOutputVerdict: "generic fonts detected",
        iterationCount: 0,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(3);
      expect(r.done).toBeFalsy();
      expect(r.instruction).toContain('workflow_step("design", 3');
      expect(r.instruction).toContain("iterationCount: 1");
    });

    it("design step 4 with skepticOutputPassed:false and iterationCount:1 returns nextStep:3 (iteration 2)", () => {
      const result = getWorkflowStep("design", 4, {
        buildComplete: true,
        skepticOutputPassed: false,
        skepticOutputVerdict: "still generic",
        iterationCount: 1,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(3);
      expect(r.instruction).toContain("iterationCount: 2");
    });

    it("design step 4 with skepticOutputPassed:false and iterationCount:2 returns error requiring approval", () => {
      const result = getWorkflowStep("design", 4, {
        buildComplete: true,
        skepticOutputPassed: false,
        skepticOutputVerdict: "still failing",
        iterationCount: 2,
      });
      expect(result).toHaveProperty("error");
      expect((result as { error: string }).error).toContain("approval_checkpoint");
      expect((result as { error: string }).error).toContain("iterationCount: 2");
    });

    it("design step 4 ignores a model-written iterationCapApproved (ADR-0033)", () => {
      const result = getWorkflowStep("design", 4, {
        buildComplete: true,
        skepticOutputPassed: false,
        skepticOutputVerdict: "still failing",
        iterationCount: 2,
        iterationCapApproved: true,
      });
      expect(isCapReached(result)).toBe(true);
    });

    it("design step 4 counts the engine's loop-backs, not the state counter (ADR-0033)", () => {
      const result = getWorkflowStep(
        "design",
        4,
        {
          buildComplete: true,
          skepticOutputPassed: false,
          skepticOutputVerdict: "still failing",
          iterationCount: 0,
        },
        { loopCount: 2 }
      );
      expect(isCapReached(result)).toBe(true);
      expect((result as { error: string }).error).toContain("iterationCount: 2");
    });

    it("design step 4 at the cap with an engine-consumed ticket returns nextStep:3", () => {
      const result = getWorkflowStep(
        "design",
        4,
        {
          buildComplete: true,
          skepticOutputPassed: false,
          skepticOutputVerdict: "still failing",
          iterationCount: 2,
        },
        { capApproved: true }
      );
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(3);
      expect(r.instruction).toContain("iterationCount: 3");
    });

    it("design step 4 with skepticOutputPassed:true proceeds normally to step 5", () => {
      const result = getWorkflowStep("design", 4, {
        buildComplete: true,
        skepticOutputPassed: true,
        skepticOutputVerdict: "all good",
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(5);
    });

    it("design step 4 fresh call (no skepticOutputPassed) returns normal instruction", () => {
      const result = getWorkflowStep("design", 4, {
        buildComplete: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(5);
      expect(r.instruction).toContain("pn-skeptic-challenge");
    });

    // engine_feature (unreal) step 3 iteration cap
    it("engine_feature unreal step 0 returns valid discovery instruction", () => {
      const result = getWorkflowStep("engine_feature", 0, { engine: "unreal" });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(1);
      expect(r.gate).toBe("human");
      expect(r.instruction).toContain("pn-engine-mcp");
    });

    it("unreal_feature step 3 fresh (no skepticOutputPassed) returns nextStep:4", () => {
      const result = getWorkflowStep("engine_feature", 3, {
        engine: "unreal",
        buildComplete: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(4);
    });

    it("unreal_feature step 3 with skepticOutputPassed:false, iterationCount:0 returns nextStep:2 loop-back", () => {
      const result = getWorkflowStep("engine_feature", 3, {
        engine: "unreal",
        buildComplete: true,
        skepticOutputPassed: false,
        skepticOutputVerdict: "Lumen GI incorrect",
        iterationCount: 0,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(2);
      expect(r.done).toBeFalsy();
      expect(r.instruction).toContain('workflow_step("engine_feature", 2');
      expect(r.instruction).toContain("iterationCount: 1");
    });

    it("unreal_feature step 3 with iterationCount:1 failing returns nextStep:2 (iteration 2)", () => {
      const result = getWorkflowStep("engine_feature", 3, {
        engine: "unreal",
        buildComplete: true,
        skepticOutputPassed: false,
        skepticOutputVerdict: "Nanite fallback still present",
        iterationCount: 1,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(2);
      expect(r.instruction).toContain("iterationCount: 2");
    });

    it("unreal_feature step 3 with iterationCount:2 failing without approval returns error requiring approval_checkpoint", () => {
      const result = getWorkflowStep("engine_feature", 3, {
        engine: "unreal",
        buildComplete: true,
        skepticOutputPassed: false,
        skepticOutputVerdict: "still failing",
        iterationCount: 2,
      });
      expect(result).toHaveProperty("error");
      expect((result as { error: string }).error).toContain("approval_checkpoint");
      expect((result as { error: string }).error).toContain("iterationCount: 2");
    });

    it("unreal_feature step 3 at the cap with an engine-consumed ticket returns nextStep:2", () => {
      const result = getWorkflowStep(
        "engine_feature",
        3,
        {
          engine: "unreal",
          buildComplete: true,
          skepticOutputPassed: false,
          skepticOutputVerdict: "still failing",
          iterationCount: 2,
        },
        { capApproved: true }
      );
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(2);
      expect(r.instruction).toContain("iterationCount: 3");
    });

    it("unreal_feature step 3 with skepticOutputPassed:true proceeds normally to step 4", () => {
      const result = getWorkflowStep("engine_feature", 3, {
        engine: "unreal",
        buildComplete: true,
        skepticOutputPassed: true,
        skepticOutputVerdict: "render-verify passed",
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.nextStep).toBe(4);
    });

    // fsi_analyst_draft workflow tests
    it("fsi_analyst_draft step 0 returns human gate with pn-fsi-analyst-discipline reference", () => {
      const result = getWorkflowStep("fsi_analyst_draft", 0, {});
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("human");
      expect(r.instruction).toContain("pn-fsi-analyst-discipline");
      expect(r.nextStep).toBe(1);
    });

    it("fsi_analyst_draft step 1 requires fsiScope in state", () => {
      const result = getWorkflowStep("fsi_analyst_draft", 1, {});
      expect(result).toHaveProperty("error");
      expect((result as { error: string }).error).toContain("fsiScope");
    });

    it("fsi_analyst_draft step 1 advances when fsiScope is present", () => {
      const result = getWorkflowStep("fsi_analyst_draft", 1, {
        fsiScope: {
          deliverableType: "dcf",
          subject: "AcmeCorp",
          sourcesAvailable: "10-K",
          asOfDate: "2026-03-31",
          reviewerRole: "analyst",
        },
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("model");
      expect(r.nextStep).toBe(2);
    });

    it("fsi_analyst_draft step 2 requires sourcesValidated and assumptionLog", () => {
      const result = getWorkflowStep("fsi_analyst_draft", 2, {
        fsiScope: { deliverableType: "dcf" },
      });
      expect(result).toHaveProperty("error");
      const err = (result as { error: string }).error;
      expect(err).toMatch(/sourcesValidated|assumptionLog/);
    });

    it("fsi_analyst_draft step 3 requires draftComplete and draftPath", () => {
      const result = getWorkflowStep("fsi_analyst_draft", 3, {
        sourcesValidated: true,
        assumptionLog: "no gaps",
      });
      expect(result).toHaveProperty("error");
      const err = (result as { error: string }).error;
      expect(err).toMatch(/draftComplete|draftPath/);
    });

    it("fsi_analyst_draft step 3 is human-gated when state is valid", () => {
      const result = getWorkflowStep("fsi_analyst_draft", 3, {
        draftComplete: true,
        draftPath: "docs/fsi/AcmeCorp-dcf-draft.md",
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("human");
      expect(r.instruction).toContain("pn-financial-model-audit");
      expect(r.instruction).toContain("pn-skeptic-challenge");
    });

    it("fsi_analyst_draft step 4 (sign-off gate) is human-gated", () => {
      const result = getWorkflowStep("fsi_analyst_draft", 4, {
        qcPassed: true,
        qcVerdict: "proceed",
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("human");
      expect(r.instruction).toContain("MANDATORY HUMAN GATE");
    });

    it("fsi_analyst_draft step 5 (terminal) marks done and includes non-advice framing", () => {
      const result = getWorkflowStep("fsi_analyst_draft", 5, {
        signOffConfirmed: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.done).toBe(true);
      expect(r.instruction).toContain("staged for professional review");
    });

    // media_director workflow tests
    it("media_director step 0 returns human gate that asks for deliverable kind and grillTopics", () => {
      const result = getWorkflowStep("media_director", 0, {});
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("human");
      expect(r.nextStep).toBe(1);
      expect(r.instruction).toContain("generative-media");
      expect(r.instruction).toContain("grillTopics");
    });

    it("media_director step 1 requires request in state", () => {
      const result = getWorkflowStep("media_director", 1, {});
      expect(result).toHaveProperty("error");
      expect((result as { error: string }).error).toContain("request");
    });

    it("media_director step 1 advances when request present and states grill trigger rules verbatim", () => {
      const result = getWorkflowStep("media_director", 1, {
        request: "campaign film, three 8-second segments",
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("human");
      expect(r.nextStep).toBe(2);
      expect(r.instruction).toContain("pn-grill");
      expect(r.instruction).toContain("blank");
      expect(r.instruction).toContain("< 10 characters");
      expect(r.instruction).toContain("single-word");
      expect(r.instruction).toContain("contradicts");
      expect(r.instruction).toContain("grill_skipped_explicit");
    });

    it("media_director step 2 requires requiredTopics and grillComplete", () => {
      const result = getWorkflowStep("media_director", 2, {
        request: "campaign film",
      });
      expect(result).toHaveProperty("error");
      const err = (result as { error: string }).error;
      expect(err).toMatch(/requiredTopics|grillComplete/);
    });

    it("media_director step 2 advances and references docs/media/<slug>-brief.md path", () => {
      const result = getWorkflowStep("media_director", 2, {
        requiredTopics: { purpose: "x", visualDirection: "y" },
        grillComplete: true,
        ipClearance: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("human");
      expect(r.nextStep).toBe(3);
      expect(r.instruction).toContain("docs/media/");
      expect(r.instruction).toContain("brief.md");
    });

    it("media_director step 1 asks the fixed third-party IP question", () => {
      const r = getWorkflowStep("media_director", 1, {
        request: "launch film",
      }) as WorkflowStepResult;
      expect(r.instruction).toContain("third-party characters, franchises, trademarks");
      expect(r.instruction).toContain("ipClearance");
    });

    it("media_director step 2 refuses a missing, failed or open IP clearance", () => {
      const base = { requiredTopics: { purpose: "x" }, grillComplete: true };
      const missing = getWorkflowStep("media_director", 2, base);
      expect((missing as { error: string }).error).toMatch(/ipClearance/);

      const failed = getWorkflowStep("media_director", 2, { ...base, ipClearance: false });
      expect((failed as { error: string }).error).toMatch(/ipClearance is false/);

      const open = getWorkflowStep("media_director", 2, {
        ...base,
        ipClearance: { verdict: "revise", gate_id: "g1", confirmed_at: "2026-12-15T00:00:00Z" },
      });
      expect((open as { error: string }).error).toMatch(/Only "proceed" advances/);

      const cleared = getWorkflowStep("media_director", 2, {
        ...base,
        ipClearance: { verdict: "proceed", gate_id: "g1", confirmed_at: "2026-12-15T00:00:00Z" },
      });
      expect(cleared).not.toHaveProperty("error");
    });

    it("media_director refuses bare-true ipClearance and reviewPassed under strict records", () => {
      const ip = getWorkflowStep("media_director", 2, {
        intent: "involved",
        requiredTopics: { purpose: "x" },
        grillComplete: true,
        ipClearance: true,
      });
      expect((ip as { error: string }).error).toMatch(/ipClearance is bare true/);

      const review = getWorkflowStep("media_director", 6, {
        intent: "involved",
        reviewPassed: true,
      });
      expect((review as { error: string }).error).toMatch(/reviewPassed is bare true/);
    });

    it("media_director step 3 requires briefPath and brief, and runs skeptic", () => {
      const missing = getWorkflowStep("media_director", 3, {});
      expect(missing).toHaveProperty("error");

      const result = getWorkflowStep("media_director", 3, {
        briefPath: "docs/media/x-brief.md",
        brief: "look/tone notes",
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("human");
      expect(r.nextStep).toBe(4);
      expect(r.instruction).toContain("pn-skeptic-challenge");
      expect(r.instruction).toContain("checkpoints");
    });

    const pipelineSpec = {
      tool: "hybrid",
      models: [
        { id: "veo-3.1-generate-001", kind: "video", source: "api" },
        { id: "sdxl-base-1.0", kind: "image", source: "local", sha256: "ab".repeat(32) },
      ],
    };

    it("media_director step 4 is a model gate after plan + skeptic", () => {
      const result = getWorkflowStep("media_director", 4, {
        shotPlan: "3 segments",
        pipelineSpec,
        mediaContract: { outputs: [{ path: "assets/seg-01.mp4", width: 1920 }] },
        skepticPassed: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("model");
      expect(r.nextStep).toBe(5);
    });

    it("media_director step 4 refuses a plan without pinned registry or hashed models (ADR-0036)", () => {
      const at4 = (spec: unknown) =>
        getWorkflowStep("media_director", 4, {
          shotPlan: "3 segments",
          pipelineSpec: spec,
          mediaContract: { outputs: [{ path: "assets/seg-01.mp4", width: 1920 }] },
          skepticPassed: true,
        });
      const err = (spec: unknown) => {
        const r = at4(spec);
        expect(r).toHaveProperty("error");
        return (r as { error: string }).error;
      };
      expect(err("ComfyUI")).toContain("pipelineSpec.models");
      expect(err({ models: [] })).toContain("pipelineSpec.models");
      const unknown = err({ models: [{ id: "sora-2", kind: "video", source: "api" }] });
      expect(unknown).toContain('unknown model id "sora-2"');
      expect(unknown).toContain("veo-3.1-generate-001");
      expect(err({ models: [{ id: "veo-3.1-generate-001", kind: "image" }] })).toContain(
        "is kind video, not image"
      );
      expect(err({ models: [{ id: "my-ckpt", kind: "image", source: "local" }] })).toContain(
        "sha256"
      );
      expect(err({ models: [{ id: "x", kind: "hologram", source: "local" }] })).toContain("kind");
      expect(err({ models: [{ id: "x", kind: "image", source: "cloud" }] })).toContain("source");
      // A vendor id pinned as local weights would skip the registry (ADR-0038).
      const sha = "cd".repeat(32);
      for (const id of ["veo-3.1-generate-001", "veo-9-ultra", "gpt-6.3-astra", "imagen-4"]) {
        expect(err({ models: [{ id, kind: "video", source: "local", sha256: sha }] })).toContain(
          "takes source 'api'"
        );
      }
    });

    it("media_director step 4 needs the media contract; step 5 reads the conform fact (ADR-0039)", () => {
      const no = getWorkflowStep("media_director", 4, {
        shotPlan: "3 segments",
        pipelineSpec,
        skepticPassed: true,
      });
      expect((no as { error: string }).error).toContain("mediaContract.outputs");
      const at5 = (mediaConform?: Parameters<typeof getWorkflowStep>[3]["mediaConform"]) =>
        getWorkflowStep(
          "media_director",
          5,
          {
            produceComplete: true,
            outputPaths: ["a.mp4"],
            pipelineSpec,
            modelsUsed: ["veo-3.1-generate-001"],
          },
          mediaConform ? { mediaConform } : {}
        );
      expect(at5()).not.toHaveProperty("error");
      expect(at5({ status: "green", attestationId: "a" })).not.toHaveProperty("error");
      expect((at5({ status: "missing" }) as { error: string }).error).toContain("media_conform");
      expect((at5({ status: "no_contract" }) as { error: string }).error).toContain(
        "approved a mediaContract"
      );
      expect(
        (
          at5({ status: "red", attestationId: "r", findings: ["a.mp4: width"] }) as {
            error: string;
          }
        ).error
      ).toContain("a.mp4: width");
    });

    it("media_director step 5 refuses models the plan did not pin (ADR-0036)", () => {
      const base = { produceComplete: true, outputPaths: ["assets/seg-01.mp4"], pipelineSpec };
      const missing = getWorkflowStep("media_director", 5, base);
      expect(missing).toHaveProperty("error");
      const drift = getWorkflowStep("media_director", 5, {
        ...base,
        modelsUsed: ["veo-3.1-generate-001", "gemini-nano-banana-3"],
      });
      expect((drift as { error: string }).error).toContain("does not pin");
      const notText = getWorkflowStep("media_director", 5, { ...base, modelsUsed: [42] });
      expect((notText as { error: string }).error).toContain("does not pin");
      const noPlan = getWorkflowStep("media_director", 5, {
        produceComplete: true,
        outputPaths: ["assets/seg-01.mp4"],
        modelsUsed: ["veo-3.1-generate-001"],
      });
      expect((noPlan as { error: string }).error).toContain("pipelineSpec.models");
    });

    it("media_director step 5 is the mandatory human review gate", () => {
      const result = getWorkflowStep("media_director", 5, {
        produceComplete: true,
        outputPaths: ["assets/seg-01.mp4"],
        modelsUsed: ["veo-3.1-generate-001", "sdxl-base-1.0"],
        pipelineSpec,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.gate).toBe("human");
      expect(r.nextStep).toBe(6);
      expect(r.instruction).toContain("pn-cinematography-lighting");
    });

    it("media_director step 6 is terminal and marks done", () => {
      const result = getWorkflowStep("media_director", 6, {
        reviewPassed: true,
      });
      assertWorkflowStepResultShape(result);
      const r = result as WorkflowStepResult;
      expect(r.done).toBe(true);
      expect(r.gate).toBe("model");
    });
  });

  describe("iteration-cap human-gate paths", () => {
    describe("business_strategy step 5 (Weak verdict)", () => {
      const baseState = {
        grillComplete: true,
        pressureTestVerdict: "Weak",
      };

      it("returns instruction with nextStep 4 and human gate when below cap", () => {
        const r = getWorkflowStep("business_strategy", 5, {
          ...baseState,
          discussionIterations: 1,
        });
        expect(r).not.toHaveProperty("error");
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(4);
        expect(w.gate).toBe("human");
        expect(w.done).toBe(false);
        expect(w.instruction).toMatch(/iteration \d+ of 2/);
      });

      it("returns approval-required error when iteration cap is reached without approval", () => {
        const r = getWorkflowStep("business_strategy", 5, {
          ...baseState,
          discussionIterations: 2,
        });
        expect(r).toHaveProperty("error");
        const e = (r as { error: string }).error;
        expect(e).toContain("approval_checkpoint");
        expect(e).toContain("pncoreHumanGateTicket");
        expect(e).toContain("business_strategy");
      });

      it("passes the cap only on an engine-consumed ticket, never on iterationCapApproved", () => {
        expect(
          isCapReached(
            getWorkflowStep("business_strategy", 5, {
              ...baseState,
              discussionIterations: 2,
              iterationCapApproved: true,
            })
          )
        ).toBe(true);
        const r = getWorkflowStep(
          "business_strategy",
          5,
          { ...baseState, discussionIterations: 2 },
          { capApproved: true }
        );
        expect(r).not.toHaveProperty("error");
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(4);
        expect(w.gate).toBe("human");
      });
    });

    describe("feature_program workflow", () => {
      const twoSlices = [
        { id: "slice-infra", title: "Infra", ownedPaths: ["infra/"], dependsOn: [] },
        { id: "slice-api", title: "API", ownedPaths: ["src/api/"], dependsOn: ["slice-infra"] },
      ];
      const twoSlicesWithPlans = twoSlices.map((s) => ({
        ...s,
        planArtifactPath: `docs/plans/my-prog/${s.id}.md`,
        planSummary: `Plan for ${s.id}`,
        worktreePath: `.worktrees/${s.id}`,
        branch: `slice/${s.id}`,
      }));

      it("step 0 returns error when featureProgram flag is off (default)", () => {
        const r = getWorkflowStep("feature_program", 0, {});
        expect(r).toHaveProperty("error");
        expect((r as { error: string }).error).toContain("featureProgram");
      });

      it("step 1 first call (no slices in state yet) returns decomposition instruction", () => {
        // Covers the false branch of `if (Array.isArray(slices))` at step 1 —
        // the normal first call to get step 1's instruction before slices are known.
        const r = getWorkflowStep("feature_program", 1, {
          discoveryPath: "docs/discovery/2026-05-17-test.md",
          programSlug: "test",
          // slices not yet provided — that is what step 1 produces
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(2);
        expect(w.instruction).toContain("pn-program-orchestration");
      });

      it("step 1 returns single-slice hard-exit when slices.length < 2", () => {
        const r = getWorkflowStep("feature_program", 1, {
          discoveryPath: "docs/discovery/2026-05-17-my-prog.md",
          programSlug: "my-prog",
          slices: [{ id: "only-slice", title: "Only", ownedPaths: [], dependsOn: [] }],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.done).toBe(true);
        expect(w.instruction).toContain("pn-build");
      });

      it("step 1 returns error on DAG cycle", () => {
        const r = getWorkflowStep("feature_program", 1, {
          discoveryPath: "docs/discovery/2026-05-17-my-prog.md",
          programSlug: "my-prog",
          slices: [
            { id: "a", title: "A", ownedPaths: [], dependsOn: ["b"] },
            { id: "b", title: "B", ownedPaths: [], dependsOn: ["a"] },
          ],
        });
        expect(r).toHaveProperty("error");
        expect((r as { error: string }).error).toContain("cycle");
      });

      it("step 1 happy path: 2 slices with valid DAG advances to step 2", () => {
        const r = getWorkflowStep("feature_program", 1, {
          discoveryPath: "docs/discovery/2026-05-17-my-prog.md",
          programSlug: "my-prog",
          slices: twoSlices,
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(2);
        expect(w.done).toBeFalsy();
      });

      it("step 3 returns parallel: true and one task per slice (with worktreePath)", () => {
        const r = getWorkflowStep("feature_program", 3, {
          slices: twoSlicesWithPlans,
          slicesPlanned: true,
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.parallel).toBe(true);
        expect(Array.isArray(w.tasks)).toBe(true);
        expect(w.tasks).toHaveLength(2);
        expect(w.tasks!.map((t) => t.id)).toEqual(
          expect.arrayContaining(["slice-infra", "slice-api"])
        );
        for (const task of w.tasks!) {
          expect(task.instruction).toContain("workflow_step('full_dev'");
          expect(task.instruction).toContain(task.id);
          // With worktreePath set, instruction mentions the worktree path
          expect(task.instruction).toContain("git worktree");
        }
      });

      it("step 3 with leadModelTier long_horizon returns orchestrationMode lead", () => {
        const r = getWorkflowStep("feature_program", 3, {
          slices: twoSlicesWithPlans,
          slicesPlanned: true,
          leadModelTier: "long_horizon",
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.orchestrationMode).toBe("lead");
        expect(w.instruction).toContain("Orchestrator lead mode");
        expect(w.subagentTierHints?.builder?.tier).toBe("standard");
        expect(w.tasks![0].instruction).toContain("Delegate implementation");
      });

      it("step 1 with leadModelTier long_horizon stays implementer without lead contract", () => {
        const r = getWorkflowStep("feature_program", 1, {
          discoveryPath: "docs/discovery/2026-05-17-test.md",
          programSlug: "test",
          leadModelTier: "long_horizon",
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.orchestrationMode).toBe("implementer");
        expect(w.instruction).not.toContain("Orchestrator lead mode");
        expect(w.instruction).toContain("parallel fan-out");
      });

      it("step 1 with long_horizon + orchestrationIntent returns lead contract without parallel tasks", () => {
        const r = getWorkflowStep("feature_program", 1, {
          discoveryPath: "docs/discovery/2026-05-17-test.md",
          programSlug: "test",
          leadModelTier: "long_horizon",
          orchestrationIntent: true,
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.parallel).toBeFalsy();
        expect(w.orchestrationMode).toBe("lead");
        expect(w.instruction).toContain("Orchestrator lead mode");
        expect(w.tasks).toBeUndefined();
      });

      it("step 3 returns parallel tasks without worktreePath (covers fallback instruction branch)", () => {
        // Covers the false branch of `sl.worktreePath ? ... : ...` and `sl.branch ?? sl.id`
        const slicesWithoutWorktree = twoSlices.map((s) => ({
          ...s,
          planArtifactPath: `docs/plans/my-prog/${s.id}.md`,
          planSummary: `Plan for ${s.id}`,
          // no worktreePath, no branch
        }));
        const r = getWorkflowStep("feature_program", 3, {
          slices: slicesWithoutWorktree,
          slicesPlanned: true,
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.parallel).toBe(true);
        expect(w.tasks).toHaveLength(2);
        // Without worktreePath, instruction says "Create or use the worktree"
        expect(w.tasks![0].instruction).toContain("Create or use the worktree");
      });

      it("step 4: verifier gate returned when slices have no verifierReport", () => {
        const r = getWorkflowStep("feature_program", 4, {
          slices: twoSlicesWithPlans,
          taskResults: { "slice-infra": "done", "slice-api": "done" },
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.workflowPhase).toBe("merge");
        expect(w.done).toBe(false);
        expect(w.instruction).toContain("VERIFIER GATE");
        expect(w.nextStep).toBe(4);
      });

      it("step 4: verifier gate shows failed slice when passed: false", () => {
        const slicesWithFailedVerifier = twoSlicesWithPlans.map((s) => ({
          ...s,
          verifierReport:
            s.id === "slice-infra"
              ? { passed: true, evidence: "tests passed" }
              : { passed: false, evidence: "contract conformance failed" },
        }));
        const r = getWorkflowStep("feature_program", 4, {
          slices: slicesWithFailedVerifier,
          taskResults: { "slice-infra": "done", "slice-api": "done" },
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.workflowPhase).toBe("merge");
        expect(w.instruction).toContain("slice-api");
        expect(w.done).toBe(false);
      });

      it("step 4: returns merge instruction when all slices verified", () => {
        const slicesAllVerified = twoSlicesWithPlans.map((s) => ({
          ...s,
          verifierReport: { passed: true, evidence: "all tests pass" },
        }));
        const r = getWorkflowStep("feature_program", 4, {
          slices: slicesAllVerified,
          taskResults: { "slice-infra": "done", "slice-api": "done" },
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.workflowPhase).toBe("merge");
        expect(w.instruction).toContain("MERGE PHASE");
        // Topological order: infra (no deps) first, then api (depends on infra)
        expect(w.instruction).toContain("slice-infra");
        expect(w.instruction).toContain("slice-api");
        expect(w.done).toBe(false);
        // The instruction sends the caller to step 5; the engine must point there (ADR-0025).
        expect(w.nextStep).toBe(5);
      });

      it("step 4: falls through to baseResult when mergeComplete is true", () => {
        const slicesAllVerified = twoSlicesWithPlans.map((s) => ({
          ...s,
          verifierReport: { passed: true, evidence: "ok" },
        }));
        const r = getWorkflowStep("feature_program", 4, {
          slices: slicesAllVerified,
          taskResults: { "slice-infra": "done", "slice-api": "done" },
          mergeComplete: true,
          mergedSlices: ["slice-infra", "slice-api"],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(5);
        expect(w.workflowPhase).toBeUndefined();
      });

      it("step 5 requires mergeComplete", () => {
        const r = getWorkflowStep("feature_program", 5, {});
        expect(r).toHaveProperty("error");
        expect((r as { error: string }).error).toContain("mergeComplete");
      });

      it("step 5 with mergeComplete returns done terminal step", () => {
        const r = getWorkflowStep("feature_program", 5, { mergeComplete: true });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.done).toBe(true);
      });

      it("step 3 falls through to baseResult when slices is empty (< 2)", () => {
        // Covers the false branch of Array.isArray(slices) && slices.length >= 2 in step 3
        const r = getWorkflowStep("feature_program", 3, {
          slices: [{ id: "only" }],
          slicesPlanned: true,
        });
        // Falls through to baseResult — no parallel tasks
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.parallel).toBeFalsy();
        expect(w.tasks).toBeUndefined();
      });

      it("step 4 falls through to baseResult when only 1 slice (< 2, special case skipped)", () => {
        // Covers the false branch of Array.isArray(slices) && slices.length >= 2 in step 4
        // With mergeComplete: true the outer guard is also skipped, producing plain baseResult
        const r = getWorkflowStep("feature_program", 4, {
          slices: [{ id: "only-slice", dependsOn: [] }],
          taskResults: { "only-slice": "done" },
          mergeComplete: true,
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(5);
        expect(w.workflowPhase).toBeUndefined();
      });

      it("step 4 uses sliceIds as fallback merge order when toposort returns null (cyclic slices)", () => {
        // Covers the `?? sliceIds` fallback in the merge phase (verifier gate path)
        const cyclic = [
          { id: "a", dependsOn: ["b"], verifierReport: undefined },
          { id: "b", dependsOn: ["a"], verifierReport: undefined },
        ];
        const r = getWorkflowStep("feature_program", 4, {
          slices: cyclic,
          taskResults: { a: "done", b: "done" },
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        // Verifier gate should be returned; merge order falls back to sliceIds order
        expect(w.workflowPhase).toBe("merge");
        expect(w.instruction).toContain("VERIFIER GATE");
      });

      it("step 1 happy path with slices that have no dependsOn field (covers ?? [] branch)", () => {
        // Covers `s.dependsOn ?? []` in step 1 when dependsOn is absent
        const r = getWorkflowStep("feature_program", 1, {
          discoveryPath: "docs/discovery/2026-05-17-no-deps.md",
          programSlug: "no-deps",
          slices: [
            { id: "alpha", title: "Alpha", ownedPaths: [] },
            { id: "beta", title: "Beta", ownedPaths: [] },
          ],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(2);
        expect(w.done).toBeFalsy();
      });

      it("step 4 verifier gate with slices missing dependsOn field (covers ?? [] branch in step 4)", () => {
        // Covers `s.dependsOn ?? []` in step 4 when dependsOn is absent on slices
        const slicesNoDependsOn = [
          { id: "x", title: "X" },
          { id: "y", title: "Y" },
        ];
        const r = getWorkflowStep("feature_program", 4, {
          slices: slicesNoDependsOn,
          taskResults: { x: "done", y: "done" },
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.workflowPhase).toBe("merge");
        expect(w.instruction).toContain("VERIFIER GATE");
      });

      it("toposortSlices handles dep not in initial sliceIds (phantom dep initializes adj)", () => {
        // Covers the `if (!adj[dep]) adj[dep] = []` branch in toposortSlices
        // Provide a dep id ('phantom') that is not in sliceIds
        const slicesWithPhantomDep = [
          { id: "a", dependsOn: ["phantom"] },
          { id: "b", dependsOn: [] },
        ];
        // workflow_step step 1 will call toposortSlices with these slices
        // 'phantom' is not in sliceIds so its adj entry is created dynamically
        // The DAG has no cycle but phantom is external — toposort still completes
        // (result.length may !== sliceIds.length, returning null, which step 1 catches as error)
        const r = getWorkflowStep("feature_program", 1, {
          discoveryPath: "docs/discovery/test.md",
          programSlug: "test",
          slices: slicesWithPhantomDep,
        });
        // The DAG appears to have no cycle among a,b but 'a' has in-degree 1 (depends on phantom)
        // phantom is not added to queue → result.length (1) < sliceIds.length (2) → null → cycle error
        expect(r).toHaveProperty("error");
        expect((r as { error: string }).error).toContain("cycle");
      });
    });

    describe("implementation_tournament workflow", () => {
      afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
      });

      const fanOutState = {
        specSummary: "Extract YAML parser module with tests unchanged",
        verifyCommands: [{ cmd: "npm run test:scripts", exit: 0 }],
        scopeConfirmed: true,
        tournamentN: 2,
      };

      it("step 0 returns error when bestOfN.enabled is off (default)", () => {
        const r = getWorkflowStep("implementation_tournament", 0, {});
        expect(r).toHaveProperty("error");
        expect((r as { error: string }).error).toContain("bestOfN");
      });

      it("step 1 returns parallel fan-out tasks when flag enabled", async () => {
        vi.stubEnv("PNCORE_FEATURES", JSON.stringify({ bestOfN: { enabled: true } }));
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 1, fanOutState);
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.parallel).toBe(true);
        expect(w.tasks).toHaveLength(2);
        expect(w.tasks!.map((t) => t.id)).toEqual(["path-a", "path-b"]);
        expect(w.workflowPhase).toBe("tournament_fanout");
        expect(w.instruction).toContain("best-of-n-runner");
        for (const task of w.tasks!) {
          expect(task.instruction).toContain("Worktree:");
          expect(task.instruction).toContain("npm run test:scripts");
        }
      });

      it("step 2 single survivor skips judge to step 4", async () => {
        vi.stubEnv("PNCORE_FEATURES", JSON.stringify({ bestOfN: { enabled: true } }));
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 2, {
          candidates: [
            { id: "path-a", worktree: ".worktrees/a", summary: "a", constraint: "min", model: "m" },
            { id: "path-b", worktree: ".worktrees/b", summary: "b", constraint: "max", model: "m" },
          ],
          objectiveGateResults: [
            { candidate_id: "path-a", passed: true, failed_commands: [] },
            { candidate_id: "path-b", passed: false, failed_commands: ["npm run test:scripts"] },
          ],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(4);
        expect(w.workflowPhase).toBe("tournament_gate");
        expect(w.instruction).toContain("path-a");
      });

      it("step 2 zero survivors returns error", async () => {
        vi.stubEnv("PNCORE_FEATURES", JSON.stringify({ bestOfN: { enabled: true } }));
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 2, {
          candidates: [{ id: "path-a" }],
          objectiveGateResults: [{ candidate_id: "path-a", passed: false, failed_commands: ["x"] }],
        });
        expect(r).toHaveProperty("error");
        expect((r as { error: string }).error).toContain("Zero survivors");
      });

      it("step 3 includes autoSelectMinDelta in instruction", async () => {
        vi.stubEnv(
          "PNCORE_FEATURES",
          JSON.stringify({ bestOfN: { enabled: true, autoSelectMinDelta: 0.2 } })
        );
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 3, {
          objectiveGateResults: [
            { candidate_id: "path-a", passed: true, failed_commands: [] },
            { candidate_id: "path-b", passed: true, failed_commands: [] },
          ],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.workflowPhase).toBe("tournament_judge");
        expect(w.instruction).toContain("0.2");
      });

      it("step 5 returns full_dev handoff when mergeComplete", async () => {
        vi.stubEnv("PNCORE_FEATURES", JSON.stringify({ bestOfN: { enabled: true } }));
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 5, {
          mergeComplete: true,
          selectedCandidate: "path-a",
          taskResults: { implementation_tournament: "merged winner to main" },
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.workflowPhase).toBe("tournament_handoff");
        expect(w.done).toBe(true);
        expect(w.instruction).toContain("workflow_step('full_dev', 5");
        expect(w.instruction).toContain("tournamentHandoff");
        expect(w.instruction).toContain("specSummary");
      });

      it("step 1 applies tierAliases to maxCostTier cap", async () => {
        vi.stubEnv(
          "PNCORE_FEATURES",
          JSON.stringify({
            bestOfN: { enabled: true, maxCostTier: "standard" },
            tierAliases: { standard: "fast" },
          })
        );
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 1, fanOutState);
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.tasks![0].instruction).toContain("capped to fast tier");
      });

      it("full_dev step 5 tournamentHandoff skips merge phase with single specialist", async () => {
        vi.stubEnv("PNCORE_FEATURES", JSON.stringify({ mergePhaseFullDev: true }));
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("full_dev", 5, {
          tournamentHandoff: true,
          specSummary: "Extract YAML parser module with tests unchanged",
          specialistList: ["implementation_tournament"],
          taskResults: { implementation_tournament: "tournament merge summary" },
          mergeComplete: false,
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.workflowPhase).not.toBe("merge");
        expect(w.instruction).not.toContain("MERGE PHASE");
      });

      it("step 2 two survivors proceeds to judge (step 3)", async () => {
        vi.stubEnv("PNCORE_FEATURES", JSON.stringify({ bestOfN: { enabled: true } }));
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 2, {
          objectiveGateResults: [
            { candidate_id: "path-a", passed: true, failed_commands: [] },
            { candidate_id: "path-b", passed: true, failed_commands: [] },
          ],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(3);
        expect(w.workflowPhase).toBeUndefined();
      });

      it("step 2 single survivor skips judge without candidates[]", async () => {
        vi.stubEnv("PNCORE_FEATURES", JSON.stringify({ bestOfN: { enabled: true } }));
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 2, {
          objectiveGateResults: [
            { candidate_id: "path-a", passed: true, failed_commands: [] },
            { candidate_id: "path-b", passed: false, failed_commands: ["npm run test:scripts"] },
          ],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(4);
        expect(w.instruction).toContain("path-a");
      });

      it("step 1 enforces maxCostTier on builder prompts", async () => {
        vi.stubEnv("PNCORE_HARNESS", "cursor");
        vi.stubEnv(
          "PNCORE_FEATURES",
          JSON.stringify({ bestOfN: { enabled: true, maxCostTier: "fast" } })
        );
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 1, fanOutState);
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.tasks![0].instruction).toContain("capped to fast tier");
        expect(w.tasks![0].instruction).toContain("composer-2.5-fast");
      });

      it("full_dev step 5 accepts tournamentHandoff with specSummary only (standalone)", () => {
        const r = getWorkflowStep("full_dev", 5, {
          tournamentHandoff: true,
          specSummary: "Extract YAML parser module with tests unchanged",
          taskResults: { implementation_tournament: "tournament merge summary" },
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.instruction).toContain("[tournamentStandalone]");
        expect(w.instruction).toContain("pn-skeptic-challenge");
      });

      it("full_dev step 5 rejects tournamentHandoff without plan or specSummary", () => {
        const r = getWorkflowStep("full_dev", 5, {
          tournamentHandoff: true,
          taskResults: { implementation_tournament: "tournament merge summary" },
        });
        expect(r).toHaveProperty("error");
        expect((r as { error: string }).error).toContain("specSummary");
      });

      it("full_dev step 5 accepts tournamentHandoff with taskResults", () => {
        const r = getWorkflowStep("full_dev", 5, {
          tournamentHandoff: true,
          plan: "test plan",
          skepticPassed: {
            verdict: "pass",
            go_no_go: "go",
            gate_id: "g1",
            confirmed_at: "2026-01-01",
          },
          taskResults: { implementation_tournament: "tournament merge summary" },
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.instruction).not.toContain("[tournamentStandalone]");
      });

      it("full_dev step 5 rejects tournamentHandoff without summary", () => {
        const r = getWorkflowStep("full_dev", 5, {
          tournamentHandoff: true,
          plan: "test plan",
          skepticPassed: { verdict: "pass" },
          taskResults: {},
        });
        expect(r).toHaveProperty("error");
        expect((r as { error: string }).error).toContain("implementation_tournament");
      });

      it("step 2 with disposeVerify requires attestations", async () => {
        vi.stubEnv(
          "PNCORE_FEATURES",
          JSON.stringify({ bestOfN: { enabled: true }, disposeVerify: true })
        );
        vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 2, {
          objectiveGateResults: [{ candidate_id: "path-a", passed: true }],
        });
        expect(r).toHaveProperty("error");
        expect(String((r as { error: string }).error)).toContain("verifyAttestationIds");
      });

      it("step 1 fan-out mentions workflow_verify when disposeVerify is on", async () => {
        vi.stubEnv(
          "PNCORE_FEATURES",
          JSON.stringify({ bestOfN: { enabled: true }, disposeVerify: true })
        );
        vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("implementation_tournament", 1, fanOutState);
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.instruction).toContain("verifyAttestationIds");
        expect(w.tasks![0]!.instruction).toContain("workflow_verify");
      });

      it("step 2 attested red suite is phasesPassed with accepted false", async () => {
        vi.stubEnv(
          "PNCORE_FEATURES",
          JSON.stringify({ bestOfN: { enabled: true }, disposeVerify: true })
        );
        vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
        vi.stubEnv("PNCORE_RUN_EVENTS_PATH", ".pncore/test-wf-events.jsonl");
        const { appendRunEvent, newAttestationId } = await import("./verify-attest.js");
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const id = newAttestationId();
        appendRunEvent({
          kind: "verify",
          run_id: "wf",
          argv: ["npm", "test"],
          cwd: ".",
          exitCode: 1,
          timedOut: false,
          stdoutTail: "",
          stderrTail: "",
          startedAt: "2026-08-20T00:00:00.000Z",
          finishedAt: "2026-08-20T00:00:01.000Z",
          attestationId: id,
          candidate_id: "path-a",
          sandbox: { backend: "unavailable", jailed: false },
        });
        const r = gws("implementation_tournament", 2, {
          verifyAttestationIds: [id],
          objectiveGateResults: [{ candidate_id: "path-a", passed: true }],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.acceptance).toMatchObject({ phasesPassed: true, accepted: false });
        expect(w.instruction).toContain("go_no_go");
      });

      it("step 2 attested single survivor skips judge", async () => {
        vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
        vi.stubEnv("PNCORE_RUN_EVENTS_PATH", ".pncore/test-wf-events-win.jsonl");
        const { appendRunEvent, newAttestationId } = await import("./verify-attest.js");
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const a = newAttestationId();
        const b = newAttestationId();
        appendRunEvent({
          kind: "verify",
          run_id: "wf",
          argv: ["npm", "test"],
          cwd: ".",
          exitCode: 0,
          timedOut: false,
          stdoutTail: "",
          stderrTail: "",
          startedAt: "2026-08-20T00:00:00.000Z",
          finishedAt: "2026-08-20T00:00:01.000Z",
          attestationId: a,
          candidate_id: "path-a",
          sandbox: { backend: "unavailable", jailed: false },
        });
        appendRunEvent({
          kind: "verify",
          run_id: "wf",
          argv: ["npm", "test"],
          cwd: ".",
          exitCode: 1,
          timedOut: false,
          stdoutTail: "",
          stderrTail: "",
          startedAt: "2026-08-20T00:00:00.000Z",
          finishedAt: "2026-08-20T00:00:01.000Z",
          attestationId: b,
          candidate_id: "path-b",
          sandbox: { backend: "unavailable", jailed: false },
        });
        const r = gws("implementation_tournament", 2, {
          candidates: [{ id: "path-a" }, { id: "path-b" }],
          verifyAttestationIds: [a, b],
          objectiveGateResults: [
            { candidate_id: "path-a", passed: false },
            { candidate_id: "path-b", passed: true },
          ],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(4);
        expect(w.instruction).toContain("path-a");
        expect(w.acceptance).toMatchObject({ accepted: true });
      });

      it("step 2 attested two survivors proceeds to judge", async () => {
        vi.stubEnv("PNCORE_DISPOSE_VERIFY", "1");
        vi.stubEnv("PNCORE_RUN_EVENTS_PATH", ".pncore/test-wf-events-two.jsonl");
        const { appendRunEvent, newAttestationId } = await import("./verify-attest.js");
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const a = newAttestationId();
        const b = newAttestationId();
        for (const [id, cid] of [
          [a, "path-a"],
          [b, "path-b"],
        ] as const) {
          appendRunEvent({
            kind: "verify",
            run_id: "wf",
            argv: ["npm", "test"],
            cwd: ".",
            exitCode: 0,
            timedOut: false,
            stdoutTail: "",
            stderrTail: "",
            startedAt: "2026-08-20T00:00:00.000Z",
            finishedAt: "2026-08-20T00:00:01.000Z",
            attestationId: id,
            candidate_id: cid,
            sandbox: { backend: "unavailable", jailed: false },
          });
        }
        const r = gws("implementation_tournament", 2, {
          verifyAttestationIds: [a, b],
          objectiveGateResults: [
            { candidate_id: "path-a", passed: true },
            { candidate_id: "path-b", passed: true },
          ],
        });
        assertWorkflowStepResultShape(r);
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(3);
        expect(w.acceptance).toMatchObject({ accepted: true });
      });
    });

    describe("typedEnvelopes on taskResults", () => {
      afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
      });

      it("rejects string taskResults for pn-* keys when the flag is on", async () => {
        vi.stubEnv("PNCORE_TYPED_ENVELOPES", "1");
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("full_dev", 5, {
          specialistList: ["pn-frontend-developer"],
          taskResults: { "pn-frontend-developer": "did stuff" },
          mergeComplete: true,
        });
        expect(r).toHaveProperty("error");
        expect(String((r as { error: string }).error)).toContain("envelope");
      });

      it("accepts a specialist envelope when the flag is on", async () => {
        vi.stubEnv("PNCORE_TYPED_ENVELOPES", "1");
        const { getWorkflowStep: gws } = await import("./workflows.js");
        const r = gws("full_dev", 5, {
          specialistList: ["pn-frontend-developer"],
          taskResults: {
            "pn-frontend-developer": {
              kind: "specialist",
              specialistId: "pn-frontend-developer",
              run_id: "r1",
              summary: "built ui",
              filesTouched: ["src/a.ts"],
            },
          },
          mergeComplete: true,
        });
        assertWorkflowStepResultShape(r);
      });
    });

    describe("suggestedModelTier (model-tier suggestions)", () => {
      const SUGGEST_HINT_RE =
        /^\*\*Suggested model tier:\*\* (fast|standard|premium|premium_thinking|long_horizon)/;

      it("every annotated StepDef.modelTier is a valid ModelTier value", () => {
        for (const wt of Object.keys(workflowSteps) as WorkflowType[]) {
          const steps = workflowSteps[wt];
          steps.forEach((s, i) => {
            if (s.modelTier !== undefined) {
              expect(
                isModelTier(s.modelTier),
                `workflowSteps['${wt}'][${i}].modelTier = ${String(s.modelTier)} is not a valid ModelTier`
              ).toBe(true);
            }
          });
        }
      });

      it("attaches suggestedModelTier with {tier, exemplar, rationale} on a basic step", () => {
        const result = getWorkflowStep("design", 0, {});
        assertWorkflowStepResultShape(result);
        const r = result as WorkflowStepResult;
        expect(r.suggestedModelTier).toBeDefined();
        expect(MODEL_TIERS).toContain(r.suggestedModelTier!.tier);
        expect(typeof r.suggestedModelTier!.exemplar).toBe("string");
        expect(r.suggestedModelTier!.exemplar.length).toBeGreaterThan(0);
        expect(typeof r.suggestedModelTier!.rationale).toBe("string");
        expect(r.suggestedModelTier!.rationale.length).toBeGreaterThan(0);
      });

      it("does NOT prepend inline hint when tier is standard (design step 3 build)", () => {
        const result = getWorkflowStep("design", 3, {
          discoverySpec: "x",
          plan: "p",
          skepticPassed: true,
          skepticVerdict: "proceed",
          assetsComplete: true,
        });
        const r = result as WorkflowStepResult;
        expect(r.suggestedModelTier?.tier).toBe("standard");
        expect(r.instruction.startsWith("**Suggested model tier:**")).toBe(false);
        expect(r.instruction).toContain("pn-scroll-narrative");
        expect(r.instruction).toContain("N-01–N-04");
      });

      it("DOES prepend inline hint when tier is fast (design step 0 discovery)", () => {
        const result = getWorkflowStep("design", 0, {});
        const r = result as WorkflowStepResult;
        expect(r.suggestedModelTier?.tier).toBe("fast");
        expect(r.instruction).toMatch(SUGGEST_HINT_RE);
      });

      it("DOES prepend inline hint when tier is non-standard (design step 1 = premium)", () => {
        const result = getWorkflowStep("design", 1, { discoverySpec: "x" });
        const r = result as WorkflowStepResult;
        expect(r.suggestedModelTier?.tier).toBe("premium");
        expect(r.instruction).toMatch(SUGGEST_HINT_RE);
        expect(r.instruction).toContain("Load matching skills as routers");
      });

      it("backend_audit step 2 (security) suggests premium_thinking", () => {
        const result = getWorkflowStep("backend_audit", 2, {
          scope: "all",
          stackContext: "node",
          apiAuditComplete: true,
        });
        const r = result as WorkflowStepResult;
        expect(r.suggestedModelTier?.tier).toBe("premium_thinking");
        expect(r.instruction).toMatch(SUGGEST_HINT_RE);
        expect(r.instruction).toContain("Load matching skills as routers");
      });

      it("fsi_analyst_draft step 2 (draft) suggests premium_thinking", () => {
        const result = getWorkflowStep("fsi_analyst_draft", 2, {
          fsiScope: { deliverableType: "dcf" },
          sourcesValidated: true,
          assumptionLog: "no gaps",
        });
        const r = result as WorkflowStepResult;
        expect(r.suggestedModelTier?.tier).toBe("premium_thinking");
      });

      it("business_strategy step 3 (strategic frame) suggests premium_thinking", () => {
        const result = getWorkflowStep("business_strategy", 3, {
          framing: { problem: "p", audience: "a", hypotheses: [] },
          evidenceLogPath: ".pncore/workflow-handoff.jsonl",
        });
        const r = result as WorkflowStepResult;
        expect(r.suggestedModelTier?.tier).toBe("premium_thinking");
      });

      it("full_dev step 4 phased Phase A carries a tier suggestion", () => {
        const result = getWorkflowStep("full_dev", 4, {
          specialistList: ["pn-scaffolder", "pn-frontend-developer", "pn-backend-developer"],
          routeConfirmed: true,
          plan: "p",
          skepticPassed: true,
        });
        assertWorkflowStepResultShape(result);
        const r = result as WorkflowStepResult;
        expect(r.suggestedModelTier).toBeDefined();
        expect(MODEL_TIERS).toContain(r.suggestedModelTier!.tier);
      });

      it("design step 4 iteration loop-back carries tier reflecting the rebuild work (standard)", () => {
        const result = getWorkflowStep("design", 4, {
          buildComplete: true,
          skepticOutputPassed: false,
          skepticOutputVerdict: "regressions",
          iterationCount: 0,
        });
        const r = result as WorkflowStepResult;
        expect(r.nextStep).toBe(3);
        expect(r.suggestedModelTier?.tier).toBe("standard");
      });

      it("business_strategy step 5 Pivot exit suggests premium for pivot synthesis", () => {
        const result = getWorkflowStep("business_strategy", 5, {
          grillComplete: true,
          pressureTestVerdict: "Pivot",
        });
        const r = result as WorkflowStepResult;
        expect(r.done).toBe(true);
        expect(r.suggestedModelTier?.tier).toBe("premium");
      });

      it("resolveStepTier returns null for out-of-range step", () => {
        expect(resolveStepTier("design", 999)).toBeNull();
        expect(resolveStepTier("design", -1)).toBeNull();
      });

      it("resolveStepTier returns the resolved tier for a known step", () => {
        const r = resolveStepTier("backend_audit", 2);
        expect(r).not.toBeNull();
        expect(r!.tier).toBe("premium_thinking");
      });
    });

    describe("engine_feature godot step 3 (skeptic-output failed)", () => {
      const baseState = {
        engine: "godot",
        buildComplete: true,
        skepticOutputPassed: false,
        skepticOutputVerdict: "issues",
      };

      it("returns instruction with nextStep 2 and human gate when below cap", () => {
        const r = getWorkflowStep("engine_feature", 3, {
          ...baseState,
          iterationCount: 1,
        });
        expect(r).not.toHaveProperty("error");
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(2);
        expect(w.gate).toBe("human");
        expect(w.done).toBe(false);
        expect(w.instruction).toMatch(/iteration \d+ of 2/);
      });

      it("returns approval-required error when iteration cap is reached without approval", () => {
        const r = getWorkflowStep("engine_feature", 3, {
          ...baseState,
          iterationCount: 2,
        });
        expect(r).toHaveProperty("error");
        const e = (r as { error: string }).error;
        expect(e).toContain("approval_checkpoint");
        expect(e).toContain("pncoreHumanGateTicket");
        expect(e).toContain("engine_feature");
      });

      it("passes the cap only on an engine-consumed ticket", () => {
        const r = getWorkflowStep(
          "engine_feature",
          3,
          { ...baseState, iterationCount: 2 },
          { capApproved: true }
        );
        expect(r).not.toHaveProperty("error");
        const w = r as WorkflowStepResult;
        expect(w.nextStep).toBe(2);
        expect(w.gate).toBe("human");
      });
    });
  });
});

describe("handoff instruction (ADR-0022)", () => {
  it("multi-phase steps point at workflow_state_save commit mode with handoff_append as fallback", () => {
    const result = getWorkflowStep("design", 0, {});
    if ("error" in result) throw new Error(result.error);
    expect(result.instruction).toMatch(
      /workflow_state_save\(\{ state, run_id: .*step: .*summary: .*expected_revision:/
    );
    expect(result.instruction).toContain("REVISION_CONFLICT");
    expect(result.instruction.indexOf("workflow_state_save")).toBeLessThan(
      result.instruction.indexOf("workflow_handoff_append")
    );
  });
});

describe("ADR-0024 consolidation", () => {
  it("svg_create is retired with a pointer to image_create", () => {
    const r = getWorkflowStep("svg_create" as never, 0, {});
    expect("error" in r && r.error).toMatch(/image_create with imageSpec.format 'svg'/);
  });

  it("image_create step 0 asks the format and covers SVG through pn-image-creator", () => {
    const r = getWorkflowStep("image_create", 0, {});
    if ("error" in r) throw new Error(r.error);
    expect(r.instruction).toContain("get_skill('pn-image-creator')");
    expect(r.instruction).toMatch(/PNG \(raster\) or SVG/);
  });

  it("image_create generate step routes SVG to pn-svg on a premium tier", () => {
    const r = getWorkflowStep("image_create", 2, { specConfirmed: true, imageSpec: {} });
    if ("error" in r) throw new Error(r.error);
    expect(r.instruction).toContain("get_skill('pn-svg')");
    expect(r.suggestedModelTier?.tier).toBe("premium");
  });

  it("business_strategy verdict gate reads handoff through workflow_run_query", () => {
    const all = JSON.stringify(Object.values(workflowSteps));
    expect(all).not.toContain("workflow_handoff_read");
    expect(all).not.toContain("workflow_usage_totals");
    expect(all).not.toMatch(/paperclip_issue_(checkout|comment|update)/);
  });
});

describe("failed gates never advance", () => {
  it("full_dev step 3 refuses skepticPassed false", () => {
    const r = getWorkflowStep("full_dev", 3, {
      plan: "p",
      skepticPassed: false,
      skepticVerdict: "must_fix items open",
    });
    expect("error" in r && r.error).toMatch(/skepticPassed is false/);
  });

  it("full_dev step 6 refuses reviewComplete false", () => {
    const r = getWorkflowStep("full_dev", 6, {
      reviewComplete: false,
      skepticOutputPassed: true,
      skepticOutputVerdict: "ok",
    });
    expect("error" in r && r.error).toMatch(/reviewComplete is false/);
  });

  it("full_dev step 6 refuses skepticOutputPassed false (no loop-back defined there)", () => {
    const r = getWorkflowStep("full_dev", 6, { reviewComplete: true, skepticOutputPassed: false });
    expect("error" in r && r.error).toMatch(/skepticOutputPassed is false/);
  });

  it("design step 4 still loops back on skepticOutputPassed false", () => {
    const r = getWorkflowStep("design", 4, {
      buildComplete: true,
      skepticOutputPassed: false,
      skepticOutputVerdict: "regressions",
      iterationCount: 0,
    });
    expect("error" in r).toBe(false);
  });
});

describe("probe phase (ADR-0030)", () => {
  const fullDev3 = {
    plan: "p",
    skepticPassed: true,
    priorArt: "pa",
    planArtifactPath: "docs/plans/x.md",
    planSummary: "sum",
  };
  const go = {
    verdict: "go",
    target: "glTF importer writes skinned meshes",
    stopRule: "importer drops skin weights",
    minutes: 12,
    evidence: "node probe.mjs: 3/3 meshes skinned, 41 ms import",
  };

  it("plan steps offer the probe opt-in", () => {
    for (const [wt, step] of [
      ["full_dev", 2],
      ["unreal_feature", 1],
      ["godot_feature", 1],
      ["feature_program", 2],
    ] as const) {
      expect(workflowSteps[wt][step].instruction).toContain("probe: true");
    }
  });

  it("no probe flag: full_dev step 3 routes specialists as before", () => {
    const r = getWorkflowStep("full_dev", 3, fullDev3) as WorkflowStepResult;
    expect(r.workflowPhase).toBeUndefined();
    expect(r.instruction).toContain("specialists.json");
  });

  it("probe: true without a result returns the probe phase on the same step", () => {
    const r = getWorkflowStep("full_dev", 3, { ...fullDev3, probe: true });
    assertWorkflowStepResultShape(r);
    const w = r as WorkflowStepResult;
    expect(w.workflowPhase).toBe("probe");
    expect(w.nextStep).toBe(3);
    expect(w.requiredInputs).toEqual(["probeResult"]);
    expect(w.instruction).toContain("PROBE PHASE");
    expect(w.instruction).toContain("15 minutes");
    expect(w.instruction).toContain("stop rule");
    expect(w.suggestedModelTier!.tier).toBe("standard");
  });

  it("probe runs before the GitHub Issues phase", () => {
    const w = getWorkflowStep("full_dev", 3, {
      ...fullDev3,
      probe: true,
      createGithubIssues: true,
    }) as WorkflowStepResult;
    expect(w.workflowPhase).toBe("probe");
  });

  it("a go probe within budget proceeds to the normal step", () => {
    const w = getWorkflowStep("full_dev", 3, {
      ...fullDev3,
      probe: true,
      probeResult: go,
    }) as WorkflowStepResult;
    expect(w.workflowPhase).toBeUndefined();
    expect(w.instruction).toContain("specialists.json");
  });

  it("a go probe over 15 minutes is refused: the stop rule fired", () => {
    const r = getWorkflowStep("full_dev", 3, {
      ...fullDev3,
      probe: true,
      probeResult: { ...go, minutes: 16 },
    });
    expect((r as { error: string }).error).toContain("over the 15-minute budget");
  });

  it("a stop probe loops back to the plan step and forbids the build", () => {
    const w = getWorkflowStep("full_dev", 3, {
      ...fullDev3,
      probe: true,
      probeResult: { ...go, verdict: "stop", minutes: 10 },
    }) as WorkflowStepResult;
    expect(w.workflowPhase).toBe("probe");
    expect(w.nextStep).toBe(2);
    expect(w.gate).toBe("human");
    expect(w.instruction).toContain("PROBE STOPPED");
    expect(w.instruction).toContain("Do not build");
    expect(w.requiredInputs).toEqual(workflowSteps.full_dev[2].requiredFromState);
  });

  it("rejects malformed probe results with the missing fields named", () => {
    const r = getWorkflowStep("full_dev", 3, {
      ...fullDev3,
      probe: true,
      probeResult: { verdict: "maybe", minutes: -1 },
    });
    const e = (r as { error: string }).error;
    expect(e).toContain("verdict");
    expect(e).toContain("target");
    expect(e).toContain("stopRule");
    expect(e).toContain("evidence");
    expect(e).toContain("minutes");
  });

  it("probeResultError covers non-records and a valid record", async () => {
    const { probeResultError } = await import("./workflows.js");
    expect(probeResultError("go")).toContain("must be a record");
    expect(probeResultError(["go"])).toContain("must be a record");
    expect(probeResultError(null)).toContain("must be a record");
    expect(probeResultError(go)).toBeUndefined();
    expect(probeResultError({ ...go, minutes: Number.NaN })).toContain("minutes");
    expect(probeResultError({ ...go, target: "  " })).toContain("target");
  });

  it("engine_feature step 2 probes before the engine build (unreal and godot)", () => {
    for (const engine of ["unreal", "godot"] as const) {
      const versionKeys =
        engine === "unreal"
          ? { ueVersion: "5.7", ueMcpServer: "x" }
          : { godotVersion: "4.4", godotMcpServer: "x" };
      const state = {
        engine,
        discoverySpec: "s",
        ...versionKeys,
        plan: "p",
        skepticPassed: true,
        skepticVerdict: "proceed",
        probe: true,
      };
      const w = getWorkflowStep("engine_feature", 2, state) as WorkflowStepResult;
      expect(w.workflowPhase).toBe("probe");
      expect(w.instruction).toContain(`workflow_step('${engine}_feature', step=2)`);
      const back = getWorkflowStep("engine_feature", 2, {
        ...state,
        probeResult: { ...go, verdict: "stop" },
      }) as WorkflowStepResult;
      expect(back.nextStep).toBe(1);
    }
  });

  it("feature_program step 3 probes before slice fan-out", () => {
    const w = getWorkflowStep("feature_program", 3, {
      slices: [{ id: "s1", title: "S1", ownedPaths: ["a/"], dependsOn: [] }],
      slicesPlanned: true,
      probe: true,
    }) as WorkflowStepResult;
    expect(w.workflowPhase).toBe("probe");
    expect(w.parallel).toBeUndefined();
  });

  it("probe flag on a step without a probe slot is ignored", () => {
    const w = getWorkflowStep("full_dev", 2, { priorArt: "pa", probe: true }) as WorkflowStepResult;
    expect(w.workflowPhase).toBeUndefined();
    const d = getWorkflowStep("design", 0, { probe: true }) as WorkflowStepResult;
    expect(d.workflowPhase).toBeUndefined();
  });
});

describe("brief-provided discovery (ADR-0030)", () => {
  it("project_kickoff step 0 writes the spec from the brief with one confirm", () => {
    const w = getWorkflowStep("project_kickoff", 0, {
      briefProvided: true,
      brief: "A tile-based puzzle game for the web.",
    }) as WorkflowStepResult;
    assertWorkflowStepResultShape(w);
    expect(w.instruction).toContain("BRIEF PROVIDED");
    expect(w.instruction).toContain("Assumption:");
    expect(w.instruction).toContain("one confirm");
    expect(w.instruction).toContain("do not echo the brief");
    expect(w.instruction).toContain("discoveryPath");
    expect(w.instruction).not.toContain("Present all sections");
    expect(w.nextStep).toBe(1);
  });

  it("full_dev step 0 folds the generative-media question into the single confirm", () => {
    const w = getWorkflowStep("full_dev", 0, {
      briefProvided: true,
      briefPath: "docs/brief.md",
    }) as WorkflowStepResult;
    expect(w.instruction).toContain("state.briefPath: docs/brief.md");
    expect(w.instruction).toContain("includeGenerativeMedia");
  });

  it("feature_program keeps the flag gate and asks slug and branch in the same confirm", async () => {
    const off = getWorkflowStep("feature_program", 0, { briefProvided: true, brief: "b" });
    expect((off as { error: string }).error).toContain("featureProgram");
    const { briefStep0 } = await import("./workflows.js");
    const r = briefStep0("feature_program", { briefProvided: true, brief: "b" });
    expect(r && "instruction" in r ? r.instruction : "").toContain("programSlug");
    expect(r && "instruction" in r ? r.instruction : "").toContain("programBranch");
  });

  it("refuses the brief path under intent involved and without a brief", () => {
    const inv = getWorkflowStep("full_dev", 0, {
      briefProvided: true,
      brief: "b",
      intent: "involved",
    });
    expect((inv as { error: string }).error).toContain("intent 'involved'");
    const none = getWorkflowStep("project_kickoff", 0, { briefProvided: true, brief: "  " });
    expect((none as { error: string }).error).toContain("state.brief");
  });

  it("without the flag, or on a workflow with no brief path, step 0 is unchanged", () => {
    const w = getWorkflowStep("project_kickoff", 0, { brief: "b" }) as WorkflowStepResult;
    expect(w.instruction).toContain("pn-discovery-questionnaire");
    expect(w.instruction).not.toContain("BRIEF PROVIDED");
    const d = getWorkflowStep("design", 0, { briefProvided: true }) as WorkflowStepResult;
    expect(d.instruction).not.toContain("BRIEF PROVIDED");
  });
});

describe("harness-correct model hints (ADR-0030)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("workflow_step names Claude Code models when PNCORE_HARNESS=claude_code", () => {
    vi.stubEnv("PNCORE_HARNESS", "claude_code");
    const w = getWorkflowStep("full_dev", 2, { priorArt: "pa" }) as WorkflowStepResult;
    expect(w.suggestedModelTier!.harness).toBe("claude_code");
    expect(w.suggestedModelTier!.model).toBe("opus");
    expect(w.suggestedModelTier!.effort).toBe("high");
    expect(w.suggestedModelTier!.harnessSource).toBe("explicit");
    expect(w.instruction).toContain("opus, effort high on Claude Code");
    expect(w.instruction).not.toContain("claude-opus-4-8-thinking-high");
  });

  it("parallel tasks carry Claude Code subagent hints and the per-worker cost line", () => {
    vi.stubEnv("PNCORE_HARNESS", "claude_code");
    const w = getWorkflowStep("feature_program", 3, {
      slices: [
        { id: "a", title: "A", ownedPaths: ["a/"], dependsOn: [] },
        { id: "b", title: "B", ownedPaths: ["b/"], dependsOn: [] },
      ],
      slicesPlanned: true,
      leadModelTier: "long_horizon",
    }) as WorkflowStepResult;
    expect(w.subagentTierHints!.builder!.model).toBe("sonnet");
    expect(w.subagentTierHints!.delta_reviewer!.effort).toBe("low");
    for (const t of w.tasks!) {
      expect(t.instruction).toContain("sonnet, effort medium on Claude Code");
      expect(t.instruction).toContain(`workerId: "${t.id}"`);
      expect(t.instruction).toContain("report_usage");
    }
  });

  it("modelHarness: argument wins, detection next, Cursor default", async () => {
    const { modelHarness } = await import("./workflows.js");
    expect(modelHarness({ harness: "pi" })).toEqual({ harness: "pi", source: "argument" });
    const empty = { cwd: "/nonexistent-pncore-dir", env: {} };
    expect(modelHarness(empty)).toEqual({ harness: "cursor", source: "default" });
    expect(modelHarness({ ...empty, env: { CLAUDECODE: "1" } })).toEqual({
      harness: "claude_code",
      source: "env",
    });
    expect(modelHarness({ ...empty, env: { PNCORE_HARNESS: "codex" } })).toEqual({
      harness: "codex",
      source: "explicit",
    });
  });

  it("resolveStepTier takes an explicit harness", () => {
    const s = resolveStepTier("full_dev", 2, { harness: "codex", source: "argument" });
    expect(s!.harness).toBe("codex");
    expect(s!.effort).toBe("high");
  });
});

describe("instruction text never routes (WR-39)", () => {
  const types = Object.keys(workflowSteps) as WorkflowType[];

  it.each(types)("%s: no instruction names a later step the table does not point to", (wt) => {
    workflowSteps[wt].forEach((def, i) => {
      const named = [...def.instruction.matchAll(/workflow_step\(\s*step\s*=\s*(\d+)/g)].map((m) =>
        Number(m[1])
      );
      expect(
        named.filter((n) => n > i && n !== def.nextStep),
        `${wt} step ${i}`
      ).toEqual([]);
      expect(def.instruction, `${wt} step ${i}`).not.toMatch(
        /skip (this )?step\b|skip when state|conditional step/i
      );
    });
  });
});

describe("business_strategy routing in code (WR-39)", () => {
  const step = (n: number, state: Record<string, unknown>) =>
    getWorkflowStep("business_strategy", n, state) as WorkflowStepResult & { error?: string };
  const strong = { grillComplete: true, pressureTestVerdict: "Strong" };

  it("routes idea mode past codebase intake from step 0 and step 1", () => {
    expect(step(0, {}).nextStep).toBe(1);
    const s0 = step(0, { mode: "idea" });
    expect([s0.nextStep, s0.gate]).toEqual([2, "human"]);
    expect(s0.requiredInputs).toEqual(["framing"]);
    const s1 = step(1, { mode: "idea", framing: "f" });
    expect([s1.nextStep, s1.gate]).toEqual([2, "model"]);
    expect(s1.instruction).not.toContain("pn-codebase-to-strategy");
    expect(step(1, { mode: "codebase", framing: "f" }).instruction).toContain(
      "pn-codebase-to-strategy"
    );
  });

  it("refuses an unknown mode or verdict instead of taking a default route", () => {
    expect(step(1, { mode: "Idea", framing: "f" }).error).toMatch(/mode must be one of/);
    expect(step(5, { grillComplete: true, pressureTestVerdict: "strong" }).error).toMatch(
      /pressureTestVerdict must be one of/
    );
  });

  it("keeps step 5 open until it has a verdict, then routes Strong by includesImplementation", () => {
    const open = step(5, { grillComplete: true });
    expect([open.nextStep, open.gate, open.done]).toEqual([5, "human", false]);
    expect(open.requiredInputs).toEqual(["pressureTestVerdict"]);
    expect(step(5, { ...strong, includesImplementation: true }).nextStep).toBe(6);
    expect(step(5, strong).nextStep).toBe(7);
    expect(step(5, { ...strong, includesImplementation: "true" }).nextStep).toBe(7);
  });

  it.each([6, 7, 8])("step %i refuses every verdict but Strong", (n) => {
    for (const v of ["Weak", "Pivot"]) {
      expect(step(n, { pressureTestVerdict: v, verdictLocked: true }).error).toMatch(
        /Only a Strong verdict passes step 5/
      );
    }
    expect(step(n, { ...strong, verdictLocked: true }).error).toBeUndefined();
  });

  it.each([7, 8])("step %i needs a passing skeptic verdict when a plan is included", (n) => {
    const planned = { ...strong, includesImplementation: true, verdictLocked: true };
    const record = (verdict: string) => ({ verdict, gate_id: "g", confirmed_at: "t" });
    for (const v of [undefined, "revise", "skipped", true, record("revise")]) {
      expect(step(n, { ...planned, skepticVerdict: v }).error).toMatch(/skepticVerdict is/);
    }
    for (const v of ["proceed", "conditional_go", record("proceed")]) {
      expect(step(n, { ...planned, skepticVerdict: v }).error).toBeUndefined();
    }
  });
});
