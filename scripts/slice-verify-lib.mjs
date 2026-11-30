/**
 * Parse and validate slice-verify artifact YAML front matter.
 * Used by scripts/validate-slice-verify.mjs and unit tests.
 */

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { extractFrontMatter, parseSliceVerifyYaml } from "./slice-verify-yaml.mjs";

export { extractFrontMatter, parseSliceVerifyYaml };

const SLICE_ID_RE = /\b(S\d+|Phase[- ]?\d+)\b/gi;
const VERIFY_FILE_RE = /-verify-/i;

const LIMIT_RE = /^(<=|>=|<|>|==)\s*(-?\d+(?:\.\d+)?)$/;
const CONTROL_FAILED = new Set(["failed", "fail"]);
const CONTROL_PASSED = new Set(["passed", "pass"]);

/**
 * Does `value` satisfy `limit` (e.g. "<= 16.7")? Returns null when the limit does not parse.
 * @param {number} value @param {string} limit
 */
export function satisfiesLimit(value, limit) {
  const m = LIMIT_RE.exec(limit.trim());
  if (!m) return null;
  const bound = Number(m[2]);
  switch (m[1]) {
    case "<=":
      return value <= bound;
    case ">=":
      return value >= bound;
    case "<":
      return value < bound;
    case ">":
      return value > bound;
    default:
      return value === bound;
  }
}

/**
 * Hard errors for one verify row. A control that ran and did not fail is WEAK, never PASS.
 * @param {import("./slice-verify-yaml.mjs").VerifyEntry} entry @param {number} i @param {string} fileLabel
 */
function verifyEntryErrors(entry, i, fileLabel) {
  /** @type {string[]} */
  const errors = [];
  const at = `${fileLabel}: verify[${i}]`;
  if (entry.kind === "check") {
    if (entry.value === undefined || Number.isNaN(entry.value)) {
      errors.push(`${at} check '${entry.check}' missing numeric value`);
    }
    if (!entry.limit?.trim()) {
      errors.push(`${at} check '${entry.check}' missing limit (e.g. '<= 16.7')`);
    } else if (entry.value !== undefined && !Number.isNaN(entry.value)) {
      const ok = satisfiesLimit(entry.value, entry.limit);
      if (ok === null) {
        errors.push(`${at} limit '${entry.limit}' must be <=, >=, <, > or == followed by a number`);
      } else if (!ok) {
        errors.push(`${at} check '${entry.check}' FAIL: ${entry.value} not ${entry.limit}`);
      }
    }
    if (!entry.control?.trim()) {
      errors.push(
        `${at} check '${entry.check}' names no control; every check needs a deliberately broken input that must fail`
      );
    } else if (CONTROL_PASSED.has(entry.control_result ?? "")) {
      errors.push(`${at} WEAK: control '${entry.control}' passed, so the check proves nothing`);
    } else if (!CONTROL_FAILED.has(entry.control_result ?? "")) {
      errors.push(`${at} control_result must be 'failed' (got '${entry.control_result ?? ""}')`);
    }
    return errors;
  }
  if (!entry.cmd?.trim()) errors.push(`${at} missing cmd`);
  if (entry.exit === undefined || Number.isNaN(entry.exit)) {
    errors.push(`${at} missing numeric exit`);
  } else if (entry.exit !== 0) {
    errors.push(`${at} exit=${entry.exit} (expected 0 for ship)`);
  }
  if (entry.control?.trim()) {
    if (entry.control_exit === undefined || Number.isNaN(entry.control_exit)) {
      errors.push(`${at} control '${entry.control}' missing numeric control_exit`);
    } else if (entry.control_exit === 0) {
      errors.push(`${at} WEAK: control '${entry.control}' exited 0, so the check proves nothing`);
    }
  }
  return errors;
}

/**
 * Findings that do not block validation by default: WEAK rows (a cmd row with no control),
 * gaps (no independent review) and owner decisions (pass under a recorded decision).
 * @param {ReturnType<typeof parseSliceVerifyYaml>} fm
 * @param {string} [fileLabel]
 */
