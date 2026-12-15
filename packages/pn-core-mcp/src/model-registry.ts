/**
 * Model registry (WR-24, ADR-0032): the one place a model id is declared.
 *
 * Every model id in src (outside tests) and in content must have an entry here;
 * `scripts/check-model-ids.mjs` fails the build on an unknown or retired id. TIER_META,
 * HARNESS_MODEL_CATALOG and the tournament paths name ids from this list.
 *
 * `status` is evidence, not opinion:
 * - `current`: confirmed on the vendor or harness page in `sourceUrl` on `checkedOn`.
 * - `unverified`: in use, but no primary source was checked (harness picker ids, gateway ids).
 * - `deprecated`: superseded; still accepted by some surface. Rows should move off it.
 * - `retired`: no longer served. Any use fails the check.
 *
 * Media entries carry no tier. Their `caps` record what the source states (resolution, clip
 * length, native audio); nothing here ranks quality.
 */

import type { ModelTier } from "./model-tiers.js";

export const MODEL_KINDS = ["llm", "image", "video", "music", "tts", "stt"] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];

export const MODEL_STATUSES = ["current", "unverified", "deprecated", "retired"] as const;
export type ModelStatus = (typeof MODEL_STATUSES)[number];

export type ModelEntry = {
  id: string;
  vendor: string;
  kind: ModelKind;
  status: ModelStatus;
  /** ISO date the status was checked against `sourceUrl`; null when never checked. */
  checkedOn: string | null;
  sourceUrl: string | null;
  /** What the source states, e.g. `{ maxResolution: "4K", nativeAudio: true }`. */
  caps?: Readonly<Record<string, string | number | boolean>>;
  /**
   * Tier a session running on this model implies (resolveSessionModelTier). Lets an older id
   * keep its routing after the tier rows move on, without listing it as an exemplar.
   */
  sessionTier?: ModelTier;
  note?: string;
};

const CHECKED = "2026-12-15";

