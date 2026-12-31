# Workflow state schema

Canonical schema for the state object passed to `workflow_step`. Clients may persist this (e.g. to `.pncore/workflow-state.json`) to resume after disconnect. See RUNBOOK for when to use workflow_step vs get_command.

## Correlation: `run_id`

- **`run_id`**: UUID string. On the first `workflow_step` call per run, if omitted, the server generates one and returns **`run_id`** on the JSON response. **Echo the same value** on every later `workflow_step`, `report_usage`, `gate_log_append`, and on `approval_checkpoint` when issuing or consuming human-gate tickets.
- **`.pncore/workflow-runs.jsonl`** lines include **`runId`** when run logging is enabled.

## Global optional keys (all workflows)

Orchestrator-lead mode (`orchestrationMode` on `workflow_step` responses). See rule **`pn-orchestrator-lead`** and `pn-core://reference/subagent-routing.md`.

| Key | Type | Role |
|-----|------|------|
| **`leadModelTier`** | `fast` \| `standard` \| `premium` \| `premium_thinking` \| `long_horizon` | Declared lead session tier (preferred over slug matching) |
| **`sessionModel`** | `string` | Optional picker slug; resolved via `TIER_META` exemplars/alternates |
| **`orchestrationIntent`** | `boolean` | Enable light delegation on parallel steps when lead is not `long_horizon` |

Example (long-horizon lead at program step 3):

```json
{ "leadModelTier": "long_horizon", "slices": [], "slicesPlanned": true }
```

Example (premium lead, parallel specialists):

```json
{ "leadModelTier": "premium", "orchestrationIntent": true, "specialistList": ["pn-frontend-developer", "pn-backend-developer"] }
```

---

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | discoverySpec |
| 1 | discoverySpec | plan, skepticPassed, skepticVerdict |
| 2 | plan, skepticPassed, skepticVerdict | assetsComplete |
| 3 | plan, skepticPassed, skepticVerdict, assetsComplete | buildComplete |
| 4 | buildComplete | skepticOutputPassed, skepticOutputVerdict |
| 5 | skepticOutputPassed, skepticOutputVerdict | (summary; no new keys) |

**State shape (design):** `{ request?, discoverySpec?, plan?, skepticPassed?, skepticVerdict?, assetsComplete?, buildComplete?, skepticOutputPassed?, skepticOutputVerdict? }`

- **Loop cap (ADR-0033):** the engine counts how often step 4 returned `nextStep: 3` (skeptic-on-output failed, loop back to build) from this run's entries in the run log. After 2 loop-backs each further cycle needs a `pncoreHumanGateTicket` from `approval_checkpoint` (`workflow_type: "design"`, `workflow_step: 4`, matching `run_id`); the engine consumes one ticket per cycle. Align with the "3 failed attempts rule" in `pn-skeptic-challenge`: 2 unsuccessful skeptic-output cycles ≈ 3 build attempts.
- **iterationCount:** `number`, read only when the run log is off (`PNCORE_RUN_LOG=""`); with the log on, a state counter is ignored. `iterationCapApproved` was retired in ADR-0033: no state key passes a cap.

---

## Full-dev workflow (workflowType: "full_dev")

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | discoverySpec |
| 1 | discoverySpec | priorArt |
| 2 | priorArt | plan, skepticPassed, planArtifactPath, planSummary |
| 3 | plan, skepticPassed | specialistList, routeConfirmed (same step may be invoked twice for phased parallel; see task contract) |
| 4 | specialistList, routeConfirmed | specialistsComplete **or** taskResults (when parallel) |
| 5 | specialistsComplete or taskResults (+ **`mergeComplete: true`** when step 5 returned merge phase) | reviewComplete, skepticOutputPassed |
| 6 | reviewComplete, skepticOutputPassed | (summary; no new keys) |

To enter step 5, state must contain either `specialistsComplete === true` or `taskResults` with an entry for every id in `specialistList`. When **`workflow_step` returns `workflowPhase: "merge"`** at step 5, complete merge work, then call step 5 again with **`mergeComplete: true`** and the same `taskResults` / `specialistList` / `run_id`.

**State shape (full_dev):** `{ run_id?, request?, intent?, discoverySpec?, includeGenerativeMedia?, priorArt?, plan?, planArtifactPath?, planSummary?, skepticPassed?, createGithubIssues?, githubVerticalSlicesComplete?, githubIssuesSkipped?, specialistList?, routeConfirmed?, specialistSequentialComplete?, taskResults?, mergeComplete?, specialistsComplete?, reviewComplete?, skepticOutputPassed?, verifyAttestationIds?, rollingSummary? }`

- **verifyAttestationIds:** `string[]` — `workflow_verify` attestation ids for this run. Every listed id must exist and belong to `run_id`. Step 6 computes acceptance only when `disposeVerify` or `strictSkepticGates` is on, and it scores every `workflow_verify` report of the run, listed or not (ADR-0035). Reports are grouped per command and directory, and the reports on the delivered tree decide: a red on that tree outranks a green retry, whatever `run_id` it was filed under; a command whose only green ran on an earlier tree is `stale_attestation`; a green that changed its own tree is `tree_changed_during_verify`; the server names the directories that need a green catalog test command (`npm_test`, `npm_test_full`, `pytest`): the workspace root, the nearest manifest directory of every path the run changed, and every directory with reports (`required_command_missing:<dir>:<ids>`; free argv never satisfies it, ADR-0037). Groups are keyed by the real cwd and the argv that ran, so a red filed through a symlink or as argv still counts. A report from another git repository than the workspace's is `foreign_tree`. Outside a git repository there is no tree to bind to, so verify is not earned (`tree_unavailable`).

