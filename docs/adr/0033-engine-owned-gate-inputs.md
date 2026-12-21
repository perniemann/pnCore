# ADR-0033: The engine owns its gate inputs

## Status

Accepted, 2026-12-17. War-room items WR-1 and WR-32, picked by Per on 2026-12-05, built under full auto. Amends ADR-0025 (step sequencing and gate provenance) and ADR-0030 (probe phase). Amended by [ADR-0034](./0034-acceptance-and-routing-read-the-gate-log.md) (2026-12-21): acceptance and routing read the logged gate, and a `revise` verdict never advances.

## Context

ADR-0025 made `workflow_step` serve only steps the engine pointed to and made strict gate records name a `gate_id` from the gate log. Four inputs that decide a gate still came from the model:

- **Gate records were not bound.** A `gate_id` was checked for existence only. One `workflow_confirm` call could back `skepticPassed`, `skepticOutputPassed` and `reviewComplete`, in this run or any other. A gate logged without a verdict passed any verdict (`logged !== undefined`). Eight human-gated keys (`qcPassed`, `signOffConfirmed`, `verdictLocked`, `specConfirmed`, `planConfirmed`, `scopeConfirmed`, `routeConfirmed`, plus `reviewPassed` before ADR-0031) sat outside the checked list and passed on a bare `true` in every mode.
- **Strictness was re-read from state.** `intent === "involved"` turned strict records on per call. A run the user made strict turned lenient when the model dropped `intent` at a later step.
- **Loop caps counted a number the model wrote.** `iterationCount` and `discussionIterations` came from state, and `iterationCapApproved: true` passed every cap and switched off the no-go ticket. A counter reset or one boolean removed the cap in default mode. `workflow-state-schema.md` promised a new approval per cycle; nothing enforced it.
- **The probe phase was self-reported.** A `probeResult: { verdict: "go" }` passed on the first call with no probe served, and the 15-minute budget was checked against the minutes the model typed.

## Decision

1. **One list of human-gated keys.** `GATE_RECORD_KEYS` names every key a human gate sets: `skepticPassed`, `skepticOutputPassed`, `reviewComplete`, `reviewPassed`, `ipClearance`, `qcPassed`, `signOffConfirmed`, `verdictLocked`, `specConfirmed`, `planConfirmed`, `scopeConfirmed`, `routeConfirmed`. Under strict records each must be a `workflow_confirm` record; step text asks for one.
2. **`workflow_confirm` binds the gate.** It takes `run_id`, `workflowType` and `step` and logs them as `run_id`, `workflow_type`, `step`. Under `strictSkepticGates` it refuses a call without them or without `verdict` (`INVALID_GATE`).
3. **Provenance checks the binding.** Under strict records a record is refused unless its logged gate has the same verdict (a gate without a verdict backs nothing), the same `run_id`, the same workflow type, a step at or before the consuming step, and a gate type that fits the key: the two skeptic keys need `gate_type: "skeptic"`, every other key refuses a skeptic gate.
4. **One gate backs one key.** Two keys in one state may not share a `gate_id`. The run log records `gateRecords` (key to `gate_id`) on every served step, and a `gate_id` that backed one key in this run cannot back another.
5. **Intent latches.** The run log records `intent` per served step. Once a step of the run was served with `intent: "involved"`, every later step without it is refused (`INVALID_STATE`).
6. **The engine counts loops.** `getWorkflowStep` takes engine facts: `loopCount` and `capApproved`. The handler derives `loopCount` from the run log (served entries at this step whose `nextStep` went backwards) and ignores the state counter. At the cap the engine returns a cap refusal; the handler answers it only by consuming an `approval_checkpoint` ticket for this run and step, then serves one more cycle. Each extra cycle costs a new ticket. `iterationCapApproved` is retired, and its exemption from the no-go ticket is deleted.
7. **The probe is bound to the run log.** At the build-entry step a `probeResult` counts only after the engine served the probe phase at that step in this run. The server measures minutes from that entry to the first entry served after it (or to now) and its figure replaces the model's. Once served, the probe must be answered: a call that drops `probe` or `probeResult` while the probe is open is refused. The run log records the probe verdict, target and measured minutes.

## Consequences

- A model can no longer reuse one confirmation for several gates, carry a gate into another run, turn a strict run lenient, reset a retry counter, or pass a cap or a probe with a boolean or a typed number. Each case has a test that must refuse.
- `workflow_step` output changes on loop-back steps: instructions no longer ask the model to set a counter, and the cap refusal is `APPROVAL_REQUIRED`. Callers that set `iterationCapApproved` now hit the cap until they pass a ticket.
- Callers under strict records must pass `run_id`, `workflowType`, `step` and `verdict` to `workflow_confirm`. Gates logged before this change carry no binding and no longer back a strict record.
- Everything in decisions 4 to 7 depends on the run log. With `PNCORE_RUN_LOG=""` (an operator setting), sequencing, the latch, probe timing and loop counting switch off, and caps fall back to the state counter. README Honest edges says so. Failing closed when the log is off is WR-33.
- Limits that stay: a `workflow_confirm` record is still invoked by the model, so strict mode proves a bound prompt was issued and what verdict was logged, not that a human answered (WR-2). `approval_checkpoint` stays the hard human gate. In default full-auto mode the new keys still pass on a bare `true`. Whether to probe at all is still the model's plan-time choice.

## Alternatives rejected

- **A gate-type enum per key** (`review`, `qc`, `sign_off`). More contract for no added proof: the binding and single use already stop cross-gate reuse. The skeptic split is kept because a skeptic gate carries different rules (`revise` needs two options and context).
- **Keeping `iterationCapApproved` as an alias for a ticket.** A boolean the model writes is exactly what this ADR removes.
- **Counting loops in state written by the engine.** State is model-writable; the run log has one writer (ADR-0029).
