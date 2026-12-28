/**
 * Server-written verify attestations. Agents cannot invent kind=verify rows.
 */
import { randomUUID } from "crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import { basename, dirname, resolve } from "path";
import { readFileTail } from "./file-tail.js";
import { realpathDeepest, resolveSafePath } from "./safe-path.js";
export function classifyVerify(r) {
    if (r.spawnErrorCode) {
        return r.spawnErrorCode === "ENOENT" || r.spawnErrorCode === "EACCES"
            ? "missing_input"
            : "infrastructure";
    }
    if (r.timedOut || r.signal)
        return "infrastructure";
    if (r.exitCode === 0)
        return "none";
    if (r.exitCode === 126 || r.exitCode === 127)
        return "missing_input";
    return "behavioral";
}
export function defaultRunEventsPath() {
    return process.env.PNCORE_RUN_EVENTS_PATH || ".pncore/run-events.jsonl";
}
const SCAN_MAX = 786_432;
export function newAttestationId() {
    return randomUUID();
}
export function appendRunEvent(event, filePath) {
    const rel = filePath ?? defaultRunEventsPath();
    const safe = resolveSafePath(rel);
    if ("error" in safe)
        return { error: safe.error };
    const dir = dirname(safe.resolved);
    if (!existsSync(dir))
        mkdirSync(dir, { recursive: true });
    appendFileSync(safe.resolved, JSON.stringify(event) + "\n", "utf-8");
    return { path: safe.resolved };
}
function parseEvent(line) {
    try {
        const o = JSON.parse(line);
        if (o.kind === "verify" &&
            typeof o.attestationId === "string" &&
            typeof o.run_id === "string") {
            return o;
        }
        if (o.kind === "preflight" &&
            typeof o.preflightId === "string" &&
            typeof o.run_id === "string") {
            return o;
        }
        if (o.kind === "acceptance" && typeof o.run_id === "string") {
            return o;
        }
        return null;
    }
    catch {
        return null;
    }
}
export function readRunEvents(run_id, opts) {
    const rel = opts?.path ?? defaultRunEventsPath();
    const safe = resolveSafePath(rel);
    if ("error" in safe)
        return { error: safe.error };
    if (!existsSync(safe.resolved))
        return { events: [], path: safe.resolved };
    const raw = readFileTail(safe.resolved, SCAN_MAX);
    const kinds = opts?.kinds;
    const matched = [];
    for (const line of raw.split("\n")) {
        const t = line.trim();
        if (!t)
            continue;
        const ev = parseEvent(t);
        if (!ev || ev.run_id !== run_id)
            continue;
        if (kinds && kinds.length > 0 && !kinds.includes(ev.kind))
            continue;
        matched.push(ev);
    }
    const cap = opts?.limit && opts.limit > 0 ? Math.min(opts.limit, 200) : 80;
    return { events: matched.slice(-cap), path: safe.resolved };
}
/**
 * Every verify report in the events file, oldest first. Gates read the whole file: a tail read
 * would let an early red fall out of view (ADR-0035).
 */
export function readAllVerifyReports(filePath) {
    const rel = filePath ?? defaultRunEventsPath();
    const safe = resolveSafePath(rel);
    if ("error" in safe || !existsSync(safe.resolved))
        return [];
    const out = [];
    for (const line of readFileSync(safe.resolved, "utf-8").split("\n")) {
        const t = line.trim();
        if (!t)
            continue;
        const ev = parseEvent(t);
        if (ev && ev.kind === "verify")
            out.push(ev);
    }
    return out;
}
/** Commands that run a test suite. When one is detected for a cwd, acceptance requires it. */
export const TEST_COMMAND_IDS = ["npm_test", "npm_test_full", "pytest"];
/**
 * One verify command in one directory: the unit reports are grouped by for scoring. The directory
 * is its real path and the command is the argv that ran, with the program reduced to its name, so
 * a symlinked cwd, a catalog id and the same command passed as argv share one group (WR-6 part 1b).
 */
export function verifyCommandKey(r, realpath = (p) => realpathDeepest(resolve(p))) {
    const [program = "", ...rest] = r.argv;
    return [realpath(r.cwd), basename(program), ...rest].join("\0");
}
export function gatePassed(report) {
    return report.exitCode === 0 && report.timedOut === false;
}