- **includeGenerativeMedia:** `boolean` — captured at step 0 from the pinned discovery question ("Does this run involve generative media beyond standard UI placeholders — campaigns, film, ComfyUI/T2V pipelines?"). When `true`, step 3 includes `pn-generative-media-director` in `specialistList` and step 4 MUST hand its work off to `workflow_step("media_director", 0, {})` rather than load the agent ad-hoc. No prompt-sniffing — explicit flag only.

- **intent:** `"full_auto" | "design_focused" | "involved"` — from pn-new. When `"involved"`, discovery and prior-art steps enforce strict human gates (ask each section, gate on confirmation). Pass through state when advancing steps. The run log records it; once a served step carried `"involved"`, every later step without it is refused (intent latch, ADR-0033).
- **specialistList:** string[] — agent ids in order (e.g. `["pn-frontend-developer","pn-backend-developer"]`).
- **specialistSequentialComplete:** boolean — set `true` after Phase A when step 4 returned phased instructions (group-0 specialists first); must accompany `taskResults` with a non-empty summary for every Phase A specialist before Phase B is returned.
- **taskResults:** Record<string, string> — when step 4 returns `parallel: true` (single-shot or Phase B), required for step 5 with one entry per id in `specialistList`; value = short summary of what that specialist did. During phased flow, populate Phase A ids first, then merge Phase B ids.
- **planArtifactPath:** string — path to full plan file under `docs/plans/` (set at step 2 output). **planSummary:** executive summary for warm state. When feature **`strictPlanSummary`** is enabled (`pn-core://config/features.json` or `PNCORE_FEATURES`), step 3 requires both.
- **mergeComplete:** boolean — set `true` after the merge sub-phase when step 5 returned `workflowPhase: "merge"`.
- **rollingSummary:** optional short string the client may keep in saved state; MCP canonical handoff is **`workflow_handoff_append`** / **`workflow_run_query`** (`kinds: ["handoff"]`).

### Optional GitHub Issues phase (full_dev step 3)

When **`createGithubIssues: true`** is passed into step 3 state (typically alongside outputs from step 2), the first **`workflow_step` response for step 3** may return **`workflowPhase: "github_issues"`** with instructions to run **pn-github-vertical-slices** (official **GitHub MCP** server required). Complete Issue creation or skip, then call **`workflow_step(step=3)` again** with **`githubVerticalSlicesComplete: true`** and the same prior keys (preserve **`intent`** when set).

| Key | Type | Role |
|-----|------|------|
| **createGithubIssues** | boolean | Opt-in from step 2 handoff; triggers gated phase before specialist routing. |
| **githubVerticalSlicesComplete** | boolean | Set after Issues exist or phase skipped — unlocks normal step 3 (specialist selection). |
| **githubIssuesSkipped** | boolean (optional) | Set when MCP unavailable or user declines Issue creation; still set **githubVerticalSlicesComplete** to proceed. |

---

## Task contract (step 4 full_dev)

When `workflow_step` returns `parallel: true` and `tasks`:

- **tasks:** `{ id: string, instruction: string, agentId: string }[]` — each task is one specialist; client may run them in parallel or any order.
- **Required state for step 5:** `taskResults: { [taskId]: string }` with exactly one entry per **specialist id in `specialistList`** (not only per task when phased). Server validates before advancing.
- **Sequential:** If `parallel` is absent or false and instructions are not phased, client runs specialists in order and sets `specialistsComplete: true` (and may optionally set taskResults).
- **Phased parallel:** When instructions say Phase A (sequential) then Phase B (parallel), call `workflow_step("full_dev", 4, state)` again after Phase A with `specialistSequentialComplete: true` and `taskResults` containing every Phase A specialist; the tool then returns Phase B with `parallel: true` and `tasks` for the remaining ids. Merge Phase B summaries into the same `taskResults` before step 5.
- **Single-shot parallel:** Entire `specialistList` shares one positive `parallelGroup` (see `config/specialists.json`); one `parallel: true` response covers all tasks.

---

## Frontend-audit workflow (workflowType: "frontend_audit")

| Step | requiredFromState (to enter step) | State keys produced |
|------|-----------------------------------|---------------------|
| 0 | (none) | scope (optional, from request) |
| 1 | scope | auditComplete, auditPath (optional) |
| 2 | auditComplete | (summary; no new keys) |

**State shape (frontend_audit):** `{ scope?, auditComplete?, auditPath? }`

---

## Image-create workflow (workflowType: "image_create")

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | imageSpec |
| 1 | imageSpec | specConfirmed, imageSpec |
| 2 | specConfirmed, imageSpec | imageComplete, outputPath |
| 3 | imageComplete, outputPath | skepticOutputPassed, skepticOutputVerdict |
| 4 | skepticOutputPassed, skepticOutputVerdict | (summary; no new keys) |

**State shape (image_create):** `{ imageSpec?, specConfirmed?, imageComplete?, outputPath?, skepticOutputPassed?, skepticOutputVerdict? }`. `imageSpec.format` is `"png"` or `"svg"`; an SVG spec also carries `specPath` (Markdown spec under `docs/svg/`). `svg_create` was folded into this workflow in 0.22.0 (ADR-0024).

