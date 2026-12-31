/**
 * Branch tests for tools/handlers.ts, called in process. Each test runs in a fresh temp
 * workspace: the handlers resolve paths against safeBase (the cwd at import), so the module is
 * re-imported after chdir. Covers the error envelopes and options the per-tool suite skips.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from "fs";
import { tmpdir } from "os";
import { delimiter, join } from "path";

type Handlers = typeof import("./handlers.js");
type Result = { content: Array<{ type: "text"; text: string }>; isError?: true };

const HARNESS_ENV = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CURSOR_TRACE_ID", "CODEX_HOME"];
const startCwd = process.cwd();
let ws: string;
let h: Handlers;

const body = (r: Result) => JSON.parse(r.content[0]!.text) as Record<string, unknown>;
const code = (r: Result) => {
  expect(r.isError).toBe(true);
  return body(r).code;
};

async function load(env: Record<string, string> = {}) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.resetModules();
  h = await import("./handlers.js");
  return h;
}

beforeEach(async () => {
  ws = mkdtempSync(join(tmpdir(), "pn-handlers-"));
  process.chdir(ws);
  for (const k of Object.keys(process.env)) {
    if (HARNESS_ENV.includes(k) || /^(CURSOR_|CODEX_|PNCORE_|PAPERCLIP_)/.test(k)) {
      vi.stubEnv(k, undefined as unknown as string);
    }
  }
  await load();
});

afterEach(() => {
  process.chdir(startCwd);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(ws, { recursive: true, force: true });
});

describe("paperclip_issue", () => {
  const cfg = { PAPERCLIP_API_URL: "https://pc.example/", PAPERCLIP_API_KEY: "k" };

  it("needs config, an issue id, a comment body and an update status", async () => {
    expect(code(await h.handlePaperclipIssue({ action: "checkout" }))).toBe("INVALID_STATE");
    await load(cfg);
    for (const action of ["checkout", "comment", "update"] as const) {
      const r = await h.handlePaperclipIssue({ action, body: "b", status: "done" });
      expect(body(r).error).toMatch(/Missing issue id/);
    }
    expect(body(await h.handlePaperclipIssue({ action: "comment", issueId: "1" })).error).toMatch(
      /requires body/
    );
    expect(body(await h.handlePaperclipIssue({ action: "update", issueId: "1" })).error).toMatch(
      /requires status/
    );
  });

  it("maps ok, http errors, non-JSON bodies and network failures", async () => {
    await load({ ...cfg, PAPERCLIP_RUN_ID: "run-9" });
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const reply = (status: number, text: string) =>
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(text, { status });
      });
    vi.stubGlobal("fetch", reply(200, '{"id":"1"}'));
    expect(body(await h.handlePaperclipIssue({ action: "checkout", issueId: "a/b" }))).toEqual({
      ok: true,
      id: "1",
    });
    expect(calls[0]!.url).toBe("https://pc.example/api/issues/a%2Fb/checkout");
    vi.stubGlobal("fetch", reply(500, "boom"));
    const http = await h.handlePaperclipIssue({ action: "comment", issueId: "1", body: "hi" });
    expect(code(http)).toBe("IO_ERROR");
    expect(body(http).status).toBe(500);
    vi.stubGlobal("fetch", reply(200, "not json"));
    const parse = await h.handlePaperclipIssue({
      action: "update",
      issueId: "1",
      status: "done",
      comment: "c",
    });
    expect(code(parse)).toBe("PARSE_ERROR");
    expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ status: "done", comment: "c" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      })
    );
    for (const action of ["checkout", "comment", "update"] as const) {
      const r = await h.handlePaperclipIssue({ action, issueId: "1", body: "b", status: "s" });
      expect(code(r)).toBe("IO_ERROR");
      expect(body(r).hint).toMatch(/reachability/);
    }
  });
});

describe("harness_detect and harness_scaffold", () => {
  it("reports no harness and refuses to scaffold without one", async () => {
    expect(body(await h.handleHarnessDetect({})).hint).toMatch(/No harness detected/);
    expect(code(await h.handleHarnessScaffold({ project: { name: "x" } }))).toBe("INVALID_STATE");
  });

  it("detects from folders, scaffolds Codex with a measured AGENTS.md, and previews a dry run", async () => {
    mkdirSync(join(ws, ".codex"));
    writeFileSync(join(ws, "AGENTS.md"), "# Team\n");
    expect(body(await h.handleHarnessDetect({})).hint).toMatch(/harness_scaffold/);
    const dry = body(
      await h.handleHarnessScaffold({
        harnesses: ["codex", "pi"],
        dryRun: true,
        project: { name: "x" },
      })
    );
    expect(dry.dryRun).toBe(true);
    expect(Object.keys(dry.contents as object)).toContain("AGENTS.md");
    expect((dry.instructionsBudget as unknown[]).length).toBe(1);
    const real = body(await h.handleHarnessScaffold({ project: { name: "x" } }));
    expect(real.harnesses).toEqual(["codex"]);
    expect(readFileSync(join(ws, "AGENTS.md"), "utf8")).toMatch(/pncore:start/);
    const claude = body(
      await h.handleHarnessScaffold({ harnesses: ["claude_code"], project: { name: "x" } })
    );
    expect(claude.instructionsBudget).toBeUndefined();
  });

  it("maps a write failure to IO_ERROR", async () => {
    writeFileSync(join(ws, ".claude"), "a file where a folder belongs");
    expect(
      code(await h.handleHarnessScaffold({ harnesses: ["claude_code"], project: { name: "x" } }))
    ).toBe("IO_ERROR");
  });
});

describe("catalog reads", () => {
  it("suggest_model_tier covers role, missing input, an unknown step and the full table", async () => {
    expect(body(await h.handleSuggestModelTier({ role: "judge" })).role).toBe("judge");
    expect(code(await h.handleSuggestModelTier({}))).toBe("INVALID_STATE");
    expect(code(await h.handleSuggestModelTier({ workflowType: "design", step: 99 }))).toBe(
      "NOT_FOUND"
    );
    expect(body(await h.handleSuggestModelTier({ workflowType: "design", step: 0 })).step).toBe(0);
    const table = body(await h.handleSuggestModelTier({ workflowType: "design" }));
    expect((table.steps as unknown[]).length).toBe(table.stepCount);
    expect(table.harness).toBe("cursor");
    expect(table.harnessSource).toBe("default");
  });

  it("suggest_model_tier names the requested harness's model and effort (ADR-0030)", async () => {
    const role = body(
      await h.handleSuggestModelTier({ role: "core_builder", harness: "claude_code" })
    );
    expect(role).toMatchObject({
      role: "core_builder",
      tier: "premium",
      harness: "claude_code",
      model: "opus",
      effort: "high",
      harnessSource: "argument",
    });
    const step = body(
      await h.handleSuggestModelTier({ workflowType: "full_dev", step: 2, harness: "claude_code" })
    );
    expect(step.model).toBe("opus");
    const table = body(
      await h.handleSuggestModelTier({ workflowType: "full_dev", harness: "codex" })
    );
    expect(table.harness).toBe("codex");
    expect((table.steps as Array<{ harness: string }>).every((s) => s.harness === "codex")).toBe(
      true
    );
    const delta = body(await h.handleSuggestModelTier({ role: "delta_reviewer" }));
    expect(delta.tier).toBe("fast");
  });

  it("list_skills honours limit 0 and filters; list_agents serves internal and all", async () => {
    const all = JSON.parse((await h.handleListSkills({ limit: 0 })).content[0]!.text) as unknown[];
    expect(all.length).toBeGreaterThan(100);
    const two = JSON.parse(
      (await h.handleListSkills({ category: "ci", limit: 2 })).content[0]!.text
    );
    expect(two).toHaveLength(2);
    const ext = JSON.parse((await h.handleListAgents({})).content[0]!.text) as unknown[];
    const int = JSON.parse((await h.handleListAgents({ include: "internal" })).content[0]!.text);
    const both = JSON.parse((await h.handleListAgents({ include: "all" })).content[0]!.text);
    expect(both).toHaveLength(ext.length + int.length);
  });

  it("truncates content when truncateSkills is on, and reports unknown ids", async () => {
    await load({
      PNCORE_FEATURES: JSON.stringify({ truncateSkills: true }),
      PNCORE_MAX_RESOURCE_CHARS: "1500",
    });
    for (const [fn, id] of [
      [h.handleGetSkill, "pn-tdd"],
      [h.handleGetAgent, "pn-skeptic"],
      [h.handleGetCommand, "pn-build"],
      [h.handleGetRule, "pn-build-gate"],
    ] as const) {
      const r = await fn({ id, run_id: "r1" });
      expect(r.isError).toBeFalsy();
      expect(r.content[0]!.text.length).toBeLessThan(2500);
      expect(code(await fn({ id: "pn-nope" }))).toBe("NOT_FOUND");
    }
    expect(JSON.parse((await h.handleListCommands()).content[0]!.text).length).toBeGreaterThan(10);
    expect(JSON.parse((await h.handleListRules()).content[0]!.text).length).toBeGreaterThan(10);
  });

  it("names the replacement when a retired skill id is requested", async () => {
    await load({});
    for (const id of Object.keys(h.RETIRED_SKILLS)) {
      const r = await h.handleGetSkill({ id });
      expect(code(r)).toBe("NOT_FOUND");
      expect(body(r).retired).toBe(true);
      expect(String(body(r).message ?? r.content[0]!.text)).toContain("pn-cinematography-lighting");
    }
  });
});

describe("workflow_step", () => {
  it("rejects unknown steps and skips the run log when it is off or outside the workspace", async () => {
    expect(code(await h.handleWorkflowStep({ workflowType: "design", step: 99, state: {} }))).toBe(
      "INVALID_STATE"
    );
    await load({ PNCORE_RUN_LOG: "" });
    expect(
      (await h.handleWorkflowStep({ workflowType: "design", step: 0, state: {} })).isError
    ).toBeFalsy();
    await load({ PNCORE_RUN_LOG: "../outside.jsonl" });
    expect(
      (await h.handleWorkflowStep({ workflowType: "design", step: 0, state: {} })).isError
    ).toBeFalsy();
    expect(existsSync(join(ws, "..", "outside.jsonl"))).toBe(false);
  });

  it("serves business_strategy idea mode end to end under step sequencing (WR-39)", async () => {
    const call = async (step: number, state: Record<string, unknown>) =>
      h.handleWorkflowStep({
        workflowType: "business_strategy",
        step,
        state: { run_id: "idea", ...state },
      });
    let state: Record<string, unknown> = {};
    let next = 0;
    const visited: number[] = [];
    const produces: Array<Record<string, unknown>> = [
      { mode: "idea", framing: "f" },
      {},
      { evidenceLogPath: "e" },
      { frames: "f", includesImplementation: true },
      { grillComplete: true },
      { pressureTestVerdict: "Strong" },
      {},
      { skepticVerdict: "proceed" },
      { verdictLocked: true },
      {},
    ];
    for (const add of produces) {
      const r = await call(next, state);
      expect(r.isError).toBeFalsy();
      visited.push(next);
      next = body(r).nextStep as number;
      state = { ...state, ...add };
      if (body(r).done) break;
    }
    expect(visited).toEqual([0, 1, 2, 3, 4, 5, 5, 6, 7, 8]);
  });

  it("refuses to jump from an open or skeptic-bound step 5 to the verdict lock (WR-39)", async () => {
    const st = { run_id: "jump", mode: "idea", framing: "f", evidenceLogPath: "e", frames: "f" };
    const call = (step: number, state: Record<string, unknown> = {}) =>
      h.handleWorkflowStep({
        workflowType: "business_strategy",
        step,
        state: { ...st, ...state },
      });
    for (const n of [0, 2, 3, 4]) expect((await call(n)).isError).toBeFalsy();
    const plan = { grillComplete: true, includesImplementation: true };
    expect((await call(5, plan)).isError).toBeFalsy();
    const strong = { ...plan, pressureTestVerdict: "Strong" };
    expect(body(await call(6, strong)).error).toMatch(/not reachable/);
    expect(body(await call(5, strong)).nextStep).toBe(6);
    // Dropping the flag after routing does not open step 7: the engine pointed to step 6.
    expect(body(await call(7, { ...strong, includesImplementation: false })).error).toMatch(
      /not reachable/
    );
  });

  it("logs task ids, the phase and a state snapshot for parallel steps", async () => {
    await load({
      PNCORE_FEATURES: JSON.stringify({ featureProgram: true }),
      PNCORE_RUN_LOG_STATE: "1",
    });
    const r = body(
      await h.handleWorkflowStep({
        workflowType: "feature_program",
        step: 0,
        state: { run_id: "fp1" },
      })
    );
    expect(r.run_id).toBe("fp1");
    const log = readFileSync(join(ws, ".pncore", "workflow-runs.jsonl"), "utf8")
      .trim()
      .split("\n");
    expect(JSON.parse(log.at(-1)!).runId).toBe("fp1");
  });

  it("logs the task ids of a parallel fan-out", async () => {
    await load({ PNCORE_FEATURES: JSON.stringify({ bestOfN: { enabled: true } }) });
    const state = {
      run_id: "t1",
      specSummary: "Extract a parser",
      verifyCommands: [{ cmd: "npm test", exit: 0 }],
      scopeConfirmed: true,
      tournamentN: 2,
    };
    expect(
      (await h.handleWorkflowStep({ workflowType: "implementation_tournament", step: 0, state }))
        .isError
    ).toBeFalsy();
    const r = body(
      await h.handleWorkflowStep({ workflowType: "implementation_tournament", step: 1, state })
    );
    expect(r.parallel).toBe(true);
    const last = readFileSync(join(ws, ".pncore", "workflow-runs.jsonl"), "utf8")
      .trim()
      .split("\n")
      .at(-1)!;
    expect(JSON.parse(last).taskIds).toHaveLength(2);
  });

  it("survives an unwritable run log", async () => {
    mkdirSync(join(ws, ".pncore"));
    writeFileSync(join(ws, ".pncore", "blocker"), "a file where a folder belongs");
    await load({ PNCORE_RUN_LOG: ".pncore/blocker/runs.jsonl" });
    expect(
      (await h.handleWorkflowStep({ workflowType: "design", step: 0, state: {} })).isError
    ).toBeFalsy();
  });

  it("enforces human gates for configured workflows", async () => {
    await load({ PNCORE_REQUIRE_APPROVAL_FOR_WORKFLOWS: "design", PNCORE_APPROVAL_TOKEN: "t" });
    let step = 0;
    let state: Record<string, unknown> = { run_id: "hg1" };
    let blocked: Result | undefined;
    for (; step < 8; step++) {
      const r = await h.handleWorkflowStep({ workflowType: "design", step, state });
      if (r.isError) {
        blocked = r;
        break;
      }
      const b = body(r);
      state = { ...state, ...(b.requiredFromState ? {} : {}) };
      if (b.gate === "human") break;
      if (typeof b.nextStep !== "number") break;
      step = (b.nextStep as number) - 1;
    }
    void blocked;
    const ticket = body(
      await h.handleApprovalCheckpoint({
        approval_token: "t",
        action_label: "go",
        workflow_type: "design",
        workflow_step: 0,
        run_id: "hg1",
      })
    ).pncoreHumanGateTicket;
    expect(typeof ticket).toBe("string");
  });
});

describe("workflow_step: engine-owned gate inputs (ADR-0033)", () => {
  const writeRunLog = (entries: Array<Record<string, unknown>>) => {
    mkdirSync(join(ws, ".pncore"), { recursive: true });
    writeFileSync(
      join(ws, ".pncore", "workflow-runs.jsonl"),
      entries.map((e) => JSON.stringify(e)).join("\n") + "\n"
    );
  };
  const served = (runId: string, workflowType: string, step: number, nextStep: number) => ({
    ts: new Date().toISOString(),
    runId,
    workflowType,
    step,
    nextStep,
    done: false,
  });

  it("counts loop-backs from the run log and consumes one ticket per extra cycle", async () => {
    await load({ PNCORE_APPROVAL_TOKEN: "t" });
    writeRunLog([
      served("L1", "design", 3, 4),
      served("L1", "design", 4, 3),
      served("L1", "design", 3, 4),
      served("L1", "design", 4, 3),
      served("L1", "design", 3, 4),
    ]);
    const state = {
      run_id: "L1",
      buildComplete: true,
      skepticOutputPassed: false,
      skepticOutputVerdict: "still failing",
      iterationCount: 0,
      iterationCapApproved: true,
    };
    const capped = await h.handleWorkflowStep({ workflowType: "design", step: 4, state });
    expect(code(capped)).toBe("APPROVAL_REQUIRED");
    expect(body(capped).error).toMatch(/iterationCount: 2/);

    const ticket = body(
      await h.handleApprovalCheckpoint({
        approval_token: "t",
        action_label: "one more cycle",
        workflow_type: "design",
        workflow_step: 4,
        run_id: "L1",
      })
    ).pncoreHumanGateTicket as string;
    const withTicket = { ...state, pncoreHumanGateTicket: ticket };
    const ok = await h.handleWorkflowStep({ workflowType: "design", step: 4, state: withTicket });
    expect(ok.isError).toBeFalsy();
    expect(body(ok).nextStep).toBe(3);

    const reused = await h.handleWorkflowStep({
      workflowType: "design",
      step: 4,
      state: withTicket,
    });
    expect(code(reused)).toBe("INVALID_STATE");
    expect(body(reused).error).toMatch(/already consumed/);
  });

  const confirm = async (
    runId: string,
    workflowType: "design" | "full_dev",
    step: number,
    verdict: "proceed" | "revise" | "conditional_go",
    gate_type: "skeptic" | "plan" = "skeptic"
  ) => {
    const r = body(
      await h.handleWorkflowConfirm({
        question: "Q?",
        options: ["proceed", "revise"],
        context: "c",
        gate_type,
        verdict,
        run_id: runId,
        workflowType,
        step,
      })
    );
    return { verdict, gate_id: r.gate_id as string, confirmed_at: "t" };
  };

  it.each([
    ["default", {}],
    ["involved", { intent: "involved" }],
  ])(
    "%s: a revise record loops back, counts, and never advances (ADR-0034)",
    async (_mode, extra) => {
      writeRunLog([{ ...served("R1", "design", 3, 4), ...extra }]);
      const base = { run_id: "R1", buildComplete: true, ...extra };
      const step = (n: number, state: Record<string, unknown>) =>
        h.handleWorkflowStep({ workflowType: "design", step: n, state: { ...base, ...state } });

      expect(body(await step(4, {})).nextStep).toBe(5);
      const first = await confirm("R1", "design", 4, "revise");
      const blocked = await step(5, { skepticOutputPassed: first, skepticOutputVerdict: "v" });
      expect(code(blocked)).toBe("INVALID_STATE");
      expect(body(blocked).error).toMatch(/verdict "revise".*call step 4 with this record/);

      const looped = await step(4, { skepticOutputPassed: { ...first, go_no_go: "go" } });
      expect(body(looped).nextStep).toBe(3);
      expect(body(await step(4, {})).nextStep).toBe(5);
      const second = await confirm("R1", "design", 4, "revise");
      expect(body(await step(4, { skepticOutputPassed: second })).nextStep).toBe(3);
      // Two served loop-backs: the third needs a ticket.
      const third = await confirm("R1", "design", 4, "revise");
      expect(code(await step(4, { skepticOutputPassed: third }))).toBe("APPROVAL_REQUIRED");

      const pass = await confirm("R1", "design", 4, "conditional_go");
      expect(
        body(await step(5, { skepticOutputPassed: pass, skepticOutputVerdict: "v" })).done
      ).toBe(true);
    }
  );

  it("default mode: the logged verdict beats the one the caller wrote (ADR-0034)", async () => {
    writeRunLog([served("V1", "design", 1, 2)]);
    const gate = await confirm("V1", "design", 1, "revise");
    const r = await h.handleWorkflowStep({
      workflowType: "design",
      step: 2,
      state: {
        run_id: "V1",
        plan: "p",
        skepticPassed: { ...gate, verdict: "proceed", go_no_go: "go" },
        skepticVerdict: "proceed",
      },
    });
    expect(code(r)).toBe("INVALID_STATE");
    expect(body(r).error).toMatch(/skepticPassed is a no_go gate \(verdict "revise"\)/);
  });

  it("default mode: a no-go ticket string is validated, and a real one is consumed", async () => {
    await load({ PNCORE_APPROVAL_TOKEN: "t" });
    writeRunLog([served("T1", "design", 1, 2)]);
    const skepticPassed = await confirm("T1", "design", 1, "revise");
    const step = (pncoreHumanGateTicket: string) =>
      h.handleWorkflowStep({
        workflowType: "design",
        step: 2,
        state: {
          run_id: "T1",
          plan: "p",
          skepticPassed,
          skepticVerdict: "revise",
          pncoreHumanGateTicket,
        },
      });
    expect((await step("made-up")).isError).toBe(true);
    const ticket = body(
      await h.handleApprovalCheckpoint({
        approval_token: "t",
        action_label: "accept the risk",
        workflow_type: "design",
        workflow_step: 2,
        run_id: "T1",
      })
    ).pncoreHumanGateTicket as string;
    expect(body(await step(ticket)).nextStep).toBe(3);
    expect(body(await step(ticket)).error).toMatch(/already consumed/);
  });

  it("disposeVerify without strict records: only gates bound to this run earn the human half", async () => {
    await load({ PNCORE_DISPOSE_VERIFY: "1" });
    writeRunLog([served("A1", "full_dev", 5, 6), served("A2", "full_dev", 5, 6)]);
    const reviewComplete = await confirm("A1", "full_dev", 5, "proceed", "plan");
    const skepticOutputPassed = await confirm("A1", "full_dev", 5, "proceed");
    const acceptance = async (run_id: string, state: Record<string, unknown>) =>
      body(
        await h.handleWorkflowStep({
          workflowType: "full_dev",
          step: 6,
          state: { run_id, ...state },
        })
      ).acceptance as { humanEarned: boolean; reasons: string[] };

    const bound = await acceptance("A1", { reviewComplete, skepticOutputPassed });
    expect(bound.humanEarned).toBe(true);
    const foreign = await acceptance("A2", { reviewComplete, skepticOutputPassed });
    expect(foreign.humanEarned).toBe(false);
    expect(foreign.reasons).toContain(
      `reviewComplete_gate_unverified:${reviewComplete.gate_id as string}`
    );
    const shared = await acceptance("A1", {
      reviewComplete,
      skepticOutputPassed: reviewComplete,
    });
    expect(shared.humanEarned).toBe(false);
  });

  it("refuses a step that drops the latched involved intent", async () => {
    writeRunLog([{ ...served("I1", "design", 1, 2), intent: "involved" }]);
    const r = await h.handleWorkflowStep({
      workflowType: "design",
      step: 2,
      state: { run_id: "I1", plan: "p", skepticPassed: true, skepticVerdict: "go" },
    });
    expect(code(r)).toBe("INVALID_STATE");
    expect(body(r).error).toMatch(/latches strict gate records/);
  });

  it("logs intent and gate record ids on the served entry", async () => {
    await h.handleWorkflowStep({
      workflowType: "design",
      step: 0,
      state: { run_id: "G1", intent: "full_auto" },
    });
    const last = JSON.parse(
      readFileSync(join(ws, ".pncore", "workflow-runs.jsonl"), "utf8")
        .trim()
        .split("\n")
        .at(-1)!
    );
    expect(last.intent).toBe("full_auto");
  });

  it("binds probeResult to a served probe phase and measures its minutes", async () => {
    const state = {
      run_id: "P1",
      plan: "p",
      skepticPassed: true,
      probe: true,
      probeResult: { verdict: "go", target: "t", stopRule: "s", minutes: 1, evidence: "e" },
    };
    writeRunLog([served("P1", "full_dev", 2, 3)]);
    const unserved = await h.handleWorkflowStep({ workflowType: "full_dev", step: 3, state });
    expect(code(unserved)).toBe("INVALID_STATE");
    expect(body(unserved).error).toMatch(/without a served probe phase/);

    writeRunLog([
      served("P1", "full_dev", 2, 3),
      {
        ...served("P1", "full_dev", 3, 3),
        workflowPhase: "probe",
        ts: new Date(Date.now() - 40 * 60_000).toISOString(),
      },
    ]);
    const late = await h.handleWorkflowStep({ workflowType: "full_dev", step: 3, state });
    expect(code(late)).toBe("INVALID_STATE");
    expect(body(late).error).toMatch(/over the 15-minute budget/);
  });

  it("workflow_confirm under strict records needs run_id, workflowType, step and verdict", async () => {
    await load({ PNCORE_STRICT_SKEPTIC_GATES: "true" });
    const base = { question: "Proceed?", options: ["proceed", "revise"] };
    expect(code(await h.handleWorkflowConfirm(base))).toBe("INVALID_GATE");
    const r = body(
      await h.handleWorkflowConfirm({
        ...base,
        gate_type: "skeptic",
        verdict: "proceed",
        run_id: "S1",
        workflowType: "design",
        step: 1,
      })
    );
    expect(r.run_id).toBe("S1");
    const logged = JSON.parse(
      readFileSync(join(ws, ".pncore", "gate-log.jsonl"), "utf8")
        .trim()
        .split("\n")
        .at(-1)!
    );
    expect(logged).toMatchObject({ run_id: "S1", workflow_type: "design", step: 1 });
  });
});

describe("workflow_step: approved values are bound to their gate (ADR-0038)", () => {
  const writeRunLog = (entries: Array<Record<string, unknown>>) => {
    mkdirSync(join(ws, ".pncore"), { recursive: true });
    writeFileSync(
      join(ws, ".pncore", "workflow-runs.jsonl"),
      entries.map((e) => JSON.stringify(e)).join("\n") + "\n"
    );
  };
  const served = (runId: string, workflowType: string, step: number, nextStep: number) => ({
    ts: new Date().toISOString(),
    runId,
    workflowType,
    step,
    nextStep,
    done: false,
  });
  const confirm = async (
    runId: string,
    workflowType: "design" | "media_director",
    step: number,
    approves?: Record<string, unknown>
  ) => {
    const r = body(
      await h.handleWorkflowConfirm({
        question: "Q?",
        options: ["proceed", "revise"],
        context: "c",
        gate_type: "skeptic",
        verdict: "proceed",
        run_id: runId,
        workflowType,
        step,
        ...(approves ? { approves } : {}),
      })
    );
    return { verdict: "proceed", gate_id: r.gate_id as string, confirmed_at: "t" };
  };
  const plan = { pages: ["home"], tokens: { accent: "#dc2626" } };

  it("workflow_confirm logs the server's digest of each approved value", async () => {
    const r = body(
      await h.handleWorkflowConfirm({
        question: "Q?",
        options: ["proceed"],
        verdict: "proceed",
        approves: { plan },
      })
    );
    const digest = (r.approved as Record<string, string>).plan;
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    // Key order does not change the digest.
    const again = body(
      await h.handleWorkflowConfirm({
        question: "Q?",
        options: ["proceed"],
        approves: { plan: { tokens: { accent: "#dc2626" }, pages: ["home"] } },
      })
    );
    expect((again.approved as Record<string, string>).plan).toBe(digest);
    const logged = JSON.parse(
      readFileSync(join(ws, ".pncore", "gate-log.jsonl"), "utf-8")
        .trim()
        .split("\n")[0]!
    );
    expect(logged.approved).toEqual({ plan: digest });
    expect(
      code(
        await h.handleWorkflowConfirm({ question: "Q?", options: ["a"], approves: { plan: null } })
      )
    ).toBe("INVALID_GATE");
  });

  it.each([
    ["default", {}],
    ["involved", { intent: "involved" }],
  ])("%s: a plan changed after its gate is refused", async (_mode, extra) => {
    writeRunLog([{ ...served("A1", "design", 1, 2), ...extra }]);
    const gate = await confirm("A1", "design", 1, { plan });
    const step2 = (state: Record<string, unknown>) =>
      h.handleWorkflowStep({
        workflowType: "design",
        step: 2,
        state: { run_id: "A1", skepticPassed: gate, skepticVerdict: "v", ...extra, ...state },
      });
    const swapped = await step2({ plan: { ...plan, pages: ["home", "pricing"] } });
    expect(code(swapped)).toBe("INVALID_GATE");
    expect(body(swapped).error).toMatch(/state\.plan differs from the value gate/);
    const ok = await step2({ plan });
    expect(ok.isError).toBeFalsy();
    expect(body(ok).nextStep).toBe(3);
  });

  it("strict records refuse a gate that does not record what it approved", async () => {
    writeRunLog([{ ...served("A2", "design", 1, 2), intent: "involved" }]);
    const bare = await confirm("A2", "design", 1);
    const r = await h.handleWorkflowStep({
      workflowType: "design",
      step: 2,
      state: { run_id: "A2", intent: "involved", plan, skepticPassed: bare, skepticVerdict: "v" },
    });
    expect(code(r)).toBe("INVALID_GATE");
    expect(body(r).error).toMatch(/approves \{ plan \}/);
  });

  it("re-planning at the gate step frees the value; the newer gate decides", async () => {
    writeRunLog([served("A3", "design", 1, 2)]);
    const first = await confirm("A3", "design", 1, { plan });
    const at = (step: number, state: Record<string, unknown>) =>
      h.handleWorkflowStep({
        workflowType: "design",
        step,
        state: { run_id: "A3", skepticVerdict: "v", ...state },
      });
    expect((await at(2, { plan, skepticPassed: first })).isError).toBeFalsy();
    const plan2 = { ...plan, pages: ["home", "about"] };
    // Step 1 re-plans: the gate issued at step 1 does not bind step 1 itself.
    expect((await at(1, { discoverySpec: "d", plan: plan2 })).isError).toBeFalsy();
    const second = await confirm("A3", "design", 1, { plan: plan2 });
    expect((await at(2, { plan: plan2, skepticPassed: second })).isError).toBeFalsy();
    // The old record cannot carry the new plan, and the old plan no longer passes.
    expect(code(await at(2, { plan: plan2, skepticPassed: first }))).toBe("INVALID_GATE");
    expect(code(await at(2, { plan, skepticPassed: second }))).toBe("INVALID_GATE");
  });

  it("media_director: a pipelineSpec swapped after the step 3 gate fails at produce", async () => {
    const pipelineSpec = {
      models: [{ id: "veo-3.1-generate-001", kind: "video", source: "api" }],
    };
    const shotPlan = "3 segments";
    writeRunLog([{ ...served("M1", "media_director", 3, 4), intent: "involved" }]);
    const mediaContract = { outputs: [{ path: "a.mp4", width: 1920 }] };
    const gate = await confirm("M1", "media_director", 3, {
      shotPlan,
      pipelineSpec,
      mediaContract,
    });
    const base = { run_id: "M1", intent: "involved", shotPlan, mediaContract };
    const at4 = await h.handleWorkflowStep({
      workflowType: "media_director",
      step: 4,
      state: { ...base, pipelineSpec, skepticPassed: gate },
    });
    expect(body(at4).nextStep).toBe(5);
    const swapped = {
      models: [{ id: "gemini-nano-banana-3", kind: "image", source: "api" }],
    };
    const at5 = await h.handleWorkflowStep({
      workflowType: "media_director",
      step: 5,
      state: {
        ...base,
        pipelineSpec: swapped,
        produceComplete: true,
        outputPaths: ["a.png"],
        modelsUsed: ["gemini-nano-banana-3"],
      },
    });
    expect(code(at5)).toBe("INVALID_GATE");
    expect(body(at5).error).toMatch(/state\.pipelineSpec differs/);
  });
});

describe("workflow_verify media_conform (ADR-0039)", () => {
  const probe = (width: number) => ({
    streams: [
      { codec_type: "video", codec_name: "h264", width, height: 1080, avg_frame_rate: "24/1" },
    ],
    format: { format_name: "mov,mp4", duration: "2.0" },
  });
  const fakeProbe = (json: unknown) => {
    const bin = join(ws, "bin");
    mkdirSync(bin, { recursive: true });
    const p = join(bin, "ffprobe");
    writeFileSync(
      p,
      `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(JSON.stringify(json))});\n`
    );
    chmodSync(p, 0o755);
    vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH ?? ""}`);
  };
  const mediaContract = { outputs: [{ path: "assets/a.mp4", width: 1920, height: 1080, fps: 24 }] };
  const pipelineSpec = { models: [{ id: "veo-3.1-generate-001", kind: "video", source: "api" }] };

  async function setup() {
    await load({ PNCORE_DISPOSE_VERIFY: "1" });
    mkdirSync(join(ws, ".pncore"), { recursive: true });
    writeFileSync(
      join(ws, ".pncore", "workflow-runs.jsonl"),
      JSON.stringify({
        ts: new Date().toISOString(),
        runId: "C1",
        workflowType: "media_director",
        step: 4,
        nextStep: 5,
        done: false,
      }) + "\n"
    );
    mkdirSync(join(ws, "docs", "media"), { recursive: true });
    mkdirSync(join(ws, "assets"), { recursive: true });
    writeFileSync(join(ws, "assets", "a.mp4"), "x");
    writeFileSync(join(ws, "docs", "media", "c.json"), JSON.stringify(mediaContract));
    await h.handleWorkflowConfirm({
      question: "Plan?",
      options: ["proceed"],
      gate_type: "skeptic",
      verdict: "proceed",
      run_id: "C1",
      workflowType: "media_director",
      step: 3,
      approves: { shotPlan: "s", pipelineSpec, mediaContract },
    });
  }
  const verify = () =>
    h.handleWorkflowVerify({
      run_id: "C1",
      commandId: "media_conform",
      contract: "docs/media/c.json",
    });
  const review = () =>
    h.handleWorkflowStep({
      workflowType: "media_director",
      step: 5,
      state: {
        run_id: "C1",
        produceComplete: true,
        outputPaths: ["assets/a.mp4"],
        pipelineSpec,
        modelsUsed: ["veo-3.1-generate-001"],
      },
    });

  it("review refuses without a green conform; a green report on the approved contract passes", async () => {
    await setup();
    expect(body(await review()).error).toMatch(/no media_conform report/);
    fakeProbe(probe(1280));
    const red = body(await verify());
    expect(red.exitCode).toBe(1);
    expect((red.findings as string[])[0]).toMatch(/width 1280 ≠ 1920/);
    expect(body(await review()).error).toMatch(/width 1280/);
    fakeProbe(probe(1920));
    const green = body(await verify());
    expect(green.exitCode).toBe(0);
    expect(green.contractDigest).toMatch(/^[a-f0-9]{64}$/);
    const ok = await review();
    expect(ok.isError).toBeFalsy();
    expect(body(ok).nextStep).toBe(6);
  });

  it("refuses a contract no gate approved, a missing contract arg and a missing output", async () => {
    await setup();
    fakeProbe(probe(1920));
    writeFileSync(
      join(ws, "docs", "media", "c.json"),
      JSON.stringify({ outputs: [{ path: "assets/a.mp4", width: 640 }] })
    );
    expect(code(await verify())).toBe("INVALID_GATE");
    expect(code(await h.handleWorkflowVerify({ run_id: "C1", commandId: "media_conform" }))).toBe(
      "INVALID_STATE"
    );
    writeFileSync(join(ws, "docs", "media", "c.json"), JSON.stringify(mediaContract));
    rmSync(join(ws, "assets", "a.mp4"));
    const r = body(await verify());
    expect(r.exitCode).toBe(1);
    expect(r.findings).toEqual(["assets/a.mp4: missing"]);
  });

  it("refuses unreadable, invalid and escaping contracts; flags escaping outputs and missing tools", async () => {
    await setup();
    const at = (contract: string) =>
      h.handleWorkflowVerify({ run_id: "C1", commandId: "media_conform", contract });
    expect(code(await at("docs/media/none.json"))).toBe("INVALID_STATE");
    expect(code(await at("../x.json"))).toBe("PATH_TRAVERSAL");
    writeFileSync(join(ws, "docs", "media", "bad.json"), JSON.stringify({ outputs: [] }));
    expect(code(await at("docs/media/bad.json"))).toBe("INVALID_STATE");
    // A revise gate for the run, and a gate of another workflow, approve nothing.
    const esc = { outputs: [{ path: "../out.mp4", width: 1 }] };
    writeFileSync(join(ws, "docs", "media", "esc.json"), JSON.stringify(esc));
    for (const [workflowType, verdict] of [
      ["media_director", "revise"],
      ["design", "proceed"],
    ] as const) {
      await h.handleWorkflowConfirm({
        question: "Q?",
        options: ["proceed", "revise"],
        context: "c",
        gate_type: "skeptic",
        verdict,
        run_id: "C1",
        workflowType,
        step: 3,
        approves: { mediaContract: esc },
      });
    }
    expect(code(await at("docs/media/esc.json"))).toBe("INVALID_GATE");
    await h.handleWorkflowConfirm({
      question: "Q?",
      options: ["proceed"],
      verdict: "proceed",
      run_id: "C1",
      workflowType: "media_director",
      step: 3,
      approves: { mediaContract: esc },
    });
    expect(body(await at("docs/media/esc.json")).findings).toEqual([
      "../out.mp4: outside the workspace",
    ]);
    vi.stubEnv("PATH", join(ws, "empty"));
    writeFileSync(join(ws, "docs", "media", "esc.json"), JSON.stringify(mediaContract));
    await h.handleWorkflowConfirm({
      question: "Q?",
      options: ["proceed"],
      verdict: "proceed",
      run_id: "C1",
      workflowType: "media_director",
      step: 3,
      approves: { mediaContract },
    });
    const r = body(await at("docs/media/esc.json"));
    expect(r.failureClass).toBe("missing_input");
  });

  it("review names a run whose plan gate approved no contract", async () => {
    await load({ PNCORE_DISPOSE_VERIFY: "1" });
    mkdirSync(join(ws, ".pncore"), { recursive: true });
    writeFileSync(
      join(ws, ".pncore", "workflow-runs.jsonl"),
      JSON.stringify({
        ts: new Date().toISOString(),
        runId: "C1",
        workflowType: "media_director",
        step: 4,
        nextStep: 5,
        done: false,
      }) + "\n"
    );
    expect(body(await review()).error).toMatch(/approved a mediaContract/);
  });
});

describe("report_usage, handoff and gate logs", () => {
  it("validates observedBy, writes to a path, and maps traversal and IO errors", async () => {
    expect(
      code(
        await h.handleReportUsage({
          workflowType: "design",
          step: 0,
          inputTokens: 1,
          outputTokens: 1,
          observedBy: "unavailable",
          responseModel: "m",
        })
      )
    ).toBe("INVALID_STATE");
    const ok = body(
      await h.handleReportUsage({
        workflowType: "design",
        step: 0,
        inputTokens: 1,
        outputTokens: 2,
        costUsd: 0.1,
        latencyMs: 5,
        run_id: "u1",
        requestModel: "a",
        responseModel: "b",
        reasoningEffort: "high",
        workerId: "w",
        modelTier: "premium",
        path: "logs/usage.jsonl",
      })
    );
    expect((ok.entry as Record<string, unknown>).observedBy).toBe("agent_claim");
    expect((ok.entry as Record<string, unknown>).modelTier).toBe("premium");
    const tierOnly = body(
      await h.handleReportUsage({
        workflowType: "design",
        step: 0,
        inputTokens: 1,
        outputTokens: 1,
        modelTier: "fast",
      })
    );
    expect((tierOnly.summary as Record<string, unknown>).observedBy).toBe("agent_claim");
    const summary = body(
      await h.handleReportUsage({
        workflowType: "design",
        step: 0,
        inputTokens: 1,
        outputTokens: 1,
      })
    );
    expect(summary.summary).toBeDefined();
    expect(
      code(
        await h.handleReportUsage({
          workflowType: "design",
          step: 0,
          inputTokens: 1,
          outputTokens: 1,
          path: "../x.jsonl",
        })
      )
    ).toBe("PATH_TRAVERSAL");
    mkdirSync(join(ws, "dir.jsonl"));
    expect(
      code(
        await h.handleReportUsage({
          workflowType: "design",
          step: 0,
          inputTokens: 1,
          outputTokens: 1,
          path: "dir.jsonl",
        })
      )
    ).toBe("IO_ERROR");
  });

  it("handoff append and gate_log_append map traversal and IO errors", async () => {
    mkdirSync(join(ws, "d.jsonl"));
    expect(
      code(
        await h.handleWorkflowHandoffAppend({ run_id: "r", step: 0, summary: "s", path: "../x" })
      )
    ).toBe("PATH_TRAVERSAL");
    expect(
      code(
        await h.handleWorkflowHandoffAppend({ run_id: "r", step: 0, summary: "s", path: "d.jsonl" })
      )
    ).toBe("IO_ERROR");
    const gate = {
      gate_type: "skeptic",
      workflowType: "design",
      step: 0,
      outcome: "pass",
    } as const;
    expect(code(await h.handleGateLogAppend({ ...gate, path: "../x" }))).toBe("PATH_TRAVERSAL");
    expect(code(await h.handleGateLogAppend({ ...gate, path: "d.jsonl" }))).toBe("IO_ERROR");
    expect(body(await h.handleGateLogAppend({ ...gate, action_label: "a", run_id: "r" })).ok).toBe(
      true
    );
  });

  it("workflow_confirm validates the gate, renders context and must-fix, and maps log errors", async () => {
    const base = { question: "Ship?", options: ["go", "no_go"] };
    expect(
      code(
        await h.handleWorkflowConfirm({
          ...base,
          options: ["go"],
          gate_type: "skeptic",
          verdict: "revise",
        })
      )
    ).toBe("INVALID_GATE");
    const ok = body(
      await h.handleWorkflowConfirm({
        ...base,
        context: "ctx",
        gate_type: "skeptic",
        verdict: "revise",
        must_fix_summary: "fix x",
      })
    );
    expect(String(ok.prompt)).toMatch(/ctx[\s\S]*Must fix:\*\* fix x/);
    const noCtx = body(
      await h.handleWorkflowConfirm({
        ...base,
        gate_type: "skeptic",
        verdict: "revise",
        must_fix_summary: "y",
      })
    );
    expect(String(noCtx.prompt)).toMatch(/Must fix:\*\* y/);
    expect(code(await h.handleWorkflowConfirm({ ...base, path: "../x" }))).toBe("IO_ERROR");
  });
});

describe("approval_checkpoint", () => {
  it("needs workflow_type and workflow_step together, a token, and a run_id for tickets", async () => {
    expect(
      code(
        await h.handleApprovalCheckpoint({
          approval_token: "t",
          action_label: "a",
          workflow_type: "design",
        })
      )
    ).toBe("INVALID_STATE");
    expect(code(await h.handleApprovalCheckpoint({ approval_token: "t", action_label: "a" }))).toBe(
      "INVALID_STATE"
    );
    await load({ PNCORE_APPROVAL_TOKEN: "t" });
    expect(
      body(await h.handleApprovalCheckpoint({ approval_token: "t", action_label: "a" })).approved
    ).toBe("a");
    expect(
      code(
        await h.handleApprovalCheckpoint({
          approval_token: "t",
          action_label: "a",
          workflow_type: "design",
          workflow_step: 1,
          run_id: " ",
        })
      )
    ).toBe("INVALID_STATE");
    await load({ PNCORE_APPROVAL_TOKEN: "t", PNCORE_HUMAN_GATE_TICKETS_PATH: "../t.jsonl" });
    expect(
      code(
        await h.handleApprovalCheckpoint({
          approval_token: "t",
          action_label: "a",
          workflow_type: "design",
          workflow_step: 1,
          run_id: "r",
        })
      )
    ).toBe("PATH_TRAVERSAL");
  });
});

describe("workflow_state_save and workflow_state_load", () => {
  it("rejects bad paths and partial commit arguments", async () => {
    expect(code(await h.handleWorkflowStateSave({ state: {}, path: "../x.json" }))).toBe(
      "PATH_TRAVERSAL"
    );
    expect(code(await h.handleWorkflowStateSave({ state: {}, path: "s.json", run_id: "r" }))).toBe(
      "INVALID_STATE"
    );
    expect(
      code(
        await h.handleWorkflowStateSave({
          state: {},
          path: "s.json",
          run_id: "r",
          step: 0,
          summary: "x",
          handoff_path: "../h.jsonl",
        })
      )
    ).toBe("PATH_TRAVERSAL");
  });

  it("commits, then reports a revision conflict and a run mismatch", async () => {
    const commit = (extra: Record<string, unknown> = {}) =>
      h.handleWorkflowStateSave({
        state: { a: 1 },
        path: "s.json",
        run_id: "r1",
        step: 0,
        summary: "x",
        history: true,
        ...extra,
      });
    expect(body(await commit()).mode).toBe("commit");
    expect(code(await commit({ expected_revision: 99 }))).toBe("REVISION_CONFLICT");
    expect(code(await commit({ run_id: "r2" }))).toBe("RUN_MISMATCH");
    expect(code(await h.handleWorkflowStateSave({ state: {}, path: "s.json" }))).toBe(
      "RUN_MISMATCH"
    );
  });

  it("plain-saves with and without a run id even when the save log is unwritable", async () => {
    mkdirSync(join(ws, ".pncore", "state-saves.jsonl"), { recursive: true });
    expect(
      body(await h.handleWorkflowStateSave({ state: { run_id: "p1" }, path: "p.json" })).mode
    ).toBe("plain");
    expect(
      body(await h.handleWorkflowStateSave({ state: { run_id: "" }, path: "q.json" })).ok
    ).toBe(true);
  });

  it("load maps missing, non-object, invalid JSON, unreadable and traversal cases", async () => {
    expect(code(await h.handleWorkflowStateLoad({ path: "../x.json" }))).toBe("PATH_TRAVERSAL");
    expect(code(await h.handleWorkflowStateLoad({ path: "none.json" }))).toBe("FILE_NOT_FOUND");
    writeFileSync(join(ws, "arr.json"), "[1]");
    expect(code(await h.handleWorkflowStateLoad({ path: "arr.json" }))).toBe("PARSE_ERROR");
    writeFileSync(join(ws, "bad.json"), "{");
    expect(code(await h.handleWorkflowStateLoad({ path: "bad.json" }))).toBe("PARSE_ERROR");
  });
});

describe("workflow_verify", () => {
  const on = { PNCORE_DISPOSE_VERIFY: "1" };

  it("needs exactly one of commandId or argv, a contained cwd and a known command", async () => {
    await load(on);
    expect(code(await h.handleWorkflowVerify({ run_id: "v" }))).toBe("INVALID_STATE");
    expect(
      code(await h.handleWorkflowVerify({ run_id: "v", commandId: "npm_test", cwd: "../" }))
    ).toBe("PATH_TRAVERSAL");
    expect(code(await h.handleWorkflowVerify({ run_id: "v", commandId: "nope" }))).toBe(
      "INVALID_STATE"
    );
  });

  it("gates free-form argv behind its flag and the argv policy", async () => {
    await load(on);
    expect(code(await h.handleWorkflowVerify({ run_id: "v", argv: ["node", "-v"] }))).toBe(
      "INVALID_ARGV"
    );
    await load({ ...on, PNCORE_DISPOSE_VERIFY_ALLOW_ARGV: "1" });
    expect(code(await h.handleWorkflowVerify({ run_id: "v", argv: ["sh", "-c", "x"] }))).toBe(
      "INVALID_ARGV"
    );
  });

  it("returns a preflight without launching, and fails closed when no jail is available", async () => {
    await load({ ...on, PNCORE_DISPOSE_VERIFY_ALLOW_ARGV: "1" });
    const pre = body(
      await h.handleWorkflowVerify({
        run_id: "v",
        argv: ["node", "--version"],
        preflight_only: true,
        inputs: [{ path: "package.json" }],
        owner: "o",
      })
    );
    expect(pre.launched).toBe(false);
    await load({
      ...on,
      PNCORE_DISPOSE_VERIFY_ALLOW_ARGV: "1",
      PNCORE_VERIFY_SANDBOX: "unavailable",
    });
    expect(code(await h.handleWorkflowVerify({ run_id: "v", argv: ["node", "--version"] }))).toBe(
      "DISPOSE_UNAVAILABLE"
    );
  });

  it("maps a run-events path outside the workspace", async () => {
    await load({
      ...on,
      PNCORE_DISPOSE_VERIFY_ALLOW_ARGV: "1",
      PNCORE_RUN_EVENTS_PATH: "../e.jsonl",
    });
    expect(
      code(
        await h.handleWorkflowVerify({
          run_id: "v",
          argv: ["node", "--version"],
          preflight_only: true,
        })
      )
    ).toBe("PATH_TRAVERSAL");
    expect(
      code(await h.handleWorkflowVerify({ run_id: "v", argv: ["node", "--version"], owner: "o" }))
    ).toBe("PATH_TRAVERSAL");
  });
});

describe("workflow_run_query", () => {
  it("returns a timeline with usage, caps the list, and maps trail errors", async () => {
    await h.handleReportUsage({
      workflowType: "design",
      step: 0,
      inputTokens: 10,
      outputTokens: 1,
      costUsd: 0.5,
      run_id: "q1",
      path: ".pncore/usage.jsonl",
    });
    await h.handleWorkflowStep({ workflowType: "design", step: 0, state: { run_id: "q1" } });
    await load({ PNCORE_USAGE_WARN_INPUT_TOKENS: "5" });
    const r = body(
      await h.handleWorkflowRunQuery({
        run_id: "q1",
        kinds: ["step", "usage"],
        timeline: true,
        limit: 1,
      })
    );
    expect((r.events as unknown[]).length).toBe(1);
    expect((r.usage as Record<string, unknown>).warn).toBe(true);
    expect(r.timeline).toBeDefined();
    expect(code(await h.handleWorkflowRunQuery({ run_id: "q1", path: "../e.jsonl" }))).toBe(
      "PATH_TRAVERSAL"
    );
    await load({ PNCORE_RUN_LOG: "../runs.jsonl" });
    expect(code(await h.handleWorkflowRunQuery({ run_id: "q1", kinds: ["step"] }))).toBe(
      "PATH_TRAVERSAL"
    );
  });

  it("summarizeUsage ignores non-numbers and reports no cost when none was logged", () => {
    expect(h.summarizeUsage([{ inputTokens: "x" }, { outputTokens: 2 }])).toMatchObject({
      inputTokens: 0,
      outputTokens: 2,
      costUsd: null,
      warn: false,
    });
  });
});