export function assessSliceVerifyFrontMatter(fm, fileLabel = "slice verify") {
  /** @type {string[]} */
  const weak = [];
  /** @type {string[]} */
  const gaps = [];
  /** @type {string[]} */
  const decisions = [];
  for (const [i, entry] of (fm.verify ?? []).entries()) {
    if (entry.kind === "cmd" && !entry.control?.trim()) {
      weak.push(`${fileLabel}: verify[${i}] WEAK: '${entry.cmd}' names no control that must fail`);
    }
  }
  if (fm.checker?.kind !== "task") {
    gaps.push(
      `${fileLabel}: no independent review (checker.kind=${fm.checker?.kind ?? "missing"}); a verify file is not a review`
    );
  }
  if (fm.owner_decision?.quote?.trim()) {
    const where = fm.owner_decision.status_doc?.trim() ? ` (${fm.owner_decision.status_doc})` : "";
    decisions.push(
      `${fileLabel}: pass under owner decision at ${fm.owner_decision.at ?? "?"}${where}: "${fm.owner_decision.quote}"`
    );
  }
  return { weak, gaps, decisions };
}

/**
 * Pointer form: the report file must exist and hold a table with a Control column.
 * @param {string} projectPath @param {string} report @param {string} fileLabel
 */
export function pointerReportErrors(projectPath, report, fileLabel) {
  const path = join(projectPath, report);
  if (!existsSync(path)) return [`${fileLabel}: report '${report}' not found`];
  const body = readFileSync(path, "utf8");
  const hasControlTable = body
    .split("\n")
    .some((line) => line.trim().startsWith("|") && /\|\s*control\s*\|/i.test(line));
  return hasControlTable
    ? []
    : [`${fileLabel}: report '${report}' has no table with a Control column`];
}

/**
 * @param {ReturnType<typeof parseSliceVerifyYaml>} fm
 * @param {string} [fileLabel]
 * @returns {string[]}
 */
export function validateSliceVerifyFrontMatter(fm, fileLabel = "slice verify") {
  /** @type {string[]} */
  const errors = [];

  if (!fm.program) errors.push(`${fileLabel}: missing front matter key 'program'`);
  if (!fm.slice) errors.push(`${fileLabel}: missing front matter key 'slice'`);
  if (!fm.user_continue?.at)
    errors.push(`${fileLabel}: missing front matter key 'user_continue.at'`);

  const kind = fm.checker?.kind;
  if (!kind) {
    errors.push(`${fileLabel}: missing front matter key 'checker.kind'`);
  } else if (kind === "task") {
    const taskId = fm.checker.task_id?.trim();
    const artifact = fm.checker.artifact?.trim();
    if (!taskId && !artifact) {
      errors.push(
        `${fileLabel}: checker.kind=task requires task_id or checker.artifact (CHECKER-SAME-SESSION)`
      );
    }
  } else if (kind === "USER-SKIP-REVIEW") {
    if (!fm.checker.skip_reason?.trim()) {
      errors.push(`${fileLabel}: checker.kind=USER-SKIP-REVIEW requires skip_reason`);
    }
  } else {
    errors.push(`${fileLabel}: checker.kind must be 'task' or 'USER-SKIP-REVIEW' (got '${kind}')`);
  }

  const pointerForm = Boolean(fm.report?.trim());
  if (!Array.isArray(fm.verify) || fm.verify.length === 0) {
    if (!pointerForm) {
      errors.push(
        `${fileLabel}: 'verify' must list at least one cmd or check row (or set 'report' for the pointer form)`
      );
    }
  } else {
    for (const [i, entry] of fm.verify.entries()) {
      errors.push(...verifyEntryErrors(entry, i, fileLabel));
    }
  }

  if (fm.owner_decision) {
    if (!fm.owner_decision.at?.trim() || !fm.owner_decision.quote?.trim()) {
      errors.push(
        `${fileLabel}: owner_decision requires 'at' and 'quote' (the owner's words, recorded the same turn)`
      );
    }
  }

  const panelRisk = fm.review_panel?.risk?.trim();
  if (panelRisk) {
    const allowed = new Set(["auth", "rls", "payments", "secrets"]);
    if (!allowed.has(panelRisk)) {
      errors.push(
        `${fileLabel}: review_panel.risk must be auth|rls|payments|secrets (got '${panelRisk}')`
      );
    }
    if (kind !== "task") {
      errors.push(
        `${fileLabel}: review_panel requires checker.kind=task (panel augments checker; got '${kind ?? ""}')`
      );
    }
    for (const role of ["bugbot", "security_review"]) {
      const sub = fm.review_panel[role];
      const hasEvidence = Boolean(sub?.task_id?.trim() || sub?.artifact?.trim());
      if (!hasEvidence) {
        errors.push(
          `${fileLabel}: review_panel.${role} requires task_id or artifact when review_panel.risk is set`
        );
      }
    }
  }

  return errors;
}

