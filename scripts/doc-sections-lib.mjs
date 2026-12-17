/**
 * Review stamps for hand-written doc sections.
 *
 * A section is a `##` or `###` heading and everything up to the next heading of the
 * same or higher level. It carries one `<!-- pn:reviewed YYYY-MM-DD -->` stamp.
 * Structure: every mapped section exists and has one valid, non-future stamp.
 * Diff: when a mapped source changes, the section text (stamp included) must change.
 */
import { readFileSync } from "fs";
import { join } from "path";

export const STAMP_RE = /<!-- pn:reviewed (\d{4}-\d{2}-\d{2}) -->/g;

/** @param {string} repoRoot */
export function loadDocSections(repoRoot) {
  return JSON.parse(readFileSync(join(repoRoot, "scripts/doc-sections.json"), "utf8"));
}

/** Section text from its heading line to the next heading of the same or higher level. */
export function extractSection(text, heading) {
  if (text == null) return null;
  const lines = text.split(/\r?\n/);
  let start = -1;
  let level = 0;
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
    if (fence) continue;
    const m = /^(#{2,3}) (.+?)\s*$/.exec(lines[i]);
    if (!m) continue;
    if (start === -1) {
      if (m[2] === heading) {
        start = i;
        level = m[1].length;
      }
    } else if (m[1].length <= level) {
      return lines.slice(start, i).join("\n");
    }
  }
  return start === -1 ? null : lines.slice(start).join("\n");
}

/** @param {string} section */
export function parseStamps(section) {
  return [...section.matchAll(STAMP_RE)].map((m) => m[1]);
}

function isValidDate(s) {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** @param {string} file @param {string[]} sources */
export function matchesSource(file, sources) {
  return sources.some((p) => (p.endsWith("/") ? file.startsWith(p) : file === p));
}

/**
 * Every mapped section exists and holds exactly one valid stamp dated no later than today.
 * @param {{ sections: Array<{id: string, doc: string, heading: string}> }} config
 * @param {(rel: string) => string | null} readDoc
 * @param {string} today YYYY-MM-DD (UTC)
 */
export function checkStructure(config, readDoc, today) {
  const errors = [];
  const ids = new Set();
  for (const s of config.sections) {
    if (ids.has(s.id)) errors.push(`${s.id}: duplicate id`);
    ids.add(s.id);
    const section = extractSection(readDoc(s.doc), s.heading);
    if (section == null) {
      errors.push(`${s.id}: ${s.doc} has no heading "${s.heading}"`);
      continue;
    }
    const stamps = parseStamps(section);
    if (stamps.length !== 1) {
      errors.push(
        `${s.id}: ${s.doc} § ${s.heading} needs exactly one <!-- pn:reviewed YYYY-MM-DD --> stamp, found ${stamps.length}`
      );
      continue;
    }
    if (!isValidDate(stamps[0])) errors.push(`${s.id}: invalid stamp date ${stamps[0]}`);
    else if (stamps[0] > today) errors.push(`${s.id}: stamp ${stamps[0]} is in the future`);
  }
  return errors;
}

/**
 * Sections whose sources changed but whose text (stamp included) did not.
 * @param {{ sections: Array<{id: string, doc: string, heading: string, sources: string[]}> }} config
 * @param {string[]} changedFiles
 * @param {(rel: string) => string | null} readBase
 * @param {(rel: string) => string | null} readHead
 */
export function checkReviewed(config, changedFiles, readBase, readHead) {
  const errors = [];
  for (const s of config.sections) {
    const touched = changedFiles.filter((f) => matchesSource(f, s.sources));
    if (!touched.length) continue;
    const before = extractSection(readBase(s.doc), s.heading);
    const after = extractSection(readHead(s.doc), s.heading);
    if (before == null || after == null || before.trimEnd() !== after.trimEnd()) continue;
    errors.push(
      `${s.id}: ${touched.join(", ")} changed, but ${s.doc} § ${s.heading} did not. ` +
        `Update the section, or bump its <!-- pn:reviewed --> stamp to today if it still holds.`
    );
  }
  return errors;
}

/**
 * Sections whose stamp is older than maxAgeDays.
 * @returns {Array<{id: string, doc: string, heading: string, stamp: string, ageDays: number}>}
 */
export function staleSections(config, readDoc, today) {
  const out = [];
  const now = Date.parse(`${today}T00:00:00Z`);
  for (const s of config.sections) {
    const section = extractSection(readDoc(s.doc), s.heading);
    const stamp = section ? parseStamps(section)[0] : undefined;
    if (!stamp) continue;
    const ageDays = Math.floor((now - Date.parse(`${stamp}T00:00:00Z`)) / 86400000);
    if (ageDays > config.maxAgeDays) out.push({ ...s, stamp, ageDays });
  }
  return out;
}

/** Date of the inline snapshot baked into docs/dashboard/index.html. @param {string | null} html */
export function readDashboardSnapshotDate(html) {
  const m = /data-key="snapshot-label">Snapshot (\d{4}-\d{2}-\d{2})</.exec(html ?? "");
  if (!m) throw new Error("docs/dashboard/index.html: snapshot-label date not found");
  return m[1];
}

/** @param {string | null} html @param {string} today YYYY-MM-DD */
export function dashboardSnapshotAge(html, today) {
  const date = readDashboardSnapshotDate(html);
  const ageDays = Math.floor(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000
  );
  return { date, ageDays };
}
