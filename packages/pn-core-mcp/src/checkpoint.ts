/**
 * Checkpoint commit protocol for workflow_state_save commit mode (ADR-0022).
 *
 * One save binds state, run, step, and a handoff line under a revision number:
 *   lock → read prior revision → check expected_revision and run binding → append handoff
 *   line (revision N+1, stateHash) → optional history line (prior state) → atomic state write
 *   (the commit point) → read back → unlock.
 *
 * The state rename is the only commit point. A handoff line whose revision is above the state
 * file's revision is uncommitted (the save was interrupted between the append and the rename);
 * readers ignore it, so an interrupted save leaves the prior state and handoff consistent.
 */

import { createHash, randomBytes } from "crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { dirname } from "path";
import { writeFileAtomic } from "./atomic-write.js";

export const META_KEY = "_pncore";
export const HANDOFF_SUMMARY_LIMIT = 4000;
export const LOCK_STALE_MS = 30_000;

export type CheckpointMeta = {
  revision: number;
  run_id: string;
  step: number;
  savedAt: string;
  stateHash: string;
};

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Hash of the routing state (envelope excluded, key order irrelevant). */
export function hashState(state: Record<string, unknown>): string {
  const { [META_KEY]: _meta, ...rest } = state;
  void _meta;
  return sha256(stableStringify(rest));
}

function parseMeta(value: unknown): CheckpointMeta | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const m = value as Record<string, unknown>;
  if (
    typeof m.revision === "number" &&
    Number.isInteger(m.revision) &&
    typeof m.run_id === "string" &&
    typeof m.step === "number" &&
    typeof m.savedAt === "string" &&
    typeof m.stateHash === "string"
  ) {
    return {
      revision: m.revision,
      run_id: m.run_id,
      step: m.step,
      savedAt: m.savedAt,
      stateHash: m.stateHash,
    };
  }
  return null;
}

/** Split a stored state object into routing state and the persistence envelope. */
export function splitState(raw: Record<string, unknown>): {
  state: Record<string, unknown>;
  meta: CheckpointMeta | null;
} {
  const { [META_KEY]: metaRaw, ...state } = raw;
  return { state, meta: parseMeta(metaRaw) };
}

