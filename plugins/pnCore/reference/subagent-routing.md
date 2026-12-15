# Subagent routing

When to use the harness's subagent tool (Cursor and Claude Code Task: `subagent_type`, optional `model`, `readonly`) with pnCore workflows. Pair with per-step **`suggestedModelTier`** from `workflow_step` — tier hints apply to the **lead session**; subagents should use the table below unless the step explicitly says otherwise.

When `workflow_step` returns **`orchestrationMode`** (`lead` | `light_delegate` | `implementer`), follow rule **`pn-orchestrator-lead`**: pass **`leadModelTier`** / **`sessionModel`** in state; delegate parallel `tasks[]` using **`subagentTierHints`**, not the lead model.

**Resource:** `pn-core://reference/subagent-routing.md`.

## Disambiguation

| Pattern | Use when | Not when |
|---------|----------|----------|
| **Specialist parallel** (`full_dev` step 4, `parallel: true`) | Different domains (frontend + backend) | Same task, competing implementations |
| **Parallel review panel** | One diff, multiple readonly reviewers | Replacing the mandatory checker |
| **Best-of-N** (`best-of-n-runner`) | Same spec, isolated worktrees, objective verify gates | Security/auth paths, single-file edits, shared mutable state |
| **Explore** | Repo search, orient, blast-radius | Implementation or review |

See also: `pn-core://reference/parallel-rules.md`; model tier names and per-harness models in `packages/pn-core-mcp/src/model-tiers.ts` (surfaced via MCP `suggest_model_tier` and `workflow_step` → `suggestedModelTier`).

## Routing table

| Task class | `subagent_type` | Suggested model tier | Notes |
|------------|-----------------|----------------------|-------|
| Repo search / orient | `explore` (quick or medium) | **fast** | Read-only; no writes |
| Scoped implementation slice | `generalPurpose` | **standard** (**premium** for a core build) | One specialist scope from `workflow_step` tasks; see Cost-aware routing |
| Phase checker (maker ≠ checker) | `generalPurpose`, `readonly: true` | **standard** (**premium** for the first review of a risky slice, **fast** for a delta re-review) | Load `pn-review-optimize-loop`; required by `pn-build-gate`; re-derive decisive numbers with its own scripts |
| Bug-pattern review on diff | `bugbot`, `readonly: true` | **standard** | High-risk slices only; parallel with checker |
| Security review on diff | `security-review`, `readonly: true` | **premium** | Auth, RLS, payments; parallel with checker — **augments**, never replaces |
| CI failure triage | `ci-investigator` | **fast** / **standard** | One failing check; readonly |
| Shell / git / npm commands | `shell` | **fast** | Deterministic commands only |
| Same-spec N attempts | `best-of-n-runner` | **standard** per path; **premium** judge | P1 pilot — see `pn-design-variants`; hard verify gates before judge |
| Long-horizon loop lead | Lead session (not Task) | **long_horizon** | Multi-hour `/loop`, escalation queue; see `loop-orchestration-guide.md` |
| Routine loop tick | `explore` or `shell`, readonly | **fast** | CI watch, dependency audit, doc drift — escalate after 2 same failures |

## Escalation queue (cheap → long_horizon)

For scheduled loops ([`loop-catalog/escalation-queue.md`](loop-catalog/escalation-queue.md)):

1. **Default tick:** fast tier (`explore` / `shell`, readonly when possible).
2. **After 2 verification failures** on the same finding (recorded in `.pncore/loops/<id>/STATE.md`): bump lead to **long_horizon** (e.g. claude-fable-5-2) for replanning only; delegate edits to **standard** `generalPurpose` subagents.
3. **Log every escalation** in STATE `Escalations` table; downgrade when verify passes or turn cap hit.

Never start a routine maintainer loop on long_horizon — Fable is for orchestration and escalation, not every tick.

## Parallel review panel (high-risk slices)

When a phase touches **auth, RLS, payments, or secrets**, spawn **in parallel** (same turn):

1. **Checker** — `generalPurpose`, `readonly: true`, pn-reviewer + `pn-review-optimize-loop` (required)
2. **Bugbot** — `bugbot`, `readonly: true`, scoped to phase diff
3. **Security review** — `security-review`, `readonly: true`, scoped to phase diff

Lead agent **synthesizes** the three reports into `docs/audits/checker-YYYY-MM-DD-<slice>.md` (or a sibling `review-panel-*.md`). Do not skip the checker because bugbot or security-review ran.