---

## Visual-tweak workflow (workflowType: "visual_tweak")

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | — |
| 1 | target | target |
| 2 | target | plan, planConfirmed |
| 3 | plan, planConfirmed | tweakComplete |

**State shape (visual_tweak):** `{ target?, plan?, planConfirmed?, tweakComplete? }`

---

## Game-feature workflow (workflowType: "game_feature")

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | — |
| 1 | gameSpec | gameSpec |
| 2 | gameSpec | plan, skepticPassed |
| 3 | plan, skepticPassed | gameFeatureComplete |

**State shape (game_feature):** `{ gameSpec?, plan?, skepticPassed?, gameFeatureComplete? }`

---

## Project-kickoff workflow (workflowType: "project_kickoff")

| Step | requiredFromState (to enter step) | State keys produced |
|------|-----------------------------------|---------------------|
| 0 | (none) | discoverySpec, discoveryPath |
| 1 | discoverySpec | prdPath |
| 2 | discoverySpec, prdPath | designDocPath |
| 3 | discoverySpec, designDocPath | domainDocPath (optional) |
| 4 | discoverySpec, designDocPath | priorArtPath |
| 5 | priorArtPath | stackDocPath?, mcpArchPath?, uiSpecPath? |
| 6 | prdPath, designDocPath, priorArtPath | refsIndexPath |
| 7 | refsIndexPath | (complete; no new keys) |

**State shape (project_kickoff):** `{ discoverySpec?, discoveryPath?, prdPath?, designDocPath?, domainDocPath?, priorArtPath?, stackDocPath?, mcpArchPath?, uiSpecPath?, refsIndexPath? }`

- **discoveryPath:** path to saved discovery spec file (e.g. `docs/discovery/YYYY-MM-DD-<slug>.md`)
- **domainDocPath / stackDocPath / mcpArchPath / uiSpecPath:** optional — only present when the step determines they are applicable

---

## Backend-audit workflow (workflowType: "backend_audit")

| Step | requiredFromState (to enter step) | State keys produced |
|------|-----------------------------------|---------------------|
| 0 | (none) | scope, stackContext |
| 1 | scope, stackContext | apiAuditComplete, apiIssues |
| 2 | apiAuditComplete | securityAuditComplete, securityIssues |
| 3 | securityAuditComplete | dataAuditComplete, dataIssues |
| 4 | dataAuditComplete | errorAuditComplete, errorIssues |
| 5 | errorAuditComplete | perfAuditComplete, perfIssues |
| 6 | perfAuditComplete | (summary; no new keys) |

**State shape (backend_audit):** `{ scope?, stackContext?, apiAuditComplete?, apiIssues?, securityAuditComplete?, securityIssues?, dataAuditComplete?, dataIssues?, errorAuditComplete?, errorIssues?, perfAuditComplete?, perfIssues? }`

- **scope:** string — areas to audit (e.g. `"all"` or `"security,data model"`)
- **stackContext:** string — backend runtime, framework, DB, auth summary
- **\*Issues:** `{ critical: number, major: number, minor: number }` — issue counts by severity per phase; `perfIssues` uses `{ high: number, medium: number, low: number }` (impact levels)

---

## Engine-feature workflow (workflowType: `"engine_feature"`)

Unified entry for UE and Godot. Pass **`state.engine`**: `"unreal"` or `"godot"`.

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | `engine` | discoverySpec, ueVersion/ueMcpServer **or** godotVersion/godotMcpServer |
| 1 | discoverySpec + version + mcpServer | apiProbe, plan, skepticPassed, skepticVerdict |
| 2 | plan, skepticPassed, skepticVerdict | buildComplete |
| 3 | buildComplete | skepticOutputPassed, skepticOutputVerdict |
| 4 | skepticOutputPassed, skepticOutputVerdict | (summary; no new keys) |

**Shared state keys:** `{ request?, engine, discoverySpec?, apiProbe?, plan?, skepticPassed?, skepticVerdict?, buildComplete?, skepticOutputPassed?, skepticOutputVerdict? }`

- **Loop cap (ADR-0033):** the engine counts how often step 3 returned `nextStep: 2` (skeptic-on-output failed) from the run log. After 2 loop-backs each further cycle consumes one `pncoreHumanGateTicket` from `approval_checkpoint` (`workflow_type: "engine_feature"`, `workflow_step: 3`, matching **`run_id`**).
- **iterationCount:** `number`, read only when the run log is off. `iterationCapApproved` is retired (ADR-0033).

### Unreal (`engine: "unreal"`)

**Additional keys:** `ueVersion`, `ueMcpServer`

- **ueVersion:** string — UE version (e.g. `"5.7"`).
- **ueMcpServer:** string — chosen MCP server id per `pn-engine-mcp`.
- **apiProbe:** object — output from `pn-api-probe` scoped to the UE version.

### Godot (`engine: "godot"`)

**Additional keys:** `godotVersion`, `godotMcpServer`

- **godotVersion:** string — e.g. `"4.4"`.
- **godotMcpServer:** string — chosen server id per `pn-engine-mcp`.

---

## FSI analyst draft workflow (workflowType: "fsi_analyst_draft")

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | fsiScope |
| 1 | fsiScope | sourcesValidated, assumptionLog |
| 2 | sourcesValidated, assumptionLog | draftComplete, draftPath |
| 3 | draftComplete, draftPath | qcPassed, qcVerdict, auditVerdict (optional) |
| 4 | qcPassed, qcVerdict | signOffConfirmed |
| 5 | signOffConfirmed | (summary; no new keys) |

