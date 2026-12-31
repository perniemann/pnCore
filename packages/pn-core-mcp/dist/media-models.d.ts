/**
 * media_director model binding (WR-42 first part, ADR-0036).
 *
 * The plan pins every generative model the pipeline calls in `pipelineSpec.models`, and produce
 * reports the ones it called in `modelsUsed`. The engine checks both:
 * - an `api` model must be a registry id (ADR-0032) of the declared kind and not retired;
 * - a `local` model (a ComfyUI checkpoint, VAE or LoRA) has no vendor id, so it is pinned by the
 *   sha256 of its weights file instead;
 * - produce may use only models the plan pinned, and an api id retired since planning is refused.
 *
 * The engine does not read local weights or watch the pipeline run: `modelsUsed` is what the
 * model reports. What the check buys is that the report and the plan name the same, real models.
 */
import { type ModelKind } from "./model-registry.js";
export type PinnedModel = {
    id: string;
    kind: ModelKind;
    source: "api" | "local";
    sha256?: string;
};
/** The pinned models of a plan, or why the plan does not pin them. */
export declare function pinnedModels(pipelineSpec: unknown): PinnedModel[] | {
    error: string;
};
/** Why media_director may not enter `step`, or undefined. */
export declare function mediaModelError(step: number, state: Record<string, unknown>): string | undefined;
/** Step 4 needs the media contract the step 3 gate approved (ADR-0039). */
export declare function mediaContractError(step: number, state: Record<string, unknown>): string | undefined;
export type MediaConformFact = {
    status: "green";
    attestationId: string;
} | {
    status: "red";
    attestationId: string;
    findings: string[];
} | {
    status: "missing";
} | {
    status: "no_contract";
};
/** Review needs a green conform on the approved contract when the handler checked it. */
export declare function mediaConformError(step: number, fact: MediaConformFact | undefined): string | undefined;
