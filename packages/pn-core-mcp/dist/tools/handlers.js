import { appendFileSync, mkdirSync, existsSync, readFileSync } from "fs";
import { reservedTrailError } from "../trail-guard.js";
import { dirname, join } from "path";
import { noGoTicketRequired } from "../skeptic-gate-state.js";
import { approvalBindingError, approvalDigest, approvedDigests } from "../approval-digest.js";
import { CONFORM_OUTPUT_CAP, measureOutput, parseMediaContract } from "../media-conform.js";
import { gateRecordIds, gateRecordProblems, gateRecordProvenanceError, intentLatchError, probeBinding, readGateEntries, readServedSteps, servedLoopBacks, stepSequenceError, withLoggedVerdicts, } from "../step-sequence.js";
import { listSkills, getSkill, listAgents, listInternalAgents, getAgent, listCommands, getCommand, listRules, getRule, } from "../content.js";
import { getWorkflowStep, isCapReached, loopsBackOnFailedOutput, modelHarness, PROBE_STEPS, PUBLIC_WORKFLOW_TYPES, resolveStepTier, workflowSteps, } from "../workflows.js";
import { resolveRoleTier } from "../model-tiers.js";
import { loadPaperclipConfig, resolvePaperclipIssueId, parsePaperclipResponse, } from "../paperclip.js";
import { evaluateApprovalCheckpoint } from "../approval-checkpoint.js";
import { issueHumanGateTicket, validateAndConsumeHumanGateTicket, workflowRequiresHumanGateApproval, } from "../human-gate-tickets.js";
import { resolveWorkflowRunId } from "../run-id.js";
import { parseRunLog, runLogStateEnabled, snapshotStateForLog } from "../trajectory.js";
import { agentsMdCapBytes, packProjectContext } from "../context-budget.js";
import { beginStepSpan, buildRunTimeline, readTrail, roundMs, trailPaths, } from "../run-spans.js";
import { truncateResourceBody } from "../resource-truncate.js";
import { disposeVerifyAllowArgvEnabled, disposeVerifyEnabled, loadFeatures, strictSkepticGatesEnabled, } from "../features.js";
import { resolveCatalogArgv } from "../verify-catalog.js";
import { VerifyPolicyError, assertSafeArgv, resolveSandboxBackend, sandboxLabel, spawnFailureResult, spawnVerify, } from "../verify-sandbox.js";
import { appendRunEvent, classifyVerify, gatePassed, newAttestationId, readAllVerifyReports, readRunEvents, } from "../verify-attest.js";
import { sameTree, treeSubjects } from "../tree-subject.js";
import { buildPreflightEvent } from "../verify-preflight.js";
import { recordStateSave, resolveStatePath } from "../state-path.js";
import { appendHandoffLine, commitArgsError, commitCheckpoint, saveStatePlain, splitState, } from "../checkpoint.js";
import { appendWorkflowGateLog, createWorkflowGateLogEntry, validateWorkflowConfirmGate, } from "../workflow-gate-log.js";
import { buildProjectContextPacket } from "../project-context.js";
import { HARNESS_IDS, HARNESS_LAYOUTS, applyScaffoldPlan, buildScaffoldPlan, detectHarness, instructionsBudgetFor, layoutTable, upsertManagedBlock, } from "../harness.js";
import { MCP_VERSION, appendSkillLoadLog, defaultGateLogPath, defaultHandoffPath, defaultHumanGateTicketsPath, getContentMaxChars, mcpError, requiredHumanGateWorkflows, resolveSafePath, safeBase, textContent, debug, } from "./tool-runtime.js";
function paperclipNotConfigured() {
    return mcpError("INVALID_STATE", "Paperclip not configured. Set PAPERCLIP_API_URL and PAPERCLIP_API_KEY.", { hint: "Get API key from Paperclip agent settings" });
}
function paperclipMissingIssueId() {
    return mcpError("INVALID_STATE", "Missing issue id. Pass issueId or set PAPERCLIP_ISSUE_ID.", {
        hint: "Paperclip runs often set PAPERCLIP_ISSUE_ID; otherwise pass issueId on each tool call.",
    });
}
function paperclipResultToContent(result, issueId) {
    if (result.kind === "http_error") {
        return mcpError("IO_ERROR", `Paperclip API ${result.status}: ${result.body}`, {
            status: result.status,
            issueId,
        });
    }
    if (result.kind === "parse_error") {
        return mcpError("PARSE_ERROR", "Paperclip API returned non-JSON response", { issueId });
    }
    return textContent(JSON.stringify({ ok: true, ...result.data }));
}
export async function handleHealth() {
    const now = new Date();
    const status = {
        status: "ok",
        version: MCP_VERSION,
        calendarDateUtc: now.toISOString().slice(0, 10),
        timestampUtc: now.toISOString(),
        capabilities: [
            "skills",
            "agents",
            "commands",
            "rules",
            "project_context",
            "harness_detect",
            "harness_scaffold",
            "workflow_step",
            "workflow_confirm",
            "workflow_handoff_append",
            "workflow_verify",
            "workflow_run_query",
            "approval_checkpoint",
            "gate_log_append",
            "paperclip_issue",
            "suggest_model_tier",
            "resources",
            "prompts",
        ],
    };
    return textContent(JSON.stringify(status));
}
export async function handleProjectContext(args) {
    const packet = buildProjectContextPacket({
        mode: args.mode,
        run_id: args.run_id,
        state_path: args.state_path,
        max_trail: args.max_trail,
    });
    return textContent(JSON.stringify(packProjectContext(packet, args.max_tokens)));
}
export async function handleHarnessDetect(args) {
    const detection = detectHarness({ cwd: safeBase });
    if (args.harness) {
        return textContent(JSON.stringify({
            harness: args.harness,
            layout: HARNESS_LAYOUTS[args.harness],
            detection,
        }));
    }
    return textContent(JSON.stringify({
        ...detection,
        layouts: layoutTable(),
        hint: detection.detected.length === 0
            ? "No harness detected. Pass harnesses explicitly to harness_scaffold, or set PNCORE_HARNESS (cursor | claude_code | codex | pi) in the MCP server env."
            : `Scaffold with harness_scaffold({ harnesses: ${JSON.stringify(detection.detected)}, project: {...} }). Files land only in the folders each selected harness reads.`,
    }));
}
export async function handleHarnessScaffold(args) {
    const detection = detectHarness({ cwd: safeBase });
    const harnesses = args.harnesses && args.harnesses.length > 0 ? args.harnesses : detection.detected;
    if (harnesses.length === 0) {
        return mcpError("INVALID_STATE", "No harness selected and none detected. Pass harnesses: [cursor | claude_code | codex | pi].", { detection });
    }
    const include = args.include;
    const plan = buildScaffoldPlan({
        harnesses,
        project: args.project,
        include,
        noTrailersRule: getRule("pn-no-cursor-commit-trailers"),
    });
    let files;
    try {
        files = applyScaffoldPlan({
            root: safeBase,
            plan,
            overwrite: args.overwrite === true,
            dryRun: args.dryRun === true,
        });
    }
    catch (err) {
        const msg = String(err);
        if (msg.includes("escapes workspace"))
            return mcpError("PATH_TRAVERSAL", msg, {});
        return mcpError("IO_ERROR", msg, {});
    }
    const topFolder = (h) => HARNESS_LAYOUTS[h].skillsDir.split("/")[0];
    const usedFolders = new Set(harnesses.map(topFolder));
    const untouched = HARNESS_IDS.filter((h) => !harnesses.includes(h) && !usedFolders.has(topFolder(h)));
    // Instructions-file byte budget (ADR-0021): measured for harnesses that truncate the chain.
    const instructionsBudget = [];
    const measured = new Set();
    for (const h of harnesses) {
        const layout = HARNESS_LAYOUTS[h];
        if (layout.instructionsCapBytes == null || measured.has(layout.instructionsFile))
            continue;
        const rel = layout.instructionsFile;
        measured.add(rel);
        const abs = join(safeBase, rel);
        const existing = existsSync(abs) ? readFileSync(abs, "utf-8") : null;
        const planned = plan.find((f) => f.path === rel && f.strategy === "managed_block");
        const text = args.dryRun === true && planned
            ? upsertManagedBlock(existing, planned.content).text
            : existing;
        instructionsBudget.push(instructionsBudgetFor(rel, text, agentsMdCapBytes()));
    }
    return textContent(JSON.stringify({
        harnesses,
        detection: { detected: detection.detected, explicit: detection.explicit },
        dryRun: args.dryRun === true,
        files,
        ...(args.dryRun === true
            ? { contents: Object.fromEntries(plan.map((f) => [f.path, f.content])) }
            : {}),
        ...(instructionsBudget.length > 0 ? { instructionsBudget } : {}),
        untouchedHarnessFolders: [...new Set(untouched.map(topFolder))],
        next: "Fill in any '(fill in)' placeholders from the codebase analysis. Re-run with overwrite: true to regenerate; managed AGENTS.md blocks are replaced in place.",
    }));
}
export async function handleListWorkflowTypes() {
    const table = Object.fromEntries(PUBLIC_WORKFLOW_TYPES.map((k) => [k, { steps: workflowSteps[k].length }]));
    return textContent(JSON.stringify(table));
}
export async function handleSuggestModelTier(args) {
    const { workflowType, step, role, harness } = args;
    const model = modelHarness({ harness });
    if (role !== undefined) {
        const base = resolveRoleTier(role, loadFeatures().tierAliases, model.harness);
        return textContent(JSON.stringify({ role, ...base, harnessSource: model.source }));
    }
    if (workflowType === undefined) {
        return mcpError("INVALID_STATE", "Provide workflowType and optional step, or role", {});
    }
    if (step !== undefined) {
        const suggested = resolveStepTier(workflowType, step, model);
        if (suggested === null) {
            return mcpError("NOT_FOUND", `No step ${step} for workflow ${workflowType}`, {
                workflowType,
                step,
            });
        }
        return textContent(JSON.stringify({ workflowType, step, ...suggested }));
    }
    const stepCount = workflowSteps[workflowType]?.length ?? 0;
    const table = [];
    for (let i = 0; i < stepCount; i++) {
        const s = resolveStepTier(workflowType, i, model);
        if (s)
            table.push({ step: i, ...s });
    }
    return textContent(JSON.stringify({
        workflowType,
        stepCount,
        harness: model.harness,
        harnessSource: model.source,
        steps: table,
    }));
}
export async function handleListSkills(args) {
    const { category, filter, limit } = args;
    const hasFilter = (category != null && category !== "") || (filter != null && filter !== "");
    const skills = listSkills({
        category: category ?? undefined,
        filter: filter ?? undefined,
    });
    if (!hasFilter && limit === undefined) {
        const byCategory = {};
        for (const s of skills) {
            const cat = s.category;
            if (!byCategory[cat])
                byCategory[cat] = { count: 0, skills: [] };
            byCategory[cat].count += 1;
            if (byCategory[cat].skills.length < 3)
                byCategory[cat].skills.push(s.id);
        }
        return textContent(JSON.stringify({
            total: skills.length,
            categories: byCategory,
            hint: "Use category or filter param to list skills in a specific category.",
        }));
    }
    const cap = limit === 0 ? skills.length : (limit ?? skills.length);
    return textContent(JSON.stringify(skills.slice(0, cap)));
}
/** Skills removed from the catalog, with the replacement to name in the error. */
export const RETIRED_SKILLS = {
    "pn-image-prompt-engineering": "pn-image-prompt-engineering was retired in 0.28.0 (ADR-0024 addendum): its prompt layering now lives in pn-cinematography-lighting.",
};
export async function handleGetSkill(args) {
    const { id, run_id } = args;
    let content = getSkill(id);
    if (content == null) {
        const retired = RETIRED_SKILLS[id];
        if (retired)
            return mcpError("NOT_FOUND", retired, { id, retired: true });
        return mcpError("NOT_FOUND", `Skill not found: ${id}`, { id });
    }
    const max = getContentMaxChars();
    if (max < Number.MAX_SAFE_INTEGER) {
        content = truncateResourceBody(content, "get_skill", id, max);
    }
    appendSkillLoadLog("get_skill", id, run_id);
    return textContent(content);
}
export async function handleListAgents(args) {
    const mode = args.include ?? "external";
    if (mode === "external")
        return textContent(JSON.stringify(listAgents()));
    if (mode === "internal")
        return textContent(JSON.stringify(listInternalAgents()));
    const ext = listAgents();
    const int_ = listInternalAgents();
    return textContent(JSON.stringify([...ext, ...int_]));
}
export async function handleGetAgent(args) {
    const { id, run_id } = args;
    let content = getAgent(id);
    if (content == null)
        return mcpError("NOT_FOUND", `Agent not found: ${id}`, { id });
    const max = getContentMaxChars();
    if (max < Number.MAX_SAFE_INTEGER) {
        content = truncateResourceBody(content, "get_agent", id, max);
    }
    appendSkillLoadLog("get_agent", id, run_id);
    return textContent(content);
}
export async function handleListCommands() {
    return textContent(JSON.stringify(listCommands()));
}
export async function handleGetCommand(args) {
    const { id, run_id } = args;
    let content = getCommand(id);
    if (content == null)
        return mcpError("NOT_FOUND", `Command not found: ${id}`, { id });
    const max = getContentMaxChars();
    if (max < Number.MAX_SAFE_INTEGER) {
        content = truncateResourceBody(content, "get_command", id, max);
    }
    appendSkillLoadLog("get_command", id, run_id);
    return textContent(content);
}
export async function handleListRules() {
    return textContent(JSON.stringify(listRules()));
}
export async function handleGetRule(args) {
    const { id, run_id } = args;
    let content = getRule(id);
    if (content == null)
        return mcpError("NOT_FOUND", `Rule not found: ${id}`, { id });
    const max = getContentMaxChars();
    if (max < Number.MAX_SAFE_INTEGER) {
        content = truncateResourceBody(content, "get_rule", id, max);
    }
    appendSkillLoadLog("get_rule", id, run_id);
    return textContent(content);
}
export async function handleWorkflowStep(args) {
    const { workflowType, step, state } = args;
    const { state: splitSt } = splitState((state ?? {}));
    let st = { ...splitSt };
    const runId = resolveWorkflowRunId(st);
    const engineStart = performance.now();
    // ADR-0025: the engine decides the next step. Only steps served or pointed to for this run
    // are reachable. ADR-0033: the run log also latches intent, binds the probe phase and counts
    // loop-backs, so none of them depend on a value the model writes into state.
    const runLogRel = process.env.PNCORE_RUN_LOG ?? ".pncore/workflow-runs.jsonl";
    const explicitRunId = typeof st.run_id === "string" && st.run_id.trim() !== "" ? st.run_id.trim() : undefined;
    const resolvedType = workflowType === "engine_feature" && (st.engine === "unreal" || st.engine === "godot")
        ? `${st.engine}_feature`
        : workflowType;
    let served = [];
    let runLogOn = false;
    if (runLogRel) {
        const runLogSafe = resolveSafePath(runLogRel);
        if (!("error" in runLogSafe)) {
            runLogOn = true;
            served = explicitRunId ? readServedSteps(runLogSafe.resolved, explicitRunId) : [];
            const sequenceError = stepSequenceError({
                workflowType,
                step,
                state: st,
                explicitRunId,
                served,
            });
            if (sequenceError)
                return mcpError("INVALID_STATE", sequenceError, { workflowType, step });
            const latchError = intentLatchError(st, served, step);
            if (latchError)
                return mcpError("INVALID_STATE", latchError, { workflowType, step });
            const probe = probeBinding({
                workflowType,
                step,
                probeStep: PROBE_STEPS[resolvedType]?.step,
                state: st,
                served,
            });
            if (probe && "error" in probe) {
                return mcpError("INVALID_STATE", probe.error, { workflowType, step });
            }
            if (probe && "minutes" in probe && st.probeResult && typeof st.probeResult === "object") {
                // The server's measurement decides, not the minutes the model typed.
                st = { ...st, probeResult: { ...st.probeResult, minutes: probe.minutes } };
            }
        }
    }
    // Gate records are read against the gate log before anything routes on them (ADR-0034). An
    // unreadable log proves nothing. Strict records refuse an unproven record; in every mode the
    // logged verdict replaces the one the caller wrote.
    const gateLogSafe = resolveSafePath(defaultGateLogPath);
    const gateEntries = "error" in gateLogSafe
        ? new Map()
        : readGateEntries(gateLogSafe.resolved);
    const gateCtx = { workflowType, step, runId: explicitRunId, served };
    const provenanceError = gateRecordProvenanceError(st, gateEntries, gateCtx);
    if (provenanceError)
        return mcpError("INVALID_GATE", provenanceError, { workflowType, step });
    // ADR-0038: a value a gate of this run approved cannot change after the gate.
    const approvalError = approvalBindingError({
        workflowType,
        step,
        runId: explicitRunId,
        state: st,
        entries: gateEntries,
        served,
    });
    if (approvalError)
        return mcpError("INVALID_GATE", approvalError, { workflowType, step });
    st = withLoggedVerdicts(st, gateEntries);
    const engineFacts = {
        ...(runLogOn ? { loopCount: servedLoopBacks(served, workflowType, step) } : {}),
        gateProblems: gateRecordProblems(st, gateEntries, gateCtx),
        // ADR-0039: with verify on, review needs a green conform on the approved contract.
        ...(workflowType === "media_director" && step === 5 && disposeVerifyEnabled() && explicitRunId
            ? { mediaConform: mediaConformFact(explicitRunId) }
            : {}),
    };
    let result = getWorkflowStep(workflowType, step, st, engineFacts);
    let ticketConsumed = false;
    if (isCapReached(result)) {
        // Loop cap (ADR-0033): one consumed approval_checkpoint ticket per extra cycle.
        const ticketsSafe = resolveSafePath(defaultHumanGateTicketsPath);
        if ("error" in ticketsSafe) {
            return mcpError("PATH_TRAVERSAL", ticketsSafe.error, { path: defaultHumanGateTicketsPath });
        }
        const ticket = typeof st.pncoreHumanGateTicket === "string" ? st.pncoreHumanGateTicket : undefined;
        if (ticket === undefined || ticket === "") {
            return mcpError("APPROVAL_REQUIRED", result.error, { workflowType, step });
        }
        const dir = dirname(ticketsSafe.resolved);
        if (!existsSync(dir))
            mkdirSync(dir, { recursive: true });
        const consume = validateAndConsumeHumanGateTicket(ticketsSafe.resolved, workflowType, step, ticket, runId);
        if (!consume.ok) {
            return mcpError(consume.code, `${result.error} ${consume.reason}`, { workflowType, step });
        }
        ticketConsumed = true;
        result = getWorkflowStep(workflowType, step, st, { ...engineFacts, capApproved: true });
    }
    if ("error" in result)
        return mcpError("INVALID_STATE", result.error, { workflowType, step });
    const humanGateEnforced = result.gate === "human" &&
        workflowRequiresHumanGateApproval(requiredHumanGateWorkflows, workflowType);
    // A loop-back answers the no-go by rebuilding, so it needs no ticket below the cap.
    const loopedBack = loopsBackOnFailedOutput(resolvedType, step) && result.nextStep < step;
    const noGoTicket = !loopedBack && noGoTicketRequired(st, workflowSteps[resolvedType][step]?.requiredFromState);
    if (!ticketConsumed && (humanGateEnforced || noGoTicket)) {
        const ticketsSafe = resolveSafePath(defaultHumanGateTicketsPath);
        if ("error" in ticketsSafe) {
            return mcpError("PATH_TRAVERSAL", ticketsSafe.error, { path: defaultHumanGateTicketsPath });
        }
        const ticketsPath = ticketsSafe.resolved;
        const dir = dirname(ticketsPath);
        if (!existsSync(dir))
            mkdirSync(dir, { recursive: true });
        const ticket = typeof st.pncoreHumanGateTicket === "string" ? st.pncoreHumanGateTicket : undefined;
        const consume = validateAndConsumeHumanGateTicket(ticketsPath, workflowType, step, ticket, runId);
        if (!consume.ok) {
            return mcpError(consume.code, consume.reason, {
                workflowType,
                step,
                hint: "Call approval_checkpoint with approval_token, action_label, workflow_type, and workflow_step matching this call; pass pncoreHumanGateTicket in state on the next workflow_step.",
            });
        }
    }
    const engineMs = roundMs(performance.now() - engineStart);
    const gateRecords = gateRecordIds(st);
    const pr = st.probeResult;
    const probeLog = pr && typeof pr === "object" && (pr.verdict === "go" || pr.verdict === "stop")
        ? { verdict: pr.verdict, target: pr.target, minutes: pr.minutes }
        : undefined;
    const logPath = process.env.PNCORE_RUN_LOG ?? ".pncore/workflow-runs.jsonl";
    const span = beginStepSpan(runId, { logPath: logPath || undefined });
    if (logPath) {
        try {
            const safe = resolveSafePath(logPath);
            if (!("error" in safe)) {
                const dir = dirname(safe.resolved);
                if (!existsSync(dir))
                    mkdirSync(dir, { recursive: true });
                const entry = {
                    ts: new Date().toISOString(),
                    runId,
                    workflowType,
                    step,
                    nextStep: result.nextStep,
                    gate: result.gate,
                    done: result.done ?? false,
                    stepIndex: span.stepIndex,
                    sinceLastStepMs: span.sinceLastStepMs,
                    engineMs,
                    ...(result.workflowPhase ? { workflowPhase: result.workflowPhase } : {}),
                    ...(result.parallel ? { parallel: true } : {}),
                    ...(result.tasks && result.tasks.length > 0
                        ? { taskIds: result.tasks.map((t) => t.id) }
                        : {}),
                    stateKeys: Object.keys(st).filter((k) => st[k] != null),
                    ...(typeof st.intent === "string" ? { intent: st.intent } : {}),
                    ...(Object.keys(gateRecords).length > 0 ? { gateRecords } : {}),
                    ...(probeLog ? { probe: probeLog } : {}),
                    // Opt-in: state values make the entry replayable (ADR-0019 trajectory fixtures).
                    ...(runLogStateEnabled() ? { state: snapshotStateForLog(st) } : {}),
                };
                appendFileSync(safe.resolved, JSON.stringify(entry) + "\n", "utf-8");
            }
        }
        catch (err) {
            debug("workflows", "workflow-run-log append failed", {
                workflowType,
                step,
                err: String(err),
            });
        }
    }
    if (result.acceptance && result.acceptance !== "unearned") {
        appendRunEvent({
            kind: "acceptance",
            run_id: runId,
            ts: new Date().toISOString(),
            workflowType,
            step,
            ...result.acceptance,
        });
    }
    return textContent(JSON.stringify({ ...result, run_id: runId }));
}
export async function handleReportUsage(args) {
    const { workflowType, step, inputTokens, outputTokens, costUsd, latencyMs, run_id, path: filePath, requestModel, responseModel, reasoningEffort, workerId, modelTier, observedBy, } = args;
    if (observedBy === "unavailable" && responseModel) {
        return mcpError("INVALID_STATE", "observedBy 'unavailable' means the harness exposes no model; omit responseModel or use agent_claim.", {});
    }
    const hasModelFields = [requestModel, responseModel, reasoningEffort, workerId, modelTier].some((v) => v !== undefined);
    const entry = {
        ts: new Date().toISOString(),
        workflowType,
        step,
        inputTokens,
        outputTokens,
        ...(costUsd != null && { costUsd }),
        ...(latencyMs != null && { latencyMs }),
        ...(run_id != null && run_id !== "" ? { run_id } : {}),
        ...(requestModel ? { requestModel } : {}),
        ...(responseModel ? { responseModel } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(workerId ? { workerId } : {}),
        ...(modelTier ? { modelTier } : {}),
        ...(observedBy || hasModelFields ? { observedBy: observedBy ?? "agent_claim" } : {}),
    };
    if (filePath) {
        const safe = resolveSafePath(filePath);
        if ("error" in safe)
            return mcpError("PATH_TRAVERSAL", safe.error, { path: filePath });
        const reserved = reservedTrailError(safe.resolved, "usage");
        if (reserved)
            return mcpError("PATH_TRAVERSAL", reserved, { path: filePath });
        try {
            const resolved = safe.resolved;
            const dir = dirname(resolved);
            if (!existsSync(dir))
                mkdirSync(dir, { recursive: true });
            appendFileSync(resolved, JSON.stringify(entry) + "\n", "utf-8");
            return textContent(JSON.stringify({ ok: true, path: resolved, entry }));
        }
        catch (err) {
            return mcpError("IO_ERROR", String(err), { entry });
        }
    }
    return textContent(JSON.stringify({ summary: entry }));
}
export async function handleWorkflowHandoffAppend(args) {
    const { run_id, step, summary, path: filePath } = args;
    const rel = filePath ?? defaultHandoffPath;
    const safe = resolveSafePath(rel);
    if ("error" in safe)
        return mcpError("PATH_TRAVERSAL", safe.error, { path: rel });
    const reserved = reservedTrailError(safe.resolved, "handoff");
    if (reserved)
        return mcpError("PATH_TRAVERSAL", reserved, { path: rel });
    try {
        appendHandoffLine(safe.resolved, { ts: new Date().toISOString(), run_id, step, summary });
        return textContent(JSON.stringify({ ok: true, path: safe.resolved }));
    }
    catch (err) {
        return mcpError("IO_ERROR", String(err), { run_id, step });
    }
}
export async function handleWorkflowConfirm(args) {
    const { question, options, context, gate_type, verdict, must_fix_summary, run_id, workflowType, step, path: filePath, approves, } = args;
    const approved = approvedDigests(approves);
    if (approved && "error" in approved) {
        return mcpError("INVALID_GATE", approved.error, { gate_type, verdict });
    }
    const gateInput = {
        question,
        options,
        context,
        gate_type: gate_type,
        verdict: verdict,
        must_fix_summary,
        run_id,
        workflowType,
        step,
        path: filePath,
        ...(approved ? { approved: approved } : {}),
    };
    const validationError = validateWorkflowConfirmGate(gateInput, strictSkepticGatesEnabled());
    if (validationError) {
        return mcpError("INVALID_GATE", validationError, { gate_type, verdict });
    }
    const logEntry = createWorkflowGateLogEntry(gateInput);
    const logResult = appendWorkflowGateLog(logEntry, filePath ?? defaultGateLogPath);
    if ("error" in logResult) {
        return mcpError("IO_ERROR", logResult.error, { gate_id: logEntry.gate_id });
    }
    const prompt = [
        "**Gate (wait for user reply):**",
        "",
        question,
        "",
        "**Options:** " + options.map((o) => `\`${o}\``).join(", ") + ".",
        "",
        "Reply with one option or your correction. Do not proceed until the user replies.",
    ];
    if (context) {
        prompt.splice(1, 0, context, "");
    }
    if (must_fix_summary?.trim()) {
        prompt.splice(context ? 2 : 1, 0, "**Must fix:** " + must_fix_summary.trim(), "");
    }
    return textContent(JSON.stringify({
        instruction: "Output the following to the user. STOP. Do not proceed to the next step until the user replies. Parse their reply (match to an option or treat as free-form), then continue. When advancing workflow_step with the gate key, pass { verdict, gate_id, confirmed_at } using this gate_id after the user confirms. The logged verdict decides: revise never advances. One gate_id backs one key in one run.",
        prompt: prompt.join("\n"),
        options,
        gate_id: logEntry.gate_id,
        gate_log_path: logResult.path,
        gate_type: logEntry.gate_type,
        ...(verdict != null ? { verdict } : {}),
        ...(logEntry.run_id ? { run_id: logEntry.run_id } : {}),
        ...(logEntry.approved ? { approved: logEntry.approved } : {}),
    }));
}
export async function handleApprovalCheckpoint(args) {
    const { approval_token, action_label, workflow_type, workflow_step, run_id } = args;
    const hasWf = workflow_type !== undefined;
    const hasStep = workflow_step !== undefined;
    if (hasWf !== hasStep) {
        return mcpError("INVALID_STATE", "workflow_type and workflow_step must both be provided or both omitted.", { workflow_type, workflow_step });
    }
    const result = evaluateApprovalCheckpoint(approval_token, action_label);
    if (!result.success) {
        const d = result.data;
        return mcpError(d.code, d.error, { action_label: d.action_label });
    }
    if (hasWf && workflow_type !== undefined && workflow_step !== undefined) {
        if (run_id === undefined || run_id.trim() === "") {
            return mcpError("INVALID_STATE", "run_id is required when issuing a human-gate ticket (workflow_type + workflow_step).", { workflow_type, workflow_step });
        }
        const ticketsSafe = resolveSafePath(defaultHumanGateTicketsPath);
        if ("error" in ticketsSafe) {
            return mcpError("PATH_TRAVERSAL", ticketsSafe.error, { path: defaultHumanGateTicketsPath });
        }
        const ticketsPath = ticketsSafe.resolved;
        const dir = dirname(ticketsPath);
        if (!existsSync(dir))
            mkdirSync(dir, { recursive: true });
        const pncoreHumanGateTicket = issueHumanGateTicket(ticketsPath, workflow_type, workflow_step, run_id.trim());
        return textContent(JSON.stringify({
            ...result.data,
            pncoreHumanGateTicket,
            workflow_type,
            workflow_step,
            note: `${result.data.note} Pass pncoreHumanGateTicket in workflow_step state for this human gate.`,
        }));
    }
    return textContent(JSON.stringify(result.data));
}
export async function handleGateLogAppend(args) {
    const { gate_type, workflowType, step, outcome, action_label, run_id, path: filePath } = args;
    const rel = filePath ?? ".pncore/gate-log.jsonl";
    const safe = resolveSafePath(rel);
    if ("error" in safe)
        return mcpError("PATH_TRAVERSAL", safe.error, { path: rel });
    const reserved = reservedTrailError(safe.resolved, "gate");
    if (reserved)
        return mcpError("PATH_TRAVERSAL", reserved, { path: rel });
    try {
        const resolved = safe.resolved;
        const dir = dirname(resolved);
        if (!existsSync(dir))
            mkdirSync(dir, { recursive: true });
        const entry = {
            timestamp: new Date().toISOString(),
            gate_type,
            workflowType,
            step,
            outcome,
            ...(action_label != null && action_label !== "" ? { action_label } : {}),
            ...(run_id != null && run_id !== "" ? { run_id } : {}),
        };
        appendFileSync(resolved, JSON.stringify(entry) + "\n", "utf-8");
        return textContent(JSON.stringify({ ok: true, path: resolved, entry }));
    }
    catch (err) {
        return mcpError("IO_ERROR", String(err), { gate_type, workflowType, step });
    }
}
function recordSave(path, runId) {
    try {
        recordStateSave(path, runId, safeBase);
    }
    catch (err) {
        debug("workflows", "state-saves append failed", { path, err: String(err) });
    }
}
export async function handleWorkflowStateSave(args) {
    const { state, path: filePath, run_id, step, summary } = args;
    const target = resolveStatePath({ arg: filePath, cwd: safeBase });
    if (!target.resolved)
        return mcpError("PATH_TRAVERSAL", target.error ?? "Path rejected", { path: target.requested });
    const path = target.resolved;
    const argsError = commitArgsError(args);
    if (argsError)
        return mcpError("INVALID_STATE", argsError, { path });
    if (run_id !== undefined && step !== undefined && summary !== undefined) {
        const handoffRel = args.handoff_path ?? defaultHandoffPath;
        const handoffSafe = resolveSafePath(handoffRel);
        if ("error" in handoffSafe)
            return mcpError("PATH_TRAVERSAL", handoffSafe.error, { path: handoffRel });
        const reserved = reservedTrailError(handoffSafe.resolved, "handoff");
        if (reserved)
            return mcpError("PATH_TRAVERSAL", reserved, { path: handoffRel });
        const result = commitCheckpoint({
            statePath: path,
            handoffPath: handoffSafe.resolved,
            historyPath: args.history ? `${path}.history.jsonl` : undefined,
            state,
            run_id,
            step,
            summary,
            expected_revision: args.expected_revision,
            overwrite_run: args.overwrite_run,
        });
        if (!result.ok) {
            const { code, message, current_revision, current_run_id } = result;
            return mcpError(code, message, { path, current_revision, current_run_id });
        }
        recordSave(path, result.run_id);
        return textContent(JSON.stringify({ ...result, mode: "commit", source: target.source }));
    }
    const plain = saveStatePlain(path, state);
    if (!plain.ok)
        return mcpError(plain.code, plain.message, { path });
    recordSave(path, typeof state.run_id === "string" && state.run_id !== "" ? state.run_id : null);
    return textContent(JSON.stringify({ ok: true, mode: "plain", path, source: target.source }));
}
export async function handleWorkflowStateLoad(args) {
    const { path: filePath } = args;
    const target = resolveStatePath({ arg: filePath, cwd: safeBase });
    if (!target.resolved)
        return mcpError("PATH_TRAVERSAL", target.error ?? "Path rejected", { path: target.requested });
    const path = target.resolved;
    try {
        if (!existsSync(path))
            return mcpError("FILE_NOT_FOUND", "File not found", { path });
        const raw = readFileSync(path, "utf-8");
        const parsed = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            return mcpError("PARSE_ERROR", "State file is not a JSON object", { path });
        }
        const { state, meta } = splitState(parsed);
        return textContent(JSON.stringify({ state, meta, path }));
    }
    catch (err) {
        if (err instanceof SyntaxError) {
            return mcpError("PARSE_ERROR", "Invalid JSON in state file", { path });
        }
        return mcpError("IO_ERROR", String(err), { path });
    }
}
async function paperclipCheckout(args) {
    const cfg = loadPaperclipConfig();
    if (!cfg)
        return paperclipNotConfigured();
    const id = resolvePaperclipIssueId(args.issueId);
    if (!id)
        return paperclipMissingIssueId();
    const url = `${cfg.apiUrl}/api/issues/${encodeURIComponent(id)}/checkout`;
    try {
        const res = await fetch(url, { method: "POST", headers: cfg.headers, body: "{}" });
        return paperclipResultToContent(await parsePaperclipResponse(res), id);
    }
    catch (err) {
        return mcpError("IO_ERROR", String(err), {
            issueId: id,
            hint: "Check PAPERCLIP_API_URL reachability",
        });
    }
}
async function paperclipComment(args) {
    const cfg = loadPaperclipConfig();
    if (!cfg)
        return paperclipNotConfigured();
    const id = resolvePaperclipIssueId(args.issueId);
    if (!id)
        return paperclipMissingIssueId();
    const url = `${cfg.apiUrl}/api/issues/${encodeURIComponent(id)}/comments`;
    try {
        const res = await fetch(url, {
            method: "POST",
            headers: cfg.headers,
            body: JSON.stringify({ body: args.body }),
        });
        return paperclipResultToContent(await parsePaperclipResponse(res), id);
    }
    catch (err) {
        return mcpError("IO_ERROR", String(err), {
            issueId: id,
            hint: "Check PAPERCLIP_API_URL reachability",
        });
    }
}
async function paperclipUpdate(args) {
    const cfg = loadPaperclipConfig();
    if (!cfg)
        return paperclipNotConfigured();
    const id = resolvePaperclipIssueId(args.issueId);
    if (!id)
        return paperclipMissingIssueId();
    const url = `${cfg.apiUrl}/api/issues/${encodeURIComponent(id)}`;
    const body = { status: args.status };
    if (args.comment)
        body.comment = args.comment;
    try {
        const res = await fetch(url, {
            method: "PATCH",
            headers: cfg.headers,
            body: JSON.stringify(body),
        });
        return paperclipResultToContent(await parsePaperclipResponse(res), id);
    }
    catch (err) {
        return mcpError("IO_ERROR", String(err), {
            issueId: id,
            hint: "Check PAPERCLIP_API_URL reachability",
        });
    }
}
/** One Paperclip issue tool; `action` picks the endpoint (ADR-0024). */
export async function handlePaperclipIssue(args) {
    if (args.action === "checkout")
        return paperclipCheckout({ issueId: args.issueId });
    if (args.action === "comment") {
        if (!args.body)
            return mcpError("INVALID_STATE", "action comment requires body");
        return paperclipComment({ issueId: args.issueId, body: args.body });
    }
    if (!args.status)
        return mcpError("INVALID_STATE", "action update requires status");
    return paperclipUpdate({ issueId: args.issueId, status: args.status, comment: args.comment });
}
export async function handleWorkflowVerify(args) {
    if (!disposeVerifyEnabled() && !args.preflight_only) {
        return mcpError("DISPOSE_UNAVAILABLE", "workflow_verify is off. Set PNCORE_DISPOSE_VERIFY=1 or PNCORE_FEATURES.disposeVerify true.", {});
    }
    if (args.commandId === MEDIA_CONFORM_ID)
        return handleMediaConform(args);
    const hasCmd = typeof args.commandId === "string" && args.commandId.trim() !== "";
    const hasArgv = Array.isArray(args.argv) && args.argv.length > 0;
    if (hasCmd === hasArgv) {
        return mcpError("INVALID_STATE", "Pass exactly one of commandId or argv", {});
    }
    const cwdRel = args.cwd && args.cwd.trim() !== "" ? args.cwd : ".";
    const cwdSafe = resolveSafePath(cwdRel);
    if ("error" in cwdSafe)
        return mcpError("PATH_TRAVERSAL", cwdSafe.error, { path: cwdRel });
    let argv;
    if (hasCmd) {
        const resolved = resolveCatalogArgv(args.commandId, cwdSafe.resolved);
        if ("error" in resolved)
            return mcpError("INVALID_STATE", resolved.error, {});
        argv = resolved.argv;
    }
    else {
        if (!disposeVerifyAllowArgvEnabled()) {
            return mcpError("INVALID_ARGV", "Free-form argv requires disposeVerifyAllowArgv (PNCORE_DISPOSE_VERIFY_ALLOW_ARGV=1)", {});
        }
        try {
            assertSafeArgv(args.argv, { freeform: true });
        }
        catch (err) {
            if (err instanceof VerifyPolicyError)
                return mcpError(err.code, err.message, {});
            throw err;
        }
        argv = args.argv;
    }
    let preflightId;
    if (args.preflight_only || args.inputs?.length || args.env_required?.length) {
        const event = buildPreflightEvent({
            run_id: args.run_id,
            argv,
            cwd: cwdSafe.resolved,
            workspaceRoot: safeBase,
            inputs: args.inputs,
            env_required: args.env_required,
            commandId: hasCmd ? args.commandId : undefined,
            candidate_id: args.candidate_id,
            owner: args.owner,
            workflowType: args.workflowType,
            step: args.step,
        });
        const writtenPre = appendRunEvent(event);
        if ("error" in writtenPre)
            return mcpError("PATH_TRAVERSAL", writtenPre.error, {});
        if (args.preflight_only || !event.ok) {
            return textContent(JSON.stringify({ launched: false, ...event }));
        }
        preflightId = event.preflightId;
    }
    const backend = resolveSandboxBackend();
    if (backend === "unavailable") {
        return mcpError("DISPOSE_UNAVAILABLE", "Dispose-verify jail is unavailable. Install bwrap, set PNCORE_VERIFY_SANDBOX=restricted, or run under Vitest (test backend).", {});
    }
    // The tree is read before and after the spawn: a command that changes its own tree proves
    // nothing about either one (ADR-0035).
    const subjectBefore = treeSubjects.resolve(cwdSafe.resolved);
    const startedAt = new Date().toISOString();
    let spawned;
    try {
        spawned = await spawnVerify({
            argv,
            cwd: cwdSafe.resolved,
            timeoutMs: args.timeoutMs,
            backend,
            passEnv: args.env_required,
        });
    }
    catch (err) {
        if (err instanceof VerifyPolicyError)
            return mcpError(err.code, err.message, {});
        spawned = spawnFailureResult(err);
    }
    const finishedAt = new Date().toISOString();
    const subjectAfter = treeSubjects.resolve(cwdSafe.resolved);
    const report = {
        kind: "verify",
        run_id: args.run_id,
        commandId: hasCmd ? args.commandId : undefined,
        argv,
        cwd: cwdSafe.resolved,
        exitCode: spawned.exitCode,
        timedOut: spawned.timedOut,
        stdoutTail: spawned.stdoutTail,
        stderrTail: spawned.stderrTail,
        startedAt,
        finishedAt,
        attestationId: newAttestationId(),
        candidate_id: args.candidate_id,
        workflowType: args.workflowType,
        step: args.step,
        sandbox: sandboxLabel(backend),
        failureClass: classifyVerify(spawned),
        signal: spawned.signal,
        ...(spawned.spawnError ? { spawnError: spawned.spawnError } : {}),
        ...(preflightId ? { preflightId } : {}),
        ...(args.owner ? { owner: args.owner } : {}),
        ...(subjectBefore ? { subject: subjectBefore } : {}),
        ...(subjectBefore && !sameTree(subjectBefore, subjectAfter) ? { treeChanged: true } : {}),
    };
    const written = appendRunEvent(report);
    if ("error" in written)
        return mcpError("PATH_TRAVERSAL", written.error, {});
    return textContent(JSON.stringify({ ok: true, ...report }));
}
const MEDIA_CONFORM_ID = "media_conform";
/** Digest of the newest mediaContract a non-revise gate of this run approved, from the gate log. */
function approvedContractDigest(runId) {
    const gateLogSafe = resolveSafePath(defaultGateLogPath);
    if ("error" in gateLogSafe)
        return undefined;
    let digest;
    for (const e of readGateEntries(gateLogSafe.resolved).values()) {
        if (e.run_id !== runId || e.workflow_type !== "media_director" || e.verdict === "revise")
            continue;
        if (e.approved?.mediaContract)
            digest = e.approved.mediaContract;
    }
    return digest;
}
/** media_director step 5: the newest media_conform report on the approved contract decides. */
function mediaConformFact(runId) {
    const digest = approvedContractDigest(runId);
    if (!digest)
        return { status: "no_contract" };
    const last = readAllVerifyReports()
        .filter((r) => r.run_id === runId && r.commandId === MEDIA_CONFORM_ID && r.contractDigest === digest)
        .at(-1);
    if (!last)
        return { status: "missing" };
    if (gatePassed(last))
        return { status: "green", attestationId: last.attestationId };
    let findings = [];
    try {
        const parsed = JSON.parse(last.stdoutTail);
        if (Array.isArray(parsed.findings))
            findings = parsed.findings.map(String);
    }
    catch {
        findings = ["report unreadable"];
    }
    return { status: "red", attestationId: last.attestationId, findings };
}
/**
 * workflow_verify commandId media_conform (ADR-0039). The server reads the contract file, refuses
 * it unless a gate of this run approved exactly that contract, measures every output it names
 * with ffprobe and ebur128 against server tolerances, and files the report as a verify event.
 */