## Task tool parameters

```text
Task({
  subagent_type: "explore" | "generalPurpose" | "shell" | "bugbot" | "security-review" | "ci-investigator" | "best-of-n-runner",
  readonly: true,          // review/check paths only (checker, bugbot, security-review, ci-investigator)
  model: "<optional>",     // override when tier table differs from lead session
  description: "<short>",
  prompt: "<agent id + scope + skills to load>"
})
```

**When not to delegate:** single-file edits, sequential shared-state work, or tasks the lead can finish in one pass — see `pn-core://reference/prompt-provider-knobs.md` (Subagents).

## Model tier ↔ harness models

`workflow_step` and `suggest_model_tier` name the model of the **active harness** (`harness_detect` precedence: `PNCORE_HARNESS` > process env > workspace folders; Cursor when nothing is detected). Every hint carries `harness`, `model`, `effort` and `harnessSource`; `suggest_model_tier({ harness })` asks for another harness. Source of truth: `HARNESS_MODEL_CATALOG` in `packages/pn-core-mcp/src/model-tiers.ts`; every id is declared in `model-registry.ts` with its status and source. The table below is generated; do not edit it by hand.

<!-- model-table:start (generated from HARNESS_MODEL_CATALOG; npm run sync:model-tables) -->
| pnCore tier | Cursor | Claude Code (`model` + effort) | Codex | Pi |
|-------------|--------|--------------------------------|-------|----|
| **fast** | composer-2.5-fast (alt. gemini-3-flash) | sonnet + low (alt. haiku) | gpt-6.3-astra + low | sonnet + low |
| **standard** | claude-4.6-sonnet-medium-thinking (alt. gpt-5.5-medium) | sonnet + medium | gpt-6.3-astra + medium | sonnet + medium |
| **premium** | claude-opus-4-8-thinking-high | opus + high | gpt-6.3-astra + high | opus + high |
| **premium_thinking** | claude-opus-4-8-thinking-high + MAX | opus + high | gpt-6.3-astra + xhigh | opus + xhigh |
| **long_horizon** | claude-fable-5-2 (alt. claude-opus-4-8-thinking-high) | claude-fable-5-2 + high (alt. opus) | gpt-6.3-astra + xhigh | claude-fable-5-2 + high (alt. opus) |
<!-- model-table:end -->

On Claude Code pass `model` to the Task tool and the effort to the session; Cursor ids carry the effort in the name. MCP `suggest_model_tier` with `role: "orchestrator"` returns **long_horizon**. See `pn-core://reference/loop-orchestration-guide.md`.

## Cost-aware routing

The heaviest tier is a default only where a wrong answer costs a rebuild:

| Work | `suggest_model_tier` role | Tier |
|------|---------------------------|------|
| Core build: the foundation other slices stand on, or a slice with no proven pattern | `core_builder` | premium |
| Skeptic gate (plan or output) | `skeptic` | premium |
| First independent review of a risky slice | `first_reviewer` | premium |
| Builder on a proven foundation | `builder` | standard |
| Checker on a routine slice | `checker` | standard |
| Imports, tooltips, docs, small repairs | `mechanical` | fast |
| Delta re-review (only the fix diff after a first review passed) | `delta_reviewer` | fast |

Escalate a fast or standard worker one tier after two failed verifies on the same finding; never start there.

**Record per-worker cost.** When a worker finishes, it calls `report_usage({ run_id, workflowType, step, workerId, modelTier, requestModel, reasoningEffort, inputTokens, outputTokens, costUsd, path: ".pncore/usage.jsonl" })`. Every `tasks[]` entry from `workflow_step` carries this line. `workflow_run_query({ timeline: true })` rolls it up in `workers[]` and `costUsd`; a cost the harness did not report stays null, never estimated. Budget limits: `pn-budget-cost-monitor`.

## Overrides

- Per-step: `PNCORE_FEATURES.modelTierOverrides` — key `<workflowType>.<step>`
- Global remap: `PNCORE_FEATURES.tierAliases` — e.g. `{"premium_thinking":"premium"}`

## Related rules

- **pn-build-gate** — phase-complete checker + parallel review panel
- **pn-design-variants** — parallel explore (design); **pn-best-of-n** — implementation tournament (P1 pilot)
- **pn-best-of-n** — `/pn-best-of-n`; contract `pn-core://reference/schemas/best-of-n.contract.json`