/** Envelope of a state file, or null when the file is missing, unparsable, or unversioned. */
export function readCheckpointMeta(absPath: string): CheckpointMeta | null {
  if (!existsSync(absPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(absPath, "utf-8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    return splitState(raw as Record<string, unknown>).meta;
  } catch {
    return null;
  }
}

export type CommitErrorCode =
  "REVISION_CONFLICT" | "RUN_MISMATCH" | "LOCKED" | "IO_ERROR" | "PARSE_ERROR";

export type CommitInput = {
  statePath: string;
  handoffPath: string;
  historyPath?: string;
  state: Record<string, unknown>;
  run_id: string;
  step: number;
  summary: string;
  expected_revision?: number;
  /** Required to replace a state file that holds a different run. */
  overwrite_run?: boolean;
};

export type CommitSuccess = {
  ok: true;
  revision: number;
  previous_revision: number;
  run_id: string;
  step: number;
  stateHash: string;
  handoffHash: string;
  path: string;
  handoff_path: string;
  history_path?: string;
  readBack: { revision: number; stateHash: string; run_id: string };
};

export type CommitFailure = {
  ok: false;
  code: CommitErrorCode;
  message: string;
  current_revision?: number;
  current_run_id?: string | null;
};

export type CommitDeps = {
  now?: () => Date;
  lockStaleMs?: number;
  /** Test seam: runs after the handoff append, before the state commit. */
  beforeCommit?: () => void;
  /** Test seam: runs after the state commit, before the read-back. */
  afterCommit?: () => void;
  /** Test seam: runs after a lock is judged stale, before it is taken over. */
  onStaleLock?: () => void;
};

function ensureDir(path: string): void {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

type HandoffEntry = {
  ts: string;
  run_id: string;
  step: number;
  summary: string;
  revision?: number;
  stateHash?: string;
};

/** Append one handoff line (summary capped at HANDOFF_SUMMARY_LIMIT); returns the line written. */
export function appendHandoffLine(path: string, entry: HandoffEntry): string {
  const line = JSON.stringify({ ...entry, summary: entry.summary.slice(0, HANDOFF_SUMMARY_LIMIT) });
  ensureDir(path);
  appendFileSync(path, line + "\n", "utf-8");
  return line;
}

function readLockToken(lockPath: string): string | null {
  try {
    const o = JSON.parse(readFileSync(lockPath, "utf-8")) as { token?: unknown };
    return typeof o.token === "string" ? o.token : null;
  } catch {
    return null;
  }
}

/**
 * Remove the lock judged stale, holding `<lock>.break` (created exclusive) so only one writer
 * breaks it, and only if it is still that file (same inode and mtime). Returns false when
 * another writer is breaking it. A break file left by a crash is cleared once it is stale too.
 */
function breakStaleLock(
  lockPath: string,
  judged: { ino: number; mtimeMs: number },
  staleMs: number,
  now: Date
): boolean {
  const breakPath = `${lockPath}.break`;
  try {
    closeSync(openSync(breakPath, "wx"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    try {
      if (now.getTime() - statSync(breakPath).mtimeMs >= staleMs) unlinkSync(breakPath);
    } catch {
      /* the other breaker finished */
    }
    return false;
  }
  try {
    const current = statSync(lockPath);
    if (current.ino === judged.ino && current.mtimeMs === judged.mtimeMs) unlinkSync(lockPath);
  } catch {
    /* already removed */
  } finally {
    unlinkSync(breakPath);
  }
  return true;
}

/** Take the lock, or return null when a fresh lock is held or another writer is breaking it. */
function acquireLock(
  lockPath: string,
  staleMs: number,
  now: Date,
  onStaleLock?: () => void
): string | null {
  ensureDir(lockPath);
  const token = randomBytes(8).toString("hex");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(lockPath, "wx");
      try {
        writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: now.toISOString(), token }));
      } finally {
        closeSync(fd);
      }
      return token;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    let judged;
    try {
      judged = statSync(lockPath);
    } catch {
      continue;
    }
    if (now.getTime() - judged.mtimeMs < staleMs) return null;
    onStaleLock?.();
    if (!breakStaleLock(lockPath, judged, staleMs, now)) return null;
  }
  return null;
}

function releaseLock(lockPath: string, token: string): void {
  if (readLockToken(lockPath) !== token) return;
  try {
    unlinkSync(lockPath);
  } catch {
    /* already gone */
  }
}

function lockedFailure(lockPath: string, staleMs: number): CommitFailure {
  return {
    ok: false,
    code: "LOCKED",
    message: `Another save holds ${lockPath}; retry after it finishes (stale locks expire after ${Math.round(staleMs / 1000)}s).`,
  };
}

/** Run `fn` under `<statePath>.lock`; LOCKED when another holder has a fresh lock. */
function withStateLock<T>(
  statePath: string,
  deps: CommitDeps,
  fn: (now: Date) => T
): T | CommitFailure {
  const now = (deps.now ?? (() => new Date()))();
  const staleMs = deps.lockStaleMs ?? LOCK_STALE_MS;
  const lockPath = `${statePath}.lock`;
  let token: string | null;
  try {
    token = acquireLock(lockPath, staleMs, now, deps.onStaleLock);
  } catch (err) {
    return { ok: false, code: "IO_ERROR", message: String(err) };
  }
  if (!token) return lockedFailure(lockPath, staleMs);
  try {
    return fn(now);
  } catch (err) {
    return { ok: false, code: "IO_ERROR", message: String(err) };
  } finally {
    releaseLock(lockPath, token);
  }
}

type PriorState = {
  raw: Record<string, unknown> | null;
  meta: CheckpointMeta | null;
  runId: string | null;
  /** File content when the file exists but is not a JSON object. */
  unparsable: string | null;
};

function readPrior(statePath: string): PriorState {
  const empty: PriorState = { raw: null, meta: null, runId: null, unparsable: null };
  if (!existsSync(statePath)) return empty;
  const text = readFileSync(statePath, "utf-8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ...empty, unparsable: text };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ...empty, unparsable: text };
  }
  const raw = parsed as Record<string, unknown>;
  const { meta } = splitState(raw);
  const runId = meta?.run_id ?? (typeof raw.run_id === "string" ? raw.run_id : null);
  return { raw, meta, runId, unparsable: null };
}

/** Commit-mode argument check: run_id, step, and summary together; commit-only keys need them. */
export function commitArgsError(args: {
  run_id?: string;
  step?: number;
  summary?: string;
  expected_revision?: number;
  handoff_path?: string;
  history?: boolean;
  overwrite_run?: boolean;
}): string | null {
  const commitKeys = [args.run_id, args.step, args.summary].filter((v) => v !== undefined).length;
  const commitOnly =
    args.expected_revision !== undefined || args.handoff_path || args.history || args.overwrite_run;
  if ((commitKeys > 0 && commitKeys < 3) || (commitKeys === 0 && commitOnly)) {
    return "Commit mode needs run_id, step, and summary together (expected_revision, handoff_path, history, overwrite_run apply only in commit mode).";
  }
  return null;
}

/**
 * Plain-mode save: no revision, but the same lock as commit mode, and any caller-supplied
 * envelope is dropped so a stale revision cannot be written back.
 */
export function saveStatePlain(
  statePath: string,
  state: Record<string, unknown>,
  deps: CommitDeps = {}
): { ok: true } | CommitFailure {
  return withStateLock(statePath, deps, (): { ok: true } | CommitFailure => {
    // A plain save would drop the revision envelope of a commit-mode file and reset it to 0,
    // which defeats the run guard and the revision check (ADR-0022). Commit mode or a new path.
    const prior = readPrior(statePath);
    if (prior.meta) {
      return {
        ok: false,
        code: "RUN_MISMATCH",
        message: `${statePath} is a commit-mode checkpoint (run ${prior.meta.run_id}, revision ${prior.meta.revision}); save it with run_id, step and summary, or use a different path.`,
        current_revision: prior.meta.revision,
        current_run_id: prior.runId,
      };
    }
    writeFileAtomic(statePath, JSON.stringify(splitState(state).state));
    return { ok: true as const };
  });
}

export function commitCheckpoint(
  input: CommitInput,
  deps: CommitDeps = {}
): CommitSuccess | CommitFailure {
  return withStateLock(input.statePath, deps, (now) => commitLocked(input, deps, now));
}

function commitLocked(
  input: CommitInput,
  deps: CommitDeps,
  now: Date
): CommitSuccess | CommitFailure {
  const prior = readPrior(input.statePath);
  const previousRevision = prior.meta?.revision ?? 0;
  const conflict = (code: CommitErrorCode, message: string): CommitFailure => ({
    ok: false,
    code,
    message,
    current_revision: previousRevision,
    current_run_id: prior.runId,
  });

  if (prior.unparsable != null && input.expected_revision !== 0) {
    return conflict(
      "PARSE_ERROR",
      `${input.statePath} is not a JSON object; pass expected_revision: 0 to replace it (history: true keeps the old bytes).`
    );
  }
  if (input.expected_revision !== undefined && input.expected_revision !== previousRevision) {
    return conflict(
      "REVISION_CONFLICT",
      `expected_revision ${input.expected_revision} but ${input.statePath} is at revision ${previousRevision}. Reload with workflow_state_load and retry.`
    );
  }
  const bodyRun = input.state.run_id;
  if (typeof bodyRun === "string" && bodyRun !== "" && bodyRun !== input.run_id) {
    return conflict(
      "RUN_MISMATCH",
      `state.run_id ${bodyRun} does not match run_id ${input.run_id}.`
    );
  }
  if (prior.runId && prior.runId !== input.run_id && input.overwrite_run !== true) {
    return conflict(
      "RUN_MISMATCH",
      `${input.statePath} holds run ${prior.runId}; saving run ${input.run_id} over it requires overwrite_run: true, or use a different path.`
    );
  }

  const { state: routing } = splitState(input.state);
  const state = { ...routing, run_id: input.run_id };
  const revision = previousRevision + 1;
  const stateHash = hashState(state);
  const savedAt = now.toISOString();

  const handoffLine = appendHandoffLine(input.handoffPath, {
    ts: savedAt,
    run_id: input.run_id,
    step: input.step,
    summary: input.summary,
    revision,
    stateHash,
  });
  const handoffHash = sha256(handoffLine);

  const historyEntry = prior.raw
    ? { revision: previousRevision, run_id: prior.runId, state: splitState(prior.raw).state }
    : prior.unparsable != null
      ? { revision: 0, run_id: null, raw: prior.unparsable }
      : null;
  if (input.historyPath && historyEntry) {
    ensureDir(input.historyPath);
    appendFileSync(
      input.historyPath,
      JSON.stringify({ ts: savedAt, ...historyEntry }) + "\n",
      "utf-8"
    );
  }

  deps.beforeCommit?.();

  const meta: CheckpointMeta = {
    revision,
    run_id: input.run_id,
    step: input.step,
    savedAt,
    stateHash,
  };
  writeFileAtomic(input.statePath, JSON.stringify({ ...state, [META_KEY]: meta }));
  deps.afterCommit?.();

  const back = readPrior(input.statePath);
  const backState = back.raw ? splitState(back.raw).state : null;
  if (
    !back.meta ||
    back.meta.revision !== revision ||
    !backState ||
    hashState(backState) !== stateHash
  ) {
    return {
      ok: false,
      code: "IO_ERROR",
      message: `Read-back of ${input.statePath} does not match revision ${revision}.`,
      current_revision: back.meta?.revision ?? 0,
      current_run_id: back.runId,
    };
  }

  return {
    ok: true,
    revision,
    previous_revision: previousRevision,
    run_id: input.run_id,
    step: input.step,
    stateHash,
    handoffHash,
    path: input.statePath,
    handoff_path: input.handoffPath,
    ...(input.historyPath && historyEntry ? { history_path: input.historyPath } : {}),
    readBack: { revision: back.meta.revision, stateHash, run_id: back.meta.run_id },
  };
}