async function handleMediaConform(args) {
    const contractRel = args.contract?.trim() ?? "";
    if (!contractRel) {
        return mcpError("INVALID_STATE", "media_conform needs contract: the path of the approved media contract JSON.", {});
    }
    const contractSafe = resolveSafePath(contractRel);
    if ("error" in contractSafe)
        return mcpError("PATH_TRAVERSAL", contractSafe.error, { path: contractRel });
    let raw;
    try {
        raw = JSON.parse(readFileSync(contractSafe.resolved, "utf-8"));
    }
    catch (err) {
        return mcpError("INVALID_STATE", `media_conform cannot read ${contractRel}: ${String(err)}`, {});
    }
    const contract = parseMediaContract(raw);
    if ("error" in contract)
        return mcpError("INVALID_STATE", contract.error, { path: contractRel });
    const digest = approvalDigest(raw);
    if (approvedContractDigest(args.run_id) !== digest) {
        return mcpError("INVALID_GATE", `${contractRel} is not the media contract the newest plan gate of run ${args.run_id} approved. Confirm the plan at step 3 with approves { mediaContract } set to this contract.`, { path: contractRel });
    }
    const subjectBefore = treeSubjects.resolve(safeBase);
    const startedAt = new Date().toISOString();
    const findings = [];
    let toolMissing = false;
    for (const spec of contract.outputs) {
        const out = resolveSafePath(spec.path);
        if ("error" in out) {
            findings.push(`${spec.path}: outside the workspace`);
            continue;
        }
        if (!existsSync(out.resolved)) {
            findings.push(`${spec.path}: missing`);
            continue;
        }
        const m = await measureOutput(spec, out.resolved, safeBase);
        if (m.error === "ENOENT")
            toolMissing = true;
        findings.push(...m.findings);
    }
    const finishedAt = new Date().toISOString();
    const exitCode = findings.length === 0 ? 0 : 1;
    const report = {
        kind: "verify",
        run_id: args.run_id,
        commandId: MEDIA_CONFORM_ID,
        argv: ["ffprobe", contractRel],
        cwd: safeBase,
        exitCode,
        timedOut: false,
        stdoutTail: JSON.stringify({
            contract: contractRel,
            outputs: contract.outputs.length,
            findings,
        }).slice(0, CONFORM_OUTPUT_CAP),
        stderrTail: "",
        startedAt,
        finishedAt,
        attestationId: newAttestationId(),
        workflowType: args.workflowType,
        step: args.step,
        // ffprobe and ffmpeg read files with server-owned argv; they do not run in the verify jail.
        sandbox: { backend: "unavailable", jailed: false },
        failureClass: exitCode === 0 ? "none" : toolMissing ? "missing_input" : "behavioral",
        contractDigest: digest,
        ...(args.owner ? { owner: args.owner } : {}),
        ...(subjectBefore ? { subject: subjectBefore } : {}),
    };
    const written = appendRunEvent(report);
    if ("error" in written)
        return mcpError("PATH_TRAVERSAL", written.error, {});
    return textContent(JSON.stringify({ ok: true, ...report, findings }));
}
/** kinds served from the non-events trails; verify + acceptance stay in run-events.jsonl. */
const TRAIL_KIND = {
    step: "steps",
    load: "loads",
    usage: "usage",
    handoff: "handoff",
    gate: "gate",
};
/**
 * Usage totals for one run (replaces workflow_usage_totals, ADR-0024): token and cost sums over
 * the usage trail, plus the PNCORE_USAGE_WARN_INPUT_TOKENS warning.
 */
