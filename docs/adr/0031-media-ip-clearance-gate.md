# ADR-0031: IP clearance gate in media_director

## Status

Accepted, 2026-12-15. War-room item WR-43, decided unanimously.

## Context

`media_director` step 1 asks six required topics. Licensing-policy covered commercial use, realistic-person, celebrity and minor risk, and training-data provenance. Nothing asked whether the subject is a third-party character, franchise, trademark or protected design, so a request to recreate one passed without a question. A grill trigger cannot close this: the model decides when a trigger fires.

`reviewPassed` (step 5) sat outside `GATE_RECORD_KEYS`, so a bare `true` passed even under strict gate records. The list itself existed twice, in `skeptic-gate-state.ts` and `step-sequence.ts`.

## Decision

1. Licensing-policy always asks one fixed question on third-party characters, franchises, trademarks and protected designs. Grill rules cannot skip it.
2. The person's answer is a `workflow_confirm` record (gate_type `discovery`) in the new state key `ipClearance`. Step 2 requires it.
3. In every mode, step 2 refuses `ipClearance: false` and any record whose verdict is not `proceed`. A yes continues only with an original design or a license the person names. The gate flags and declines; it never describes the protected design.
4. `GATE_RECORD_KEYS` gains `reviewPassed` and `ipClearance` and becomes one export, imported by `step-sequence.ts`. Under strict gate records both must be structured records whose gate_id is in the gate log.

## Consequences

- A `media_director` caller must send `ipClearance` at step 2. Callers that skipped the question now get `INVALID_STATE`-class step errors.
- In default mode a bare `ipClearance: true` and a bare `reviewPassed: true` still pass. The gate is a forced question, not proof that a person answered it. Strict records (`strictSkepticGates`, or `intent: "involved"`) make the gate_id provenance check apply. WR-2 (human-sourced verdicts) is the path to a gate a model cannot satisfy.
- No new tool, tool parameter, workflow type or URI. `gate_type` reuses `discovery`.

## Alternatives rejected

- **A grill trigger on franchise names.** The model decides whether the trigger fires.
- **A new `gate_type: "licensing"`.** It changes the `workflow_confirm` input schema for no gain over `discovery`.
- **A name list of protected franchises.** It goes stale, misses designs described without a name, and would itself describe what it blocks.