**State shape (fsi_analyst_draft):** `{ fsiScope?, sourcesValidated?, assumptionLog?, draftComplete?, draftPath?, qcPassed?, qcVerdict?, auditVerdict?, signOffConfirmed? }`

- **fsiScope:** `{ deliverableType, subject, sourcesAvailable, asOfDate, reviewerRole }` — set at step 0. `deliverableType` is one of: `comps | dcf | earnings-note | market-research | ic-memo | gl-recon | model-audit`.
- **assumptionLog:** string — summary of all `[est.]` items and data gaps enumerated in the sources step. Carried forward into the draft and verified during QC.
- **draftPath:** string — path to the saved draft under `docs/fsi/` (e.g. `docs/fsi/AcmeCorp-dcf-draft.md`).
- **qcVerdict:** string — skeptic challenge verdict from the QC step (proceed / revise).
- **auditVerdict:** `"PASS"` | `"FLAG"` — present when `deliverableType` is `dcf`, `comps`, `ic-memo`, or `model-audit`; output of `pn-financial-model-audit`. Absent otherwise.
- **signOffConfirmed:** `true` — set at step 4 when the reviewer explicitly approves the draft for delivery.

### Gate policy

Steps 0, 3, and 4 are always `gate: "human"`. Step 4 is the mandatory delivery sign-off gate — it enforces the non-advice boundary from `pn-fsi-analyst-discipline` and must not be bypassed. To require `approval_checkpoint` tickets on human gates for this workflow, add `"fsi_analyst_draft"` to `PNCORE_REQUIRE_APPROVAL_FOR_WORKFLOWS`.

---

## Business-strategy workflow (workflowType: "business_strategy")

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | mode, repoPath?, framing |
| 1 | mode, framing | candidates, selectedAngle (idea mode: the engine answers nextStep 2, nothing produced) |
| 2 | framing | evidenceLogPath |
| 3 | evidenceLogPath | frames, includesImplementation |
| 4 | frames, evidenceLogPath | grillComplete |
| 5 | grillComplete | pressureTestVerdict, killCriteria, firstTenCustomers (submitted to step 5 itself) |
| 6 | pressureTestVerdict: "Strong" | skepticVerdict (served only when includesImplementation===true) |
| 7 | pressureTestVerdict: "Strong"; skepticVerdict when includesImplementation===true | verdictLocked |
| 8 | pressureTestVerdict: "Strong", verdictLocked | (delivers artifacts; no new keys) |

**State shape (business_strategy):** `{ mode?, repoPath?, framing?, candidates?, selectedAngle?, evidenceLogPath?, frames?, includesImplementation?, grillComplete?, discussionIterations?, pressureTestVerdict?, killCriteria?, firstTenCustomers?, skepticVerdict?, verdictLocked? }`

- **mode:** `"idea" | "codebase" | "hybrid"` — detected at step 0 or set by `--mode` flag. Any other value is refused. When `"idea"`, the engine routes past codebase intake.
- **repoPath:** string — set when mode is `"codebase"` or `"hybrid"`; path passed to `pn-codebase-to-strategy`.
- **framing:** `{ problem: string, audience: string, hypotheses: string[] }` — produced at step 0.
- **candidates:** `Array<{ id, icp, value_prop_sentence, monetization_hypothesis, evidence_refs: string[] }>` — up to 3 strategic angles from `pn-codebase-to-strategy` (step 1); `evidence_refs` are `file:line` strings.
- **selectedAngle:** string — candidate id chosen via `workflow_confirm` at step 1.
- **evidenceLogPath:** string — path to the run-scoped evidence JSONL (default: `.pncore/workflow-handoff.jsonl`).
- **frames:** `{ market_sizing: string, comps: string, jtbd: string, biz_model: string, risks: string }` — strategic frame produced at step 3.
- **includesImplementation:** boolean — `true` when the strategic frame contains a roadmap or implementation plan; routes a Strong verdict to step 6 (`true`) or step 7.
- **grillComplete:** boolean — set `true` after each grill session at step 4; set `false` when returning to grill from pressure-test (Weak loop).
- **Loop cap (ADR-0033):** the engine counts how often step 5 returned `nextStep: 4` (Weak verdict, loop back to grill) from the run log. After 2 loop-backs each further grill cycle consumes one `pncoreHumanGateTicket` from `approval_checkpoint` (`workflow_type: "business_strategy"`, `workflow_step: 5`, matching `run_id`).
- **discussionIterations:** number, read only when the run log is off. `iterationCapApproved` is retired (ADR-0033).
- **pressureTestVerdict:** `"Strong" | "Weak" | "Pivot"` — from `pn-pressure-test` scorecard at step 5. Pass it to step 5, which routes on it; any other value is refused. Pivot ends the run at step 5 (pivot-path artifact only). Steps 6 to 8 accept only `"Strong"`.
- **killCriteria:** string — conditions that would invalidate the thesis; produced at step 5.
- **firstTenCustomers:** string — who exactly and how to reach them; produced at step 5.
- **skepticVerdict:** `"proceed" | "conditional_go" | "revise"` — from `pn-skeptic-challenge` at step 6. With `includesImplementation: true`, step 7 refuses a missing or `"revise"` verdict; otherwise the key stays unset.
- **verdictLocked:** `true` — set at step 7 after user confirms via `workflow_confirm`.