export function summarizeUsage(records) {
    let inputTokens = 0;
    let outputTokens = 0;
    let costUsd = 0;
    let hasCost = false;
    for (const o of records) {
        if (typeof o.inputTokens === "number" && Number.isFinite(o.inputTokens)) {
            inputTokens += o.inputTokens;
        }
        if (typeof o.outputTokens === "number" && Number.isFinite(o.outputTokens)) {
            outputTokens += o.outputTokens;
        }
        if (typeof o.costUsd === "number" && Number.isFinite(o.costUsd)) {
            costUsd += o.costUsd;
            hasCost = true;
        }
    }
    const threshold = parseInt(process.env.PNCORE_USAGE_WARN_INPUT_TOKENS ?? "", 10);
    const warn = Number.isFinite(threshold) && threshold > 0 && inputTokens >= threshold;
    return {
        lines: records.length,
        inputTokens,
        outputTokens,
        costUsd: hasCost ? costUsd : null,
        warn,
        ...(warn
            ? {
                warnMessage: `inputTokens ${inputTokens} >= PNCORE_USAGE_WARN_INPUT_TOKENS (${threshold})`,
            }
            : {}),
    };
}
export async function handleWorkflowRunQuery(args) {
    const kinds = args.kinds ?? ["verify", "acceptance"];
    const runId = args.run_id;
    const paths = trailPaths();
    // Server-written events are read in full once: the timeline needs verify/acceptance even
    // when the caller only asked for other kinds.
    const result = readRunEvents(runId, {
        path: args.path,
        kinds: ["verify", "acceptance", ...(kinds.includes("preflight") ? ["preflight"] : [])],
        limit: 200,
    });
    if ("error" in result)
        return mcpError("PATH_TRAVERSAL", result.error, { path: args.path });
    const trailRecords = {};
    const readTrailOrFail = (trail) => {
        if (trailRecords[trail])
            return trailRecords[trail];
        const r = readTrail(paths[trail], runId);
        if ("error" in r)
            throw new Error(r.error);
        trailRecords[trail] = r.records;
        return r.records;
    };
    let merged = result.events.filter((e) => kinds.includes(e.kind));
    let timeline;
    try {
        for (const k of kinds) {
            if (k === "verify" || k === "acceptance" || k === "preflight")
                continue;
            const trail = TRAIL_KIND[k];
            for (const rec of readTrailOrFail(trail)) {
                // Step entries can carry a state snapshot; the query returns keys only.
                const { state: _state, runId: _runId, ...rest } = rec;
                void _state;
                void _runId;
                merged.push({ kind: k, run_id: runId, ...rest });
            }
        }
        if (args.timeline) {
            const stepRecords = readTrailOrFail("steps");
            const { entries } = parseRunLog(stepRecords.map((r) => JSON.stringify(r)).join("\n"));
            timeline = buildRunTimeline(runId, {
                steps: entries,
                loads: readTrailOrFail("loads"),
                usage: readTrailOrFail("usage"),
                handoff: readTrailOrFail("handoff"),
                gate: readTrailOrFail("gate"),
                events: result.events,
            });
        }
    }
    catch (err) {
        return mcpError("PATH_TRAVERSAL", err instanceof Error ? err.message : String(err), {
            run_id: runId,
        });
    }
    const usage = kinds.includes("usage") || args.timeline ? summarizeUsage(trailRecords.usage ?? []) : undefined;
    merged.sort((a, b) => String(a.ts ?? "").localeCompare(String(b.ts ?? "")));
    const cap = args.limit && args.limit > 0 ? Math.min(args.limit, 200) : 80;
    merged = merged.slice(-cap);
    const verify = result.events.filter((e) => e.kind === "verify");
    const acceptance = result.events.filter((e) => e.kind === "acceptance").slice(-1)[0];
    return textContent(JSON.stringify({
        run_id: runId,
        path: result.path,
        paths: { ...paths, events: result.path },
        events: merged,
        verify,
        acceptance: acceptance ?? null,
        ...(usage ? { usage } : {}),
        ...(timeline ? { timeline } : {}),
    }));
}
