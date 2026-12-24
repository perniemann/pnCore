# ADR-0036: Media pipeline models bound to the registry

## Status

Accepted, 2026-12-24. War-room item WR-42 (first part), built under full auto. Extends [ADR-0032](./0032-model-registry.md) (model registry) from routing hints to `media_director` state.

## Context

ADR-0032 made one registry the only place a model id is declared, and `check-model-ids` fails the build on an unknown or retired id in pnCore's own source and content. A `media_director` run was outside that check.

- **The plan pinned models in prose.** `pipelineSpec` was a free string or object. Step 3 told the model to pin checkpoints, VAEs and seeds; nothing read what it wrote. A retired id, a misspelled one, or an image model where the plan needed video passed to produce.
- **Produce reported nothing checkable.** Step 4 closed on `produceComplete: true` and `outputPaths`. Which model made the files was not a state key, so a run could plan one model and generate with another.

## Decision

1. **The plan names its models.** `pipelineSpec.models` lists every generative model the pipeline calls as `{ id, kind, source, sha256? }`. Steps 4 and 5 refuse a plan without it.
2. **An API model is a registry id.** `source: "api"` (the default) needs an id the registry knows, of the declared kind, not retired. The refusal names the registered ids of that kind, so the caller can correct it without a second lookup.
3. **Local weights are pinned by hash.** ComfyUI checkpoints, VAEs and LoRAs have no vendor id. `source: "local"` needs the sha256 of the weights file instead. The registry stays a list of vendor ids.
4. **Produce reports what it called.** Step 5 needs `modelsUsed`, the ids of every model produce called, and refuses any id the plan did not pin. It checks the plan's API ids again, so an id retired between planning and review is refused. Changing a model means planning again at step 3.

## Consequences

- Callers that sent a string `pipelineSpec` are refused at step 4. Step 5 needs `modelsUsed` and `pipelineSpec` in state.
- A new hosted model has to enter the registry, with a source URL, before a run can plan with it. That is the ADR-0032 rule applied to runs.
- The registry holds two media ids today (one video, one image). Runs on other hosted media models wait for their rows.

## Limits

- `modelsUsed` is reported by the model. The engine does not watch the pipeline, call the vendor or read local weights; the hash of a local model is what the plan states. The check makes the plan and the report name the same real models; it does not prove which model made a file.
- Delivered files are not checked. The conform check against a confirmed contract (frame count, resolution, codec, loudness) is the second part of WR-42.

## Alternatives rejected

- **Refuse every id the registry does not list, local weights included.** Every ComfyUI run would fail, and the registry would fill with checkpoint names it cannot source.
- **Accept unknown ids with a warning.** The model reads the warning and moves on; the misspelled id reaches produce.
- **Read the weights file and hash it on the server.** Checkpoints sit outside the workspace and run to tens of gigabytes; the server would need read access to the user's model folders.