/** @param {string} content @param {string} [fileLabel] */
export function validateSliceVerifyContent(content, fileLabel = "slice verify") {
  const yaml = extractFrontMatter(content);
  if (!yaml) {
    return [`${fileLabel}: missing YAML front matter (--- block)`];
  }
  const fm = parseSliceVerifyYaml(yaml);
  return validateSliceVerifyFrontMatter(fm, fileLabel);
}

/** @param {string} auditsDir */
export function findSliceVerifyFiles(auditsDir) {
  if (!existsSync(auditsDir)) return [];
  return readdirSync(auditsDir)
    .filter((f) => f.endsWith(".md") && VERIFY_FILE_RE.test(f))
    .sort()
    .map((f) => join(auditsDir, f));
}

/**
 * Extract slice ids from plan markdown (S1, S2, Phase-3, etc.).
 * @param {string} planContent
 * @returns {string[]}
 */
export function extractPlanSliceIds(planContent) {
  const ids = new Set();
  for (const line of planContent.split("\n")) {
    if (!line.includes("|")) continue;
    for (const m of line.matchAll(SLICE_ID_RE)) {
      ids.add(m[1].replace(/\s+/g, "-"));
    }
  }
  return [...ids].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/**
 * @param {string} projectPath
 * @param {{ strictPlan?: boolean, requireControls?: boolean }} [opts]
 */
export function validateSliceVerifyProject(projectPath, opts = {}) {
  const auditsDir = join(projectPath, "docs", "audits");
  const files = findSliceVerifyFiles(auditsDir);
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const weak = [];
  /** @type {string[]} */
  const gaps = [];
  /** @type {string[]} */
  const decisions = [];

  if (files.length === 0 && !opts.strictPlan) {
    return { skipped: true, files: [], errors: [], weak, gaps, decisions };
  }

  /** @type {Map<string, string>} slice -> file */
  const sliceByFile = new Map();

  for (const filePath of files) {
    const label = filePath.split(/[/\\]/).pop() ?? filePath;
    const content = readFileSync(filePath, "utf8");
    const fileErrors = validateSliceVerifyContent(content, label);
    errors.push(...fileErrors);

    const yaml = extractFrontMatter(content);
    if (yaml) {
      const fm = parseSliceVerifyYaml(yaml);
      if (fm.slice) sliceByFile.set(fm.slice, label);
      if (fm.report?.trim()) errors.push(...pointerReportErrors(projectPath, fm.report, label));
      const a = assessSliceVerifyFrontMatter(fm, label);
      weak.push(...a.weak);
      gaps.push(...a.gaps);
      decisions.push(...a.decisions);
    }
  }
  if (opts.requireControls) errors.push(...weak);

  if (opts.strictPlan) {
    const plansDir = join(projectPath, "docs", "plans");
    if (existsSync(plansDir)) {
      const planFiles = readdirSync(plansDir).filter(
        (f) => f.endsWith(".md") && (f.includes("redo") || f.includes("-program"))
      );
      for (const planFile of planFiles) {
        const planPath = join(plansDir, planFile);
        const planContent = readFileSync(planPath, "utf8");
        const sliceIds = extractPlanSliceIds(planContent);
        for (const sliceId of sliceIds) {
          const normalized = sliceId.replace(/\s+/g, "-");
          const hasVerify = [...sliceByFile.keys()].some(
            (s) => s.replace(/\s+/g, "-").toLowerCase() === normalized.toLowerCase()
          );
          const slugMatch = files.some((f) =>
            f.toLowerCase().includes(`-${normalized.toLowerCase()}-verify-`)
          );
          if (!hasVerify && !slugMatch) {
            errors.push(
              `plan ${planFile}: missing slice verify for ${sliceId} (docs/audits/*-${normalized}-verify-*.md)`
            );
          }
        }
      }
    }
  }

  return { skipped: false, files, errors, weak, gaps, decisions };
}