### Evidence-log JSONL entry (appended at steps 2–3 via `workflow_handoff_append`)

Each entry follows this shape:

```jsonc
{
  "kind": "evidence",
  "run_id": "string",
  "claim": "string",
  "source_url": "string",
  "retrieved_at": "ISO-8601",
  "quote": "string (verbatim from source)",
  "confidence_0_1": 0.0,
  "scorecard_row": "pain | buyer | urgency | differentiation | speed | founder | fatal_flaw | competition | market_size",
  "source_kind": "web | repo | user | doc",
  "companion": "octocode | tavily | brave | exa | fred | alpha_vantage | host_websearch | host_webfetch | host_localsearch | none"
}
```

### Conditional steps

The engine routes both; never call a later step than the `nextStep` it returned.

- **Step 1** with `state.mode === "idea"` returns `nextStep: 2` and asks for no intake. Step 0 returns `nextStep: 2` when `mode: "idea"` is already in state.
- **Step 5** returns `nextStep: 5` until it gets `pressureTestVerdict`. `"Strong"` returns `nextStep: 6` when `includesImplementation === true`, else `nextStep: 7`; `"Weak"` returns 4; `"Pivot"` ends the run.

### Gate policy

Steps 0, 1, 4, 5, 7 are `gate: "human"`. Steps 2, 3, 8 are `gate: "model"`. Step 6 is `gate: "human"` when not skipped.

The verdict-lock step (7) surfaces the evidence log via `workflow_confirm` with three options: **confirm** (lock and deliver), **revise** (return specific rows to grill), **audit** (sample N=3 random citations with verbatim quotes). The workflow guarantees auditable evidence, not absolute truth — truthfulness depends on user spot-check at lock.

---

## Media-director workflow (workflowType: "media_director")

Opt-in deep flow for generative media (campaigns, film, ComfyUI/T2V pipelines). Invoke standalone via `workflow_step("media_director", 0, {})` or as a sub-flow from `full_dev` when `state.includeGenerativeMedia === true`.

| Step | requiredFromState (to enter step) | State keys produced |
|------|-----------------------------------|---------------------|
| 0 | (none) | request, grillTopics? |
| 1 | request | requiredTopics, grillComplete, ipClearance |
| 2 | requiredTopics, grillComplete, ipClearance | briefPath, brief |
| 3 | briefPath, brief | shotPlan, pipelineSpec, mediaContract, skepticPassed |
| 4 | shotPlan, pipelineSpec (with `models`), mediaContract, skepticPassed | produceComplete, outputPaths, modelsUsed |
| 5 | produceComplete, outputPaths, modelsUsed, pipelineSpec | reviewPassed |
| 6 | reviewPassed | (summary; no new keys) |

**State shape (media_director):** `{ run_id?, request?, grillTopics?, requiredTopics?, grillComplete?, ipClearance?, briefPath?, brief?, shotPlan?, pipelineSpec?, mediaContract?, skepticPassed?, produceComplete?, outputPaths?, modelsUsed?, reviewPassed? }`

- **request:** string — deliverable kind from step 0 (stills | video | pipeline | mix) plus any free-form context.
- **ipClearance:** gate record from `workflow_confirm` (gate_type `discovery`) answering the fixed Licensing-policy question on third-party characters, franchises, trademarks and protected designs. Step 2 refuses `false` and any record whose verdict is not `proceed`, in every mode. Under strict gate records a bare `true` is refused and the gate_id must be in the gate log; in default mode a bare `true` passes (ADR-0031).
- **grillTopics:** `boolean | undefined` — `true` forces `pn-grill` on every required topic; `false` skips grill even on weak answers (gate_log_append outcome `grill_skipped_explicit`); omit for adaptive auto-trigger per rules below.
- **requiredTopics:** object — six fields captured at step 1: `purpose`, `audienceGoal`, `visualDirection`, `deliverableContract`, `technicalPipeline`, `licensingPolicy`. Each may be revised by inline grill before step 1 returns.
- **grillComplete:** `true` — set when all six topics are answered AND any triggered grill branches resolved. Step 2 will not advance without this.
- **briefPath:** string — `docs/media/<slug>-brief.md`.
- **shotPlan:** string or object — shot list with prompts + camera/lighting (stills) or segment plan (video).
- **pipelineSpec:** object — pipeline choice (ComfyUI / closed API / hybrid) with pinned checkpoints, VAEs, seeds and dtype, plus `models: [{ id, kind, source, sha256? }]` naming every generative model the pipeline calls (ADR-0036). `kind` is one of `image`, `video`, `music`, `tts`, `stt`, `llm`. `source: "api"` (the default) needs a model-registry id of that kind that is not retired; the refusal names the registered ids. `source: "local"` (ComfyUI checkpoints, VAEs, LoRAs) needs the 64-character sha256 of the weights file. Steps 4 and 5 refuse a plan without it.
- **mediaContract:** object — `{ outputs: [{ path, width?, height?, fps?, durationSec?, frames?, videoCodec?, container?, audioChannels?, audioCodec?, integratedLufs?, truePeakDbtp? }] }`, one entry per delivered file, written to `docs/media/<slug>-contract.json` at step 3 and approved by the plan gate with `approves { shotPlan, pipelineSpec, mediaContract }` (ADR-0039). Step 4 refuses a plan without it. With `disposeVerify` on, `workflow_verify({ run_id, commandId: "media_conform", contract })` reads the file, refuses it unless the newest plan gate of the run approved exactly that contract, and measures every output with ffprobe and ffmpeg ebur128. Tolerances are server constants: fps ±0.01, duration ±0.05 s, integrated loudness ±1 LU, true peak at most 0.1 dB over the ceiling; sizes, codecs, channels and frame counts are exact. Step 5 refuses unless the newest `media_conform` report on the approved contract is green. With `disposeVerify` off nothing measures the files.
- **modelsUsed:** string[] — ids of every model produce called. Step 5 refuses an id that `pipelineSpec.models` does not pin, and an api id retired since planning; pass `pipelineSpec` along. The engine does not read local weights or watch the pipeline: `modelsUsed` is reported, and the check makes the report and the plan name the same registered models.
- **outputPaths:** string[] — generated asset paths under `assets/` (or path from brief).

