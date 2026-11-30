# ADR-0030: Lessons from an autonomous multi-agent build

**Status:** Accepted
**Date:** 2026-11-30

## Context

A long autonomous build ran pnCore on Claude Code with a lead session, builder and reviewer workers, and slices that produced editor assets and measurements rather than code. Ten gaps showed up, in the engine and in the content:

1. `project_kickoff` step 0 assumed an interactive questionnaire. A user who hands over a complete brief and asks not to restate it got the brief read back section by section.
2. `workflow_step` and `suggest_model_tier` named Cursor picker slugs (`claude-opus-4-8-thinking-high`) on every harness. On Claude Code those ids are not what the Task tool or the session takes.
3. Nothing said which work earns the heaviest model, and nothing recorded what each worker cost, so routing could not be checked against spend.
4. Acceptance checks passed that would also have passed on broken input.
5. A blocked tool route surfaced after the build instead of in the first minutes.
6. The slice-verify template assumed `npm test`. Asset and measurement slices had nowhere to put a number, a limit and a control.
7. Reviewers reran the builder's scripts and called that a review.
8. Evidence handling left lossless captures and blind-test keys to chance.
9. Owner decisions were asked without a recommendation and recorded later, or not at all.
10. `/pn-deliver` had no verdict for a slice that passes because the owner decided so, and counted a verify file as if it were a review.

## Decision

1. **Brief path on step 0.** `state.briefProvided: true` with `brief` or `briefPath` on step 0 of `project_kickoff`, `full_dev` and `feature_program` swaps the questionnaire for Brief mode: write the spec from the brief, mark every unstated value `Assumption:`, do not echo the brief, one confirm. `intent: "involved"` refuses it, because involved runs gate every section by contract. Security gaps are assumptions in the confirm, never defaults.
2. **Harness-correct hints.** `HARNESS_MODEL_CATALOG` in `model-tiers.ts` maps each tier to a model id and effort level per harness. `SuggestedModelTier` gains `harness`, `model`, `effort` and `harnessSource`; `exemplar` stays and equals `model`. The harness comes from `harness_detect` precedence, Cursor when nothing is detected; `suggest_model_tier({ harness })` overrides. Claude Code has no MAX mode, so premium and premium_thinking both resolve to `opus` + `high`; the table says so instead of inventing a difference. Codex and Pi rows are exemplars.
3. **Cost-aware roles.** `suggest_model_tier` roles add `core_builder`, `skeptic`, `first_reviewer` (premium), `mechanical` and `delta_reviewer` (fast). `builder` stays standard and means a builder on a proven foundation. Every `tasks[]` entry tells its worker to call `report_usage` with `workerId`, `modelTier` and `costUsd` when it finishes; `report_usage` accepts `modelTier`; the run timeline adds `workers[]` and `costUsd`. A cost the harness did not report stays null.
4. **Controls that must fail.** Every acceptance check names a control, a deliberately broken input or mutation. A check whose control did not fail is WEAK, never PASS. The rule lives in `pn-skeptic-challenge`, the reviewer prompts, `pn-build-gate` and the slice-verify template, and the validator enforces it on verify rows.
5. **Probe as a phase.** `state.probe: true` on the build-entry step (full_dev 3, unreal and godot 2, feature_program 3) returns `workflowPhase: "probe"` until `probeResult` `{ verdict, target, stopRule, minutes, evidence }` arrives. `stop` returns to the plan step. A `go` over 15 minutes is refused: the stop rule ends an overrunning probe. It is a phase on an existing step, not a new step, so step indices, `step=N` references and trajectory goldens hold, as with the `github_issues` phase.
6. **Verify rows for non-code slices.** Verify rows are `cmd` (command, exit, optional `control` + `control_exit`) or `check` (value, limit, unit, `control` + `control_result`, both required). Pointer form: `report:` replaces `verify` when the report holds a table with a Control column. A `cmd` row without a control is a WEAK warning by default and an error under `--require-controls`; an error by default would fail every existing consumer verify file.
7. **Independent reviewers use their own code.** Reviewer prompts require re-deriving the decisive numbers with the reviewer's own scripts and auditing the builder's scripts for checks that pass for the wrong reason.
8. **Evidence policy** in `pn-documentation`: lossless captures stay out of git, compressed copies go in, no large binary lands by accident, blind-test keys sit outside the workspace until the blind answers are committed.
9. **Owner decisions** in `pn-build-gate` and `pn-documentation`: options with one recommendation, short answers accepted, the answer recorded the same turn in the status doc with the owner's words, interpretations read back for confirmation.
10. **Delivery verdicts.** The verifier contract adds `pass_under_decision` (requires `decision_ref`) and `weak`. `/pn-deliver` lists slices whose checker is not an independent task as gaps even when their verify file passes. The slice-verify validator prints WEAK rows, gaps and owner decisions.

## Consequences

- **Positive:** Claude Code runs get ids they can pass to Task. A blocked route costs 15 minutes, not a build. A check that cannot fail is visible as WEAK in the validator output and the delivery pack. Per-worker cost is in the run timeline next to the tier it was routed to.
- **Negative:** `suggest_model_tier` and `workflow_step` responses carry four more fields. Harness detection can be wrong when an MCP child process inherits no harness env and the workspace holds several harness folders; `harnessSource` shows it, `PNCORE_HARNESS` fixes it. Codex and Pi ids are unverified exemplars and go stale like the Cursor ones.
- **Not done:** `resolveSessionModelTier` still matches Cursor slugs only, because `opus` on Claude Code maps to three tiers. Pass `leadModelTier` instead. `resolveTournamentBuilderModel` still names Cursor models; best-of-N runs through Cursor's `best-of-n-runner`. No feature flag overrides catalog rows; the catalog is the one place to bump.

## References

- [ADR-0016: Harness adapters](0016-harness-adapters.md)
- [ADR-0019: Trajectory replay](0019-trajectory-replay.md)
- [ADR-0025: Server-side step sequencing](0025-server-side-step-sequencing.md)
- `pn-core://reference/subagent-routing.md`, `pn-core://reference/slice-verify-template.md`
