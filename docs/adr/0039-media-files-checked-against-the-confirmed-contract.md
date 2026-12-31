# ADR-0039: Media files checked against the confirmed contract

## Status

Accepted, 2026-12-31. War-room item WR-42, part 2, second half (the conform check), built under full auto. Amends [ADR-0012](./0012-mcp-dispose-verify.md) (verify catalog), [ADR-0036](./0036-media-pipeline-models-bound-to-the-registry.md) (media models) and [ADR-0038](./0038-gates-bind-the-values-they-approve.md) (approved values).

## Context

`media_director` produce closed on the model's own `produceComplete: true` and `outputPaths`, and review asked a person to read the files. Nothing measured them. A 1280-wide render delivered against a 1920 brief, a 25 fps cut against 24, or a mix 7 LU too loud passed every gate unless the person caught it by eye or ear. The verify catalog held five argv commands with no file argument, so `workflow_verify` could not reach a media file either.

## Decision

1. **The plan confirms a contract.** Step 3 writes `docs/media/<slug>-contract.json` and passes the same JSON as `mediaContract`: one entry per delivered file with the properties it must have (width, height, fps, duration, frame count, video codec, container, audio channels, audio codec, integrated loudness, true-peak ceiling). The plan gate approves it with `approves { shotPlan, pipelineSpec, mediaContract }` (ADR-0038), and strict records require that. Step 4 refuses a plan without a contract.
2. **`media_conform` is a server-owned verify.** `workflow_verify({ run_id, commandId: "media_conform", contract })` reads the contract file and refuses it with `INVALID_GATE` unless the newest plan gate of the run approved exactly that contract. Output paths come only from the contract and must stay inside the workspace. ffprobe reads streams and format (`-count_packets` when a frame count is set); ffmpeg's `ebur128=peak=true` reads loudness when a loudness target is set. The report is a verify event with `commandId: "media_conform"`, `contractDigest` and the findings.
3. **Tolerances are server constants.** fps ±0.01, duration ±0.05 s, integrated loudness ±1 LU, true peak at most 0.1 dB over the ceiling. Sizes, codecs, channels and frame counts are exact. The model sets targets, never the margin.
4. **Review waits for a green conform.** With `disposeVerify` on, `media_director` step 5 refuses unless the newest `media_conform` report on the approved contract is green. A red names its deviations; the fix is a new render at step 4 and a new verify. A plan gate that approved no contract is refused by name.

## Consequences

- Step 4 needs `mediaContract`. Strict runs need `approves` to include it.
- Re-running verify on unchanged files gives the same result, so the newest report deciding does not reopen retry-until-green; only a changed file changes the answer.
- The contract hash is the ADR-0038 primitive; WR-6 part 2's frozen acceptance limits reuse it.

## Limits

- `disposeVerify` defaults off. In default runs nothing measures the files and review stays a person's judgement.
- ffprobe and ffmpeg run outside the verify jail, with server-owned argv, reading files only. The report says `jailed: false`.
- The check measures conformance, not quality. Look, pacing, score and mix stay with `approval_checkpoint` and the person.
- Full decodes of long masters are slow; the server caps each tool at 300 s.
- Not in this change: an acceptance event for media runs (WR-54's shared function), the streamed hash and `manifest_check` entry, and the rewrite of pn-video-lint sections 2 and 5 onto this check.

## Alternatives rejected

- **A catalog argv entry with a file argument.** The model would pick the file and the flags; the contract is what the person confirmed, so paths and targets come from it.
- **Let the model report ffprobe output.** That is the self-graded check this replaces.
- **A vision or audio model as pass or fail.** Rejected unanimously on 2026-12-15: a model grading media is not a measurement.