### Grill trigger rules (step 1, verbatim)

Auto-fire `get_skill('pn-grill')` inline on a required topic when ANY of these is true for that topic's answer:

- blank
- length < 10 characters
- single-word value for `visualDirection` or `purpose`
- contradicts another already-answered topic

Plus:

- `state.grillTopics === true` → grill every topic regardless of answer quality
- `state.grillTopics === false` (explicitly set) → skip grill even on weak answers; emit `gate_log_append { outcome: "grill_skipped_explicit" }`

### Gate policy

Steps 0, 1, 2, 3, 5 are `gate: "human"`. Steps 4 and 6 are `gate: "model"`. Step 5 is the mandatory human review gate against the brief — do not bypass.

---

## Prompt-optimize workflow (workflowType: "prompt_optimize")

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | promptSpec |
| 1 | promptSpec | draft, notes, usage, reviewComplete |
| 2 | draft, reviewComplete | (final prompt; no new keys) |

**State shape (prompt_optimize):** `{ promptSpec?, draft?, notes?, usage?, reviewComplete?, userFeedback? }`

- **promptSpec:** object — questionnaire output from `pn-prompt-optimize` (goal, audience, constraints, success criteria).
- **reviewComplete:** gate record from `workflow_confirm` after user reviews the draft at step 1.
- **userFeedback:** optional string — when provided at step 2, revise draft before final output.

---

## Feature-program workflow (workflowType: "feature_program")

Requires **`featureProgram: true`** in `pn-core://config/features.json` or `PNCORE_FEATURES`. Multi-slice hierarchical orchestration with worktree isolation.

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | discoveryPath, programSlug, programBranch |
| 1 | discoveryPath, programSlug | slices, contractsPath, worktreesConfigPath |
| 2 | slices, contractsPath | slices (with planArtifactPath, planSummary), slicesPlanned |
| 3 | slices, slicesPlanned | slices (updated), taskResults |
| 4 | slices, taskResults | mergeComplete, mergedSlices |
| 5 | mergeComplete | (summary; no new keys) |

**State shape (feature_program):** `{ discoveryPath?, programSlug?, programBranch?, slices?, contractsPath?, worktreesConfigPath?, slicesPlanned?, taskResults?, mergeQueueOrder?, mergeComplete?, mergedSlices? }`

- **slices:** array — each slice: `{ id, title, ownedPaths, dependsOn, contractsProduced, contractsConsumed, planArtifactPath?, planSummary?, verifierReport?, worktreePath?, branch?, status?, runId? }`.
- **contractsPath:** string — `docs/refs/contracts/<programSlug>/`.
- **taskResults:** Record<string, string> — one summary per slice id after step 3.
- **Single-slice hard exit:** step 1 returns stop instruction when only one slice — use `full_dev` instead.

---

## Implementation-tournament workflow (workflowType: "implementation_tournament")

Requires **`bestOfN.enabled: true`** in `pn-core://config/features.json` or `PNCORE_FEATURES`. Competing implementations via isolated worktrees.

| Step | requiredFromState (to enter step) | State keys produced |
|------|----------------------------------|---------------------|
| 0 | (none) | specSummary, verifyCommands, tournamentN, scopeConfirmed |
| 1 | specSummary, verifyCommands, scopeConfirmed | candidates, objectiveGateResults |
| 2 | objectiveGateResults | selectedCandidate (single survivor) **or** advance to judge |
| 3 | objectiveGateResults | selectedCandidate, judgeComplete, auditPath |
| 4 | selectedCandidate, judgeComplete | mergeComplete, taskResults |
| 5 | mergeComplete, selectedCandidate | (hands off to `full_dev` step 5) |

**State shape (implementation_tournament):** `{ specSummary?, verifyCommands?, tournamentN?, scopeConfirmed?, candidates?, objectiveGateResults?, selectedCandidate?, judgeComplete?, auditPath?, mergeComplete?, taskResults?, plan?, skepticPassed?, planArtifactPath?, planSummary?, discoverySpec?, tournamentHandoff? }`

- **verifyCommands:** `{ cmd: string, exit: number }[]` — objective gates (e.g. `npm test`, `npm run lint`).
- **tournamentN:** `2` or `3` — parallel builder count.
- **auditPath:** string — `docs/audits/best-of-n-YYYY-MM-DD-<slug>.json` per `best-of-n.contract.json`.
- **Step 5 handoff:** calls `workflow_step("full_dev", 5, { tournamentHandoff: true, ... })` for review through full_dev step 6.

