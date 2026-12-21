# ADR-0034: Acceptance and routing read the gate log

## Status

Accepted, 2026-12-21. War-room item WR-45, built under full auto. Amends [ADR-0033](./0033-engine-owned-gate-inputs.md) (gate binding) and [ADR-0012](./0012-mcp-dispose-verify.md) (earned acceptance).

## Context

ADR-0033 bound every gate record to the prompt `workflow_confirm` logged. Two engine decisions did not read that log.

- **Acceptance believed the record.** `full_dev` step 6 set `humanEarned` from the shape of a record. With `disposeVerify` on and strict records off, a record with an invented `gate_id` and a green attestation returned `accepted: true`. A test asserted it.
- **A revise verdict advanced.** Loop-backs tested for a bare `false`. The no-go check read `go_no_go`, a field the model writes and the gate log does not hold, and ran only under strict records. A skeptic gate logged as `revise` passed every consuming step.

## Decision

1. **The verdict decides.** A gate record is a no-go when its verdict is `revise`. `go_no_go` leaves the record: step text no longer asks for it, `"go"` softens nothing, and a `"no_go"` from an older caller still blocks.
2. **The logged verdict wins.** When a record names a `gate_id` in the gate log, the engine uses the logged verdict. Strict records still refuse the mismatch (ADR-0033).
3. **A no-go never advances, in any mode.** A step that consumes a no-go record refuses it (`INVALID_STATE`). A person who accepts the risk has two ways on: a new gate with verdict `conditional_go`, or an `approval_checkpoint` ticket, which the engine validates and consumes.
4. **A no-go on the output loops back.** At `design` step 4 and `engine_feature` step 3 a no-go `skepticOutputPassed` takes the branch `false` takes: back to build, counted from the run log, one ticket per cycle past the cap. The loop itself needs no ticket. Under strict records the gate that sent the run back cannot be used again at that step.
5. **Acceptance runs the provenance check.** The handler checks every gate record against the log in every mode and hands the result to the acceptance computation. A record with no matching, bound, single-use gate adds `<key>_gate_unverified:<gate_id>` and leaves `humanEarned` false. A call without that check counts as unverified.
6. **An unreadable gate log proves nothing.** When the gate log path resolves outside the workspace, strict records are refused. Before, the check was skipped.

Gate records are now checked before the step is computed, so a forged record can no longer spend a loop-cap ticket on its way to a refusal.

## Consequences

- `accepted: true` needs a bound gate for `reviewComplete` and `skepticOutputPassed`, plus the attested verify result. Setups with `disposeVerify` on and strict records off must pass `run_id`, `workflowType`, `step` and `verdict` to `workflow_confirm`, or acceptance stays false.
- Default-mode callers that sent a `revise` record and moved on are refused.
- Loop-back instructions tell the caller to drop `skepticOutputPassed` and `skepticOutputVerdict`; a record issued at a later step is refused at an earlier one under strict records.

## Limits

- `humanEarned` means both gates are bound to a logged prompt. The verdict in that log is still the argument the model passed to `workflow_confirm`, written before the person answers. A human source for it is WR-2.
- In default mode a bare `true` still passes, and a record with an invented `gate_id` still advances a step. It no longer earns acceptance.
- A model that skips the no-go record, returns to an earlier step on its own and confirms a new gate is not counted as a loop. That is WR-51.

## Alternatives rejected

- **Set `humanEarned` only when strict records were on.** Shorter, but it denies acceptance to runs whose gates are bound and logged, and it still never reads the log.
- **Log `go_no_go` with the gate.** Two fields for one decision, with a rule for when they disagree. The verdict already has the three values.
- **Refuse unproven records in default mode.** It turns strict records on for every run. That is a decision about the default, not a repair.
