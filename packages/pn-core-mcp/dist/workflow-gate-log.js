import { appendFileSync, mkdirSync, existsSync } from "fs";
import { dirname } from "path";
import { resolveInside } from "./safe-path.js";
import { reservedTrailError } from "./trail-guard.js";
import { randomUUID } from "crypto";
export const defaultGateLogPath = ".pncore/gate-log.jsonl";
export function validateWorkflowConfirmGate(input, strict = false) {
    if (strict) {
        const missing = [
            !input.run_id?.trim() ? "run_id" : "",
            !input.workflowType ? "workflowType" : "",
            typeof input.step !== "number" ? "step" : "",
            input.verdict === undefined ? "verdict" : "",
        ].filter(Boolean);
        if (missing.length > 0) {
            return `Strict gate records bind every gate to a run (ADR-0033): pass ${missing.join(", ")}.`;
        }
    }
    const gateType = input.gate_type ?? "plan";
    const verdict = input.verdict;
    if (gateType === "skeptic" && verdict === "revise") {
        if (input.options.length < 2) {
            return "Skeptic revise gates require at least two options (Goodhart guard).";
        }
        const ctx = input.context?.trim() ?? "";
        const summary = input.must_fix_summary?.trim() ?? "";
        if (!ctx && !summary) {
            return "Skeptic revise gates require non-empty context or must_fix_summary.";
        }
    }
    return null;
}
/** Keep gate log paths within process.cwd() (same policy as gate_log_append). */
export function resolveUnderCwd(filePath, cwd = process.cwd()) {
    const inside = resolveInside(cwd, filePath);
    if ("error" in inside)
        return { error: `Path escapes workspace: ${filePath} (${inside.error})` };
    return inside;
}
export function appendWorkflowGateLog(entry, filePath = defaultGateLogPath, cwd = process.cwd()) {
    const safe = resolveUnderCwd(filePath, cwd);
    if ("error" in safe)
        return safe;
    const reserved = reservedTrailError(safe.resolved, "gate", { base: cwd });
    if (reserved)
        return { error: reserved };
    try {
        const resolved = safe.resolved;
        const dir = dirname(resolved);
        if (!existsSync(dir))
            mkdirSync(dir, { recursive: true });
        appendFileSync(resolved, JSON.stringify(entry) + "\n", "utf-8");
        return { ok: true, path: resolved };
    }
    catch (err) {
        return { error: String(err) };
    }
}
export function createWorkflowGateLogEntry(input) {
    return {
        timestamp: new Date().toISOString(),
        gate_type: input.gate_type ?? "plan",
        gate_id: randomUUID(),
        verdict: input.verdict,
        outcome: "awaiting_user",
        question: input.question,
        options: input.options,
        ...(input.context?.trim() ? { context: input.context.trim() } : {}),
        ...(input.must_fix_summary?.trim() ? { must_fix_summary: input.must_fix_summary.trim() } : {}),
        ...(input.run_id?.trim() ? { run_id: input.run_id.trim() } : {}),
        ...(input.workflowType ? { workflow_type: input.workflowType } : {}),
        ...(typeof input.step === "number" ? { step: input.step } : {}),
        ...(input.approved && Object.keys(input.approved).length > 0
            ? { approved: input.approved }
            : {}),
    };
}