### Dispose-verify (opt-in)

When **`disposeVerify`** is true (`PNCORE_FEATURES` or `PNCORE_DISPOSE_VERIFY=1`):

- Call **`workflow_verify`** with a catalog `commandId` (`npm_test`, `npm_test_full`, `npm_validate`, `ruff_check`, `pytest`). The server runs argv with **no shell**. `media_conform` is separate: it takes `contract` instead of a cwd command and measures media files (ADR-0039). A red suite is a completed verify (`ok: true`, `exitCode !== 0`).
- Tournament step 2 requires **`verifyAttestationIds`** (or `objectiveGateResults[].attestationId`). The server computes `passed` from attested `exitCode`. Agent-supplied `passed` is ignored. An unlisted red report of the same run for a listed candidate also kills that candidate (ADR-0035).
- **`workflow_step`** may return **`acceptance`**: `{ phasesPassed, verifyEarned, humanEarned, accepted, reasons[], scope? }`. `accepted === false` with `phasesPassed === true` is a first-class result (all candidates red). `scope` (`source` < `static` < `runtime` < `product`) is the strongest evidence the server holds; the server never earns more than `static`. `humanEarned` needs `reviewComplete` and `skepticOutputPassed` records whose gates are bound to this run in the gate log (the strict binding rules below, checked in every mode); otherwise `reasons` names `<key>_gate_unverified:<gate_id>`. It does not prove that a person answered.
- **full_dev step 6** returns `acceptance: "unearned"` (a string, no event written) when neither `disposeVerify` nor `strictSkepticGates` is on; the delivery ledger in the instruction is then the only acceptance record.
- Query attestations with **`workflow_run_query`** (`run_id`). Events live in `.pncore/run-events.jsonl` (`PNCORE_RUN_EVENTS_PATH`).

When **`typedEnvelopes`** is true (`PNCORE_TYPED_ENVELOPES=1`), `taskResults` values for keys starting with `pn-` must be `{ kind: "specialist", specialistId, run_id, summary, filesTouched }` — not a free string. Non-`pn-` keys may remain strings.

Jail: Linux `bwrap` when present. Production does **not** fall back to raw spawn. Opt into no-shell spawn without an OS jail via **`PNCORE_VERIFY_SANDBOX=restricted`**. Vitest uses a `test` backend automatically.

---

## Persistence and resume

- State is client-held by default. To persist: use optional tools `workflow_state_save` and `workflow_state_load` with a path (e.g. `.pncore/workflow-state.json` in the workspace), or persist the state object yourself and pass it to the next session.
- When resuming: call `workflow_step(workflowType, step, state)` with the restored state; server validates and returns the next instruction.

### Resume checklist (outer loop, no daemon)