export const MODEL_REGISTRY: readonly ModelEntry[] = [
  // ── Anthropic ──────────────────────────────────────────────────────────────
  {
    id: "claude-fable-5-2",
    vendor: "anthropic",
    kind: "llm",
    status: "current",
    sessionTier: "long_horizon",
    checkedOn: CHECKED,
    sourceUrl: "https://www.anthropic.com/claude/fable",
  },
  {
    id: "claude-fable-5-1",
    vendor: "anthropic",
    kind: "llm",
    status: "deprecated",
    sessionTier: "long_horizon",
    checkedOn: CHECKED,
    sourceUrl: "https://www.anthropic.com/claude/fable",
    note: "Superseded by claude-fable-5-2 (2026-11-09); Claude Code moves saved 5.1 picks to 5.2.",
  },
  {
    id: "claude-fable-5",
    vendor: "anthropic",
    kind: "llm",
    status: "deprecated",
    sessionTier: "long_horizon",
    checkedOn: CHECKED,
    sourceUrl: "https://www.anthropic.com/claude/fable",
    note: "Superseded by claude-fable-5-2.",
  },
  {
    id: "claude-fable-5-preview",
    vendor: "anthropic",
    kind: "llm",
    status: "deprecated",
    checkedOn: null,
    sourceUrl: null,
    note: "Named only as a version-suffix example in orchestration-lead.ts.",
  },
  {
    id: "claude-opus-5-5",
    vendor: "anthropic",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
  },
  {
    id: "claude-sonnet-5-5",
    vendor: "anthropic",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
  },
  {
    id: "claude-opus-4-8",
    vendor: "anthropic",
    kind: "llm",
    status: "deprecated",
    checkedOn: null,
    sourceUrl: null,
    note: "Older Opus generation; kept while the Cursor rows name it.",
  },
  {
    id: "claude-opus",
    vendor: "anthropic",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
    note: "Picker display label, not an API id (orchestration-lead.ts prefix matching).",
  },
  // ── Cursor / Grok Build picker ids (checked against no picker yet) ─────────
  {
    id: "composer-2.5-fast",
    vendor: "cursor",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
  },
  {
    id: "composer-2.5",
    vendor: "cursor",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
  },
  {
    id: "claude-4.6-sonnet-medium-thinking",
    vendor: "cursor",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
  },
  {
    id: "claude-opus-4-8-thinking-high",
    vendor: "cursor",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
  },
  {
    id: "gemini-3-flash",
    vendor: "cursor",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
  },
  {
    id: "gemini-3.1-pro",
    vendor: "cursor",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
  },
  {
    id: "gpt-5.5-medium",
    vendor: "cursor",
    kind: "llm",
    status: "unverified",
    checkedOn: null,
    sourceUrl: null,
  },
  // ── OpenAI ────────────────────────────────────────────────────────────────
  {
    id: "gpt-6.3-astra",
    vendor: "openai",
    kind: "llm",
    status: "current",
    checkedOn: CHECKED,
    sourceUrl: "https://openai.com/index/introducing-gpt-6-3-astra/",
    caps: { persistentModeHours: 24 },
    note: "Persistent mode is a vendor capability. pnCore never schedules on it; workflow_step decides.",
  },
  {
    id: "gpt-5.5",
    vendor: "openai",
    kind: "llm",
    status: "deprecated",
    checkedOn: null,
    sourceUrl: null,
    note: "Left Codex for ChatGPT sign-in on 2026-10-14 per the war-room ledger (2026-12-05); not re-verified.",
  },
  {
    id: "gpt-5.3-codex",
    vendor: "openai",
    kind: "llm",
    status: "deprecated",
    sessionTier: "standard",
    checkedOn: null,
    sourceUrl: null,
    note: "Deprecated in Codex per the war-room ledger (2026-12-05); not re-verified.",
  },
  {
    id: "gpt-5",
    vendor: "openai",
    kind: "llm",
    status: "deprecated",
    checkedOn: null,
    sourceUrl: null,
    note: "Family name in prose (GPT-5.x).",
  },
  // ── Media ─────────────────────────────────────────────────────────────────
  {
    id: "veo-3.1-generate-001",
    vendor: "google",
    kind: "video",
    status: "current",
    checkedOn: CHECKED,
    sourceUrl:
      "https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/veo/3-1-generate-preview",
    caps: { maxResolution: "4K", clipSeconds: "4|6|8", nativeAudio: true },
  },
  {
    id: "gemini-nano-banana-3",
    vendor: "google",
    kind: "image",
    status: "unverified",
    checkedOn: CHECKED,
    sourceUrl: "https://deepmind.google/models/model-cards/nano-banana-3/",
    caps: { layers: true, masks: true, transparency: true, svgOutput: true, upscaleTo: "8K" },
    note: "Released 2026-12-08. No Gemini API id published; the AI Gateway id is google/gemini-nano-banana-3.",
  },
];

const BY_ID: ReadonlyMap<string, ModelEntry> = new Map(MODEL_REGISTRY.map((e) => [e.id, e]));

export function findModel(id: string): ModelEntry | undefined {
  return BY_ID.get(id);
}

/**
 * Why an id may not be used: unknown, retired, or of another kind. Undefined when it may be.
 * `deprecated` and `unverified` ids pass; the check script reports them separately.
 */
export function modelIdProblem(id: string, kind?: ModelKind): string | undefined {
  const e = BY_ID.get(id);
  if (!e) return `unknown model id "${id}": add it to src/model-registry.ts with a sourceUrl`;
  if (e.status === "retired") return `model id "${id}" is retired`;
  if (kind && e.kind !== kind) return `model id "${id}" is kind ${e.kind}, not ${kind}`;
  return undefined;
}

/** Vendor id shapes the check script and the engine look for. */
export const MODEL_ID_PATTERN =
  /\b(?:claude-(?:opus|sonnet|haiku|fable|mythos|\d)[a-z0-9.-]*|gpt-\d[a-z0-9.-]*|gemini-(?:\d|nano-banana)[a-z0-9.-]*|veo-\d[a-z0-9.-]*|composer-\d[a-z0-9.-]*|imagen-\d[a-z0-9.-]*)/g;
