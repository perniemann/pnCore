# ADR-0038: Gates bind the values they approve

## Status

Accepted, 2026-12-31. War-room item WR-42, part 2, first half (the approval digest), built under full auto. Amends [ADR-0033](./0033-engine-owned-gate-inputs.md) (gate records) and [ADR-0036](./0036-media-pipeline-models-bound-to-the-registry.md) (media models).

## Context

ADR-0033 binds a gate to its run, workflow type, step and gate type. It does not bind the gate to what it approved.

- **The approved value is re-read from state.** `media_director` step 5 reads `pipelineSpec` from the call. Steps 4 and 5 never compared it with the plan that passed the step 3 gate, so a pipeline swapped after approval reached produce. Design re-sends `plan` the same way at steps 2 and 3.
- **A hash taken at the consuming step proves nothing.** It binds what the model sends there, which is the value under suspicion.
- **`source: "local"` skipped the registry for any id.** ADR-0036 pins local weights by sha256 and checks only the shape of the hash. A vendor id, retired ones included, passed as local with any 64 hex characters.

## Decision

1. **`workflow_confirm` takes `approves`.** A map of state key to the exact value the gate approves. The server writes the sha256 of each value (canonical JSON, key order ignored) into the gate record as `approved` and returns it. The model never supplies a digest.
2. **Every later step of the run compares.** A step after the gate's own step refuses with `INVALID_GATE` when a state value differs from what a gate of this run approved. Gates count when the run consumed them (the run log's `gateRecords`) or when their record is in the current state, logged for this run and workflow type, with a verdict other than `revise`.
3. **The newer gate decides, and a record vouches only for its own approval.** When two gates approve one key, the later one in the gate log binds. A record in state must also match its own gate's digest, so an old record cannot carry a value only a newer gate approved.
4. **Re-planning stays legal.** The gate's own step is not bound, so the step that re-plans changes the value and the next gate approves the new one.
5. **Strict records must say what they approved.** Under strict gate records, design `skepticPassed` must approve `plan`, and `media_director` `skepticPassed` must approve `shotPlan` and `pipelineSpec`. The table is `APPROVED_VALUES` in `approval-digest.ts`.
6. **A vendor id is never local weights.** `source: "local"` is refused for any registry id, live or retired, and for any id with a vendor shape (`MODEL_ID_PATTERN`).

## Consequences

- `workflow_confirm` gains one optional parameter; existing calls work unchanged. Gate log entries gain an optional `approved` field.
- Strict design and media runs need `approves` on the plan gate. The step text says so.
- The digest is the shared primitive for the rest of WR-42 part 2 (the conform contract hash) and WR-6 part 2 (frozen acceptance limits).

## Limits

- The digest binds what passed the gate to what gets built. It does not prove a person read the value: the model sends it to `workflow_confirm`, and the verdict is still the model's argument (WR-2).
- In full auto a bare `true` still passes, and a gate without `approves` binds nothing. Strict records close that path; default mode does not.
- A step that drops the key from state is not compared. Steps that need the value refuse its absence on their own.

## Alternatives rejected

- **Hash at the consuming step.** It binds the value the model sends at that step, which is the one that may have changed.
- **Store the approved value itself in the gate log.** Plans run to many kilobytes and the log is tail-read; a digest is enough to compare.
- **Bind every key in state at every gate.** Keys that legitimately change between steps (build output, verify ids) would refuse every run.