1. **Locate state:** One resolver serves `workflow_state_save`, `workflow_state_load`, and `project_context`: explicit `path` / `state_path` argument, then `PNCORE_STATE_PATH`, then `.pncore/workflow-state.json`. Every path, absolute or relative, must lie inside the workspace (the MCP process cwd); a path outside it is rejected (`PATH_TRAVERSAL` on save/load, `state_path_rejected` in `project_context.consistency`), never silently replaced by the default. Each save is recorded in `.pncore/state-saves.jsonl`, so `project_context` reports `state_path_diverged` when the newest save went to a different file than the one it reads.
1a. **Check the run binding:** Call `project_context` and read `active_run` and `consistency`. `consistency.ok: false` means the state file, run log (`newer_run_in_log`), handoff log (`handoff_run_mismatch`), or last save disagree; `active_run.run_id` is then `null` and nothing is selected for you. Pass `run_id` (and `state_path` when the state lives elsewhere) explicitly. `drift` covers context-index files only (`drift_scope: "indexed_files"`); `drift: 0` says nothing about run freshness. `step_status` compares the last served step (run log) with the last completed step (handoff log): `in_progress` is normal while a step is being worked; `handoff_skipped` means a `workflow_handoff_append` was missed.
2. **Restore:** Call `workflow_state_load` with the same path, or read the JSON object from disk.
3. **Continue:** Call `workflow_step(workflowType, step, state)` with the **same** `step` you were about to execute (or the step you last completed, per your notes). If the tool errors on missing keys, merge in fields from the prior step before retrying.
4. **Persist after each step:** After user confirmation or model completion of a step, checkpoint in one call: `workflow_state_save({ state, run_id, step, summary, expected_revision })` (commit mode, ADR-0022). It takes `<state>.lock`, checks `expected_revision` (`REVISION_CONFLICT` otherwise) and the bound run (`RUN_MISMATCH`; pass `overwrite_run: true` to replace another run's file), appends the handoff line with revision N+1, writes the state atomically (temp file, fsync, rename; transient Windows rename locks retried), and reads it back. `workflow_state_load` returns `{ state, meta }`; keep `meta.revision` for the next `expected_revision` (0 for a new file). An interrupted commit leaves the prior state authoritative, and `project_context` ignores the orphan handoff line (`handoff_revision_ahead`). Plain mode (state only) still works but writes no revision (`state_unversioned`); use `workflow_handoff_append` separately only when commit mode is unavailable.
5. **Logs (optional):** `.pncore/workflow-runs.jsonl` records step transitions with **`runId`** (`PNCORE_RUN_LOG` to change path or disable with empty env where supported). Use **`workflow_run_query`** (`kinds: ["usage"]`) with `run_id` on `.pncore/usage.jsonl` for token sums. Use **`workflow_run_query` (`kinds: ["handoff"]`)** / **`workflow_handoff_append`** on `.pncore/workflow-handoff.jsonl` for cross-session summaries.

### TTL and rotation

- Workflow state JSON can grow with `taskResults` and discovery blobs. Rotate or archive files between major milestones if needed.
- Human-gate approval tickets (when using opt-in mandatory approval) expire after **24 hours**; stale tickets require a new `approval_checkpoint` call.

---

## Opt-in mandatory approval on human gates

When the MCP server sets **`PNCORE_REQUIRE_APPROVAL_FOR_WORKFLOWS`** to a comma-separated list of `workflowType` values (e.g. `full_dev,project_kickoff`), every **`workflow_step`** whose returned `gate` is **`human`** for those workflows requires a one-time server-issued ticket:

1. User calls **`approval_checkpoint`** with valid `approval_token`, `action_label`, and **`workflow_type` + `workflow_step`** matching the upcoming `workflow_step` call.
2. Response includes **`pncoreHumanGateTicket`**.
3. Call **`workflow_step`** with `state` containing **`pncoreHumanGateTicket`** (alongside normal keys). The server validates and consumes the ticket; reuse the same state object without the ticket key on the next human gate (each gate needs a new checkpoint).

Tickets are stored under **`.pncore/human-gate-tickets.jsonl`** by default (`PNCORE_HUMAN_GATE_TICKETS_PATH` to override). **`PNCORE_APPROVAL_TOKEN`** must be set on the server or checkpoints fail closed.

---

## Loop STATE (scheduled / autonomous loops)

Orthogonal to MCP `workflow_step` state. Used by Cursor `/loop`, catalog templates, and long-running maintainers.

| Path | Purpose |
|------|---------|
| `.pncore/loops/<loop-id>/STATE.md` | Round log, escalations, paste-proof done checklist |
| `.pncore/loops/<loop-id>/config.json` | Optional schedule, turn cap, risk color |
| `.pncore/handoff.md` | Session-end handoff (`/pn-handoff`); not per-loop |

Schema: `pn-core://reference/loop-catalog/STATE-schema.md`. Guide: `pn-core://reference/loop-orchestration-guide.md`.

When a loop advances a plan phase, cross-link `STATE.md` **Current status** with `docs/plans/` and optional `.pncore/workflow-state.json`.

---

## Gate audit log (optional)

Use MCP tool **`gate_log_append`** to append JSON lines (default **`.pncore/gate-log.jsonl`**) with `timestamp`, `gate_type`, `workflowType`, `step`, `outcome`, optional `action_label`, and optional **`run_id`** for audit trails beyond `approval_checkpoint` and workflow run logs.

## Gate verdicts (ADR-0034)

A gate record is `{ verdict, gate_id, confirmed_at }`. In every mode:

- When the `gate_id` is in the gate log, the logged verdict decides, not the one in the record.
- `verdict: "revise"` never advances. At `design` step 4 and `engine_feature` step 3 a `skepticOutputPassed` record with it sends the run back to build and counts as a loop. Every other consuming step refuses it.
- To go on against a `revise`, confirm a new gate with verdict `conditional_go` after the person accepts the risk, or pass an `approval_checkpoint` ticket.
- `go_no_go` is not part of the record. An older caller's `"no_go"` still blocks; `"go"` changes nothing.

## Strict gate records: binding (ADR-0033)

Under strict gate records (`strictSkepticGates` on, or `intent: "involved"`), every human-gated key is a record `{ verdict, gate_id, confirmed_at }` from `workflow_confirm`: `skepticPassed`, `skepticOutputPassed`, `reviewComplete`, `reviewPassed`, `ipClearance`, `qcPassed`, `signOffConfirmed`, `verdictLocked`, `specConfirmed`, `planConfirmed`, `scopeConfirmed`, `routeConfirmed`. `workflow_step` refuses a record unless the gate log holds its `gate_id` with:

- the same `verdict` (a gate logged without a verdict backs nothing);
- `run_id`, `workflow_type` and `step` from the `workflow_confirm` call, matching this run and workflow type, at or before the consuming step;
- a gate type that fits the key: `skepticPassed` and `skepticOutputPassed` need `gate_type: "skeptic"`, every other key refuses a skeptic gate;
- single use: one `gate_id` backs one key, in the same state and across the run (the run log records `gateRecords` per step). A gate that sent the run back from a step does not back that step again.

## Approved values (ADR-0038)

`workflow_confirm` takes `approves`, a map of state key to the exact value the gate approves. The server logs the sha256 of each value in the gate record (`approved`). Every later step of the run refuses a state value that differs from what a gate of this run approved; the newer gate decides, and a record in state vouches only for its own approval. The gate's own step is not bound, so re-planning there works. Under strict gate records, design `skepticPassed` must approve `plan`, and `media_director` `skepticPassed` must approve `shotPlan` and `pipelineSpec`. Limit: the digest binds what passed the gate to what gets built; it does not prove a person read it.

Probe phase: with the run log on, a `probeResult` counts only after the engine served the probe phase at that step in this run, and the server measures the minutes from that entry. Once served, the probe must be answered.

Limit: a `workflow_confirm` record is still invoked by the model. `approval_checkpoint` stays the hard human gate.
