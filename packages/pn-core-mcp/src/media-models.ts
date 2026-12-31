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

import {
  MODEL_ID_PATTERN,
  MODEL_KINDS,
  MODEL_REGISTRY,
  modelIdProblem,
  type ModelKind,
} from "./model-registry.js";
import { parseMediaContract } from "./media-conform.js";

/** Non-global copy: MODEL_ID_PATTERN carries /g, whose lastIndex makes .test stateful. */
const VENDOR_ID = new RegExp(MODEL_ID_PATTERN.source);

export type PinnedModel = {
  id: string;
  kind: ModelKind;
  source: "api" | "local";
  sha256?: string;
};

const SHA256 = /^[a-f0-9]{64}$/i;

function registeredIds(kind: ModelKind): string {
  const ids = MODEL_REGISTRY.filter((e) => e.kind === kind && e.status !== "retired").map(
    (e) => e.id
  );
  return ids.length > 0 ? ids.join(", ") : "none";
}

/** The pinned models of a plan, or why the plan does not pin them. */
export function pinnedModels(pipelineSpec: unknown): PinnedModel[] | { error: string } {
  const models =
    pipelineSpec && typeof pipelineSpec === "object" && !Array.isArray(pipelineSpec)
      ? (pipelineSpec as { models?: unknown }).models
      : undefined;
  if (!Array.isArray(models) || models.length === 0) {
    return {
      error:
        "pipelineSpec.models must list every generative model the pipeline calls: [{ id, kind, source: 'api' | 'local', sha256? }].",
    };
  }
  const out: PinnedModel[] = [];
  for (const [i, raw] of models.entries()) {
    const m = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const id = typeof m.id === "string" ? m.id.trim() : "";
    const kind = m.kind as ModelKind;
    const source = m.source === undefined ? "api" : m.source;
    if (!id) return { error: `pipelineSpec.models[${i}] has no id.` };
    if (!MODEL_KINDS.includes(kind)) {
      return {
        error: `pipelineSpec.models[${i}] (${id}): kind must be one of ${MODEL_KINDS.join(", ")}.`,
      };
    }
    if (source === "api") {
      const problem = modelIdProblem(id, kind);
      if (problem) {
        return {
          error: `pipelineSpec.models[${i}]: ${problem}. Registered ${kind} ids: ${registeredIds(kind)}. Local weights use source 'local' with their sha256.`,
        };
      }
      out.push({ id, kind, source });
    } else if (source === "local") {
      // A vendor id is never local weights: pinning it by any sha256 would skip the registry,
      // including for retired ids (ADR-0038).
      if (MODEL_REGISTRY.some((e) => e.id === id) || VENDOR_ID.test(id)) {
        return {
          error: `pipelineSpec.models[${i}] (${id}): a vendor model id takes source 'api' and is checked against the registry. Source 'local' is for weights files with their own name (checkpoints, VAEs, LoRAs).`,
        };
      }
      const sha = typeof m.sha256 === "string" ? m.sha256.trim() : "";
      if (!SHA256.test(sha)) {
        return {
          error: `pipelineSpec.models[${i}] (${id}): a local model is pinned by the sha256 of its weights file (64 hex characters).`,
        };
      }
      out.push({ id, kind, source, sha256: sha.toLowerCase() });
    } else {
      return { error: `pipelineSpec.models[${i}] (${id}): source must be 'api' or 'local'.` };
    }
  }
  return out;
}

/** Why media_director may not enter `step`, or undefined. */
export function mediaModelError(step: number, state: Record<string, unknown>): string | undefined {
  if (step !== 4 && step !== 5) return undefined;
  const pinned = pinnedModels(state.pipelineSpec);
  if ("error" in pinned) return `Step ${step} blocked: ${pinned.error}`;
  if (step === 4) return undefined;

  const used = state.modelsUsed;
  if (!Array.isArray(used) || used.length === 0) {
    return "Step 5 blocked: modelsUsed must list the id of every model produce called, as pinned in pipelineSpec.models.";
  }
  const byId = new Map(pinned.map((m) => [m.id, m]));
  for (const raw of used) {
    const id = typeof raw === "string" ? raw.trim() : "";
    const m = byId.get(id);
    if (!m) {
      return `Step 5 blocked: modelsUsed names ${JSON.stringify(raw)}, which pipelineSpec.models does not pin. Re-plan at step 3 to change models.`;
    }
  }
  return undefined;
}

/** Step 4 needs the media contract the step 3 gate approved (ADR-0039). */
export function mediaContractError(
  step: number,
  state: Record<string, unknown>
): string | undefined {
  if (step !== 4) return undefined;
  const parsed = parseMediaContract(state.mediaContract);
  return "error" in parsed ? `Step 4 blocked: ${parsed.error}` : undefined;
}

export type MediaConformFact =
  | { status: "green"; attestationId: string }
  | { status: "red"; attestationId: string; findings: string[] }
  | { status: "missing" }
  | { status: "no_contract" };

/** Review needs a green conform on the approved contract when the handler checked it. */
export function mediaConformError(
  step: number,
  fact: MediaConformFact | undefined
): string | undefined {
  if (step !== 5 || fact === undefined || fact.status === "green") return undefined;
  if (fact.status === "no_contract") {
    return "Step 5 blocked: no gate of this run approved a mediaContract. Re-plan at step 3 and confirm the plan with approves { shotPlan, pipelineSpec, mediaContract }.";
  }
  if (fact.status === "missing") {
    return "Step 5 blocked: no media_conform report on the approved contract. Call workflow_verify({ run_id, commandId: 'media_conform', contract: <contract path> }) after produce.";
  }
  return `Step 5 blocked: media_conform ${fact.attestationId} found ${fact.findings.length} deviation(s) from the approved contract: ${fact.findings.slice(0, 5).join("; ")}. Fix the outputs at step 4 and verify again.`;
}
