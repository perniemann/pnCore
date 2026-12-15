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
export declare const MODEL_KINDS: readonly ["llm", "image", "video", "music", "tts", "stt"];
export type ModelKind = (typeof MODEL_KINDS)[number];
export declare const MODEL_STATUSES: readonly ["current", "unverified", "deprecated", "retired"];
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
export declare const MODEL_REGISTRY: readonly ModelEntry[];
export declare function findModel(id: string): ModelEntry | undefined;
/**
 * Why an id may not be used: unknown, retired, or of another kind. Undefined when it may be.
 * `deprecated` and `unverified` ids pass; the check script reports them separately.
 */
export declare function modelIdProblem(id: string, kind?: ModelKind): string | undefined;
/** Vendor id shapes the check script and the engine look for. */
export declare const MODEL_ID_PATTERN: RegExp;
