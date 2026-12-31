# Changelog

All notable changes to pnCore are documented in this file.

## [Unreleased]

## [0.38.0] - 2026-12-31

Media files checked against the confirmed contract (ADR-0039). War-room item WR-42, part 2, second half.

### Added

- **`workflow_verify` `media_conform`.** With `contract`, the server reads the media contract a plan gate of the run approved, measures every file it names with ffprobe and ffmpeg ebur128, and files a verify report with the deviations. Tolerances are server constants (fps ±0.01, duration ±0.05 s, loudness ±1 LU, true peak at most 0.1 dB over the ceiling).

### Changed

- **`media_director` plans confirm a media contract.** Step 3 writes `docs/media/<slug>-contract.json` and passes it as `mediaContract`; the plan gate approves it with `approves { shotPlan, pipelineSpec, mediaContract }`, required under strict records. Step 4 refuses a plan without it.
- **Review waits for a green conform.** With `disposeVerify` on, step 5 refuses unless the newest `media_conform` report on the approved contract is green.

## [0.37.0] - 2026-12-31

Gates bind the values they approve (ADR-0038). War-room item WR-42, part 2, first half.

### Added

- **`workflow_confirm` takes `approves`.** A map of state key to the value the gate approves. The server logs the sha256 of each value in the gate record and returns it.

### Changed

- **A value cannot change after its gate.** Every later step of the run refuses a state value that differs from what a gate of this run approved (`INVALID_GATE`). The newer gate decides; a record in state vouches only for its own approval; the gate's own step stays free, so re-planning works.
- **Strict plan gates must say what they approved.** Under strict gate records, design `skepticPassed` approves `plan`, and `media_director` `skepticPassed` approves `shotPlan` and `pipelineSpec`.

### Fixed

- **A vendor model id no longer passes as local weights.** `source: "local"` is refused for any registry id, retired ones included, and for any vendor-shaped id, so a 64-hex string cannot skip the registry.

## [0.36.1] - 2026-12-28

Involved `full_dev` runs get the full instructions. War-room item WR-55.

### Fixed

- **Involved runs no longer get weaker text than default runs.** Under `intent: "involved"`, `full_dev` steps 1, 2, 3 and 5 served hand-written copies that had drifted: step 5 lacked "run verify again after the last change", step 3 lost the `includeGenerativeMedia` opt-in rule, `optInOnly`, the parallel-group routing and the `media_director` handoff, steps 1 and 2 lost the project-context updates. They now serve the base instruction plus one suffix that asks for explicit confirmation and keeps `intent: "involved"`. Step 0 keeps its section-by-section discovery text.

## [0.36.0] - 2026-12-28

The server decides which directories must be green (ADR-0037). War-room item WR-6, part 1b.

### Changed

- **Step 6 names the directories that need a green test command.** The workspace root, the nearest manifest directory of every path the run changed, and every directory with reports. A green lint in a scratch manifest or a test in the smallest package no longer stands in for the suite (`required_command_missing:<dir>:<ids>`). Free argv never satisfies a requirement.
- **The workspace repository is the delivered tree.** A report from a nested repository or another git tree is `foreign_tree` and earns nothing.
- **Only the workspace `.pncore/` leaves the tree digest.** A nested `.pncore/` directory is ordinary content.

### Fixed

- **A red can no longer hide behind another spelling.** Reports group by the real cwd and the argv that ran, so a red filed under another run_id through a symlinked cwd or as free argv counts against the catalog green.

### Removed

- **`loadGateReport`.** It had no production caller left.

## [0.35.0] - 2026-12-24

Media pipeline models bound to the registry (ADR-0036). War-room item WR-42, first part.

### Changed

- **`media_director` plans pin their models in state.** `pipelineSpec.models` lists every generative model as `{ id, kind, source, sha256? }`. An API model needs a registry id of the declared kind that is not retired; the refusal names the registered ids. Local weights (ComfyUI checkpoints, VAEs, LoRAs) are pinned by the sha256 of the file. Steps 4 and 5 refuse a plan without the list, including a plain-string `pipelineSpec`.
- **Produce reports the models it called.** Step 5 needs `modelsUsed` and refuses an id the plan did not pin, or an API id retired since planning.

## [0.34.0] - 2026-12-24

Verify evidence is the run's whole record on the delivered tree (ADR-0035). War-room item WR-6, first part.

### Added

- **`workflow_verify` reports name their tree.** Each report carries `subject: { headSha, treeDigest }`, read by the server before the spawn, and `treeChanged: true` when the command changed the tree it ran on. Nothing is written to git.

### Changed

- **`full_dev` step 6 scores every verify report of the run.** `verifyAttestationIds` is a must-include list, no longer the whole evidence. Per command and directory, the reports on the delivered tree decide: a red there outranks a green retry, whatever `run_id` it was filed under; a green from an earlier tree is `stale_attestation`.
- **A detected test command must be green.** Where `npm_test`, `npm_test_full` or `pytest` is detected, a green lint alone no longer earns verify (`required_command_missing`).
- **Outside a git repository verify is not earned** (`tree_unavailable`).

### Fixed

- **A listed green no longer hides an unlisted red.** Tournament step 2 also kills a candidate on an unlisted red of the same run.
- **Gate checks read the whole events file.** A tail read could drop an early red.

## [0.33.0] - 2026-12-21

Acceptance and routing read the gate log (ADR-0034). War-room item WR-45.

### Changed

- **A `revise` gate never advances, in any mode.** The consuming step refuses the record. At `design` step 4 and `engine_feature` step 3 it sends the run back to build and counts toward the loop cap. Going on against it takes a new gate with verdict `conditional_go` or an `approval_checkpoint` ticket.
- **The logged verdict decides.** A record whose `gate_id` is in the gate log takes the verdict logged there.
- **Gate records are checked before the step is computed.** A forged record no longer spends a loop-cap ticket before it is refused.

### Fixed

- **`humanEarned` no longer comes from the shape of a record.** With `disposeVerify` on and strict records off, an invented `gate_id` returned `accepted: true`. Both delivery gates now need a gate bound to this run; `reasons` names each one that is not.
- **Strict records fail closed when the gate log path is unsafe.** The check was skipped.
- **A looped gate is spent.** Under strict records the gate that sent the run back cannot back the same step again.

### Removed

- **`go_no_go` in gate records.** Step text asks for `{ verdict, gate_id, confirmed_at }`. A `"no_go"` from an older caller still blocks. The skeptic report contract keeps its own `go_no_go`.

## [0.32.0] - 2026-12-21

`business_strategy` routes in code, not in instruction text (ADR-0004 amendment). War-room item WR-39, picked by Per on 2026-12-17.

### Changed

- **Step 5 takes the verdict.** It returns `nextStep: 5` until `pressureTestVerdict` arrives, then routes: Weak to step 4, Pivot to the end of the run, Strong to step 6 when `includesImplementation` is `true`, else to step 7. Callers that sent the verdict to step 6 are refused and told where to send it. Under `PNCORE_REQUIRE_APPROVAL_FOR_WORKFLOWS` the verdict call is a second human-gated step and needs its own ticket.
- **Steps 6 to 8 accept only a Strong verdict.** With `includesImplementation: true`, steps 7 and 8 also need a `skepticVerdict` of `proceed` or `conditional_go`.
- **Unknown routing values are refused.** `mode` outside `idea`, `codebase`, `hybrid` and verdicts outside `Strong`, `Weak`, `Pivot` return `INVALID_STATE`.

### Fixed

- **Idea mode runs.** Step 0 told the caller to call step 2 while the engine allowed only step 1. Step 1 now returns `nextStep: 2` for `mode: "idea"`, and step 0 does when the mode is already known.
- **Weak and Pivot verdicts no longer pass by following the instructions.** The text sent the verdict past the step that routes it, so the grill loop and its cap never ran.

### Added

- **Instruction routing test.** It fails when a step instruction names a later step the step table does not point to, or tells the caller to skip a step.
- **Idea-mode trajectory fixture**, recorded through the handler with the run log on; the weak-loop fixture is re-recorded on the new route.

### Removed

- **`skepticVerdict: "skipped"`.** The engine does not serve step 6 when there is no plan to check, so there is no verdict to fake.

## [0.31.0] - 2026-12-17

The engine owns its gate inputs (ADR-0033). War-room items WR-1 and WR-32, picked by Per on 2026-12-05.

### Added

- **Gate binding on `workflow_confirm`.** New `run_id`, `workflowType` and `step` arguments are logged with the gate. Under `strictSkepticGates` the call needs them and `verdict`.
- **Intent latch.** The run log records `intent` per step; once a run was served with `intent: "involved"`, a later step without it is refused.
- **Run-log fields.** Served entries carry `intent`, `gateRecords` (key to `gate_id`) and `probe` (verdict, target, server-measured minutes).

### Changed

- **Strict gate records are bound.** A record needs a logged gate with the same verdict, run, workflow type, a step at or before the consuming step, and a fitting gate type (skeptic keys need a skeptic gate; other keys refuse one). One `gate_id` backs one key per run. A gate logged without a verdict backs nothing.
- **Every human-gated key is checked.** `qcPassed`, `signOffConfirmed`, `verdictLocked`, `specConfirmed`, `planConfirmed`, `scopeConfirmed` and `routeConfirmed` join `GATE_RECORD_KEYS`; step text asks for a gate record.
- **Loop caps count served loop-backs.** `design`, `engine_feature` and `business_strategy` caps read the run log, not `iterationCount` or `discussionIterations`. Each cycle past the cap consumes one `approval_checkpoint` ticket; the refusal is `APPROVAL_REQUIRED`.
- **Probe phase bound to the run log.** A `probeResult` counts only after the engine served the probe at that step; the server measures the minutes and an open probe must be answered.

### Removed

- **`iterationCapApproved`.** No state boolean passes a loop cap or exempts a no-go record from its ticket.

## [0.30.0] - 2026-12-15

One model registry, checked (ADR-0032). War-room item WR-24, widened and decided unanimously on 2026-12-15.

### Added

- **`src/model-registry.ts`.** Every model id is declared once with kind (`llm`, `image`, `video`, `music`, `tts`, `stt`), status (`current`, `unverified`, `deprecated`, `retired`), check date and source. First media entries: `veo-3.1-generate-001` (current) and Nano Banana 3 (`unverified`: no Gemini API id published).
- **`check-model-ids` in `validate`.** An unknown or retired id in engine source or canonical content fails CI. Deprecated uses and never-checked entries are reported, not failed.
- **Generated tier table.** `subagent-routing.md` embeds the tier-by-harness table built from `HARNESS_MODEL_CATALOG` (`npm run sync:model-tables`); a vitest drift test fails when they differ.

### Changed

- **Model rows refreshed.** Claude Code and Pi `long_horizon`: `claude-fable-5-2`. Codex, every tier: `gpt-6.3-astra` with its effort level. Cursor rows stay `unverified` until checked against the picker.
- **Tournament builders resolve per harness.** Path ids are Cursor picker ids and apply only on Cursor; Claude Code, Codex and Pi get their own row for the capped tier.
- **Hand-kept model tables removed** from `loop-orchestration-guide.md`, `RUNBOOK.md` and `pn-create-workflow-roadmap`; they point at the generated table.
- **Older session ids keep their routing.** `sessionTier` in the registry maps `claude-fable-5-1` and `gpt-5.3-codex` sessions to their tiers without listing them as exemplars.

## [0.29.0] - 2026-12-15

IP clearance gate in `media_director` (ADR-0031). War-room item WR-43, decided unanimously on 2026-12-15.

### Added

- **`ipClearance` state key.** Licensing-policy at `media_director` step 1 always asks whether the subject uses third-party characters, franchises, trademarks or protected designs. The answer is a `workflow_confirm` record (gate_type `discovery`). Step 2 requires it and refuses `false` or any verdict other than `proceed`, in every mode. A yes continues only with an original design or a named license.

### Changed

- **`reviewPassed` is a gate record under strict records.** It joins `GATE_RECORD_KEYS`, so `intent: "involved"` or `strictSkepticGates` refuses a bare `true` and checks its gate_id against the gate log. `GATE_RECORD_KEYS` is one export; `step-sequence.ts` no longer keeps a copy.
- **Limit:** in default mode a bare `true` still passes both keys. The gate forces the question; it does not prove a person answered it.

## [0.28.0] - 2026-12-15

Media surface pruned, and its limit published. War-room item WR-44, decided unanimously on 2026-12-15.

### Removed

- **`pn-image-prompt-engineering`** (skills 142 to 141). Its prompt layering moves into `pn-cinematography-lighting`, which every caller already loaded with it. `get_skill("pn-image-prompt-engineering")` returns `NOT_FOUND` with the replacement named. The dead generator syntax goes with it; model names belong in the model registry, not in craft skills. ADR-0024 addendum.

### Changed

- **`pn-tts` is routed.** `media_director` step 1 loads it when narration or voice-over is in scope, and the media director agent lists it. Before, only other skills pointed at it.
- **`pn-cinematography-lighting` declines third-party characters, franchises and trademarks.** Design an original instead.
- **README Honest edges has a generative-media row.** `media_director` gates the brief, the plan and the output on a person's approval. It does not check delivered files, render film, compose scores or run GPU infrastructure.

## [0.27.2] - 2026-12-01

### Fixed

- **`pn-core-install --help` installed into a folder named `--help`.** Every argument outside the known flags was taken as the target directory, so `--help`, `-h` or a typo such as `--with-mcp` created that folder and installed pnCore into it. `--help` and `-h` now print usage and exit 0; any other unknown option exits 2 with usage and writes nothing.

## [0.27.1] - 2026-12-01

Install with one agent prompt; the documented install command started the server instead of the installer.

### Fixed

- **The install command ran the MCP server.** `npx github:perniemann/pnCore plugin-install` names no bin, so npx ran the default bin `pn-core` and passed `plugin-install` as an ignored argument. In a terminal the TTY guard exited; in an agent's piped shell the server waited forever. Every install line now reads `npx -y --package=github:perniemann/pnCore -- pn-core-install`, in the README, `plugins/pnCore/README.md`, `docs/companion-mcp-catalog.md`, `docs/folder-structure.md` and `harness-matrix.md`. `-y` skips the npx prompt an agent cannot answer. `check-doc-inventory` now requires the new command in the companion catalog and forbids the old one.

### Changed

- **README Install leads with an agent prompt.** Paste it into Cursor, Claude Code, Codex or Pi: it checks Node 22, runs the installer for the harness it is running in with `--with-mcp-config`, lists the files and says what to restart. After the restart it calls `health`. Two turns, because an agent cannot load an MCP server into its own session. The manual paths stay below it.

## [0.27.0] - 2026-11-30

Ten lessons from a long autonomous multi-agent build (ADR-0030). No new tools, skills, commands or workflow types.

### Added

- **Brief-provided discovery.** `briefProvided: true` with `brief` or `briefPath` on step 0 of `project_kickoff`, `full_dev` and `feature_program` writes the spec from the brief, marks every unstated value `Assumption:` and replaces the per-section gates with one confirm. `intent: "involved"` refuses it. `pn-discovery-questionnaire` gains Brief mode.
- **Probe phase.** `probe: true` on the build-entry step (full_dev 3, engine_feature 2, feature_program 3) serves `workflowPhase: "probe"`: a feasibility probe of the riskiest tool route or performance ceiling, 15 minutes at most, with a stop rule written first. `probeResult.verdict: "stop"` returns to the plan step; a `go` over 15 minutes is refused. Step indices do not change.
- **Cost-aware roles** for `suggest_model_tier`: `core_builder`, `skeptic` and `first_reviewer` (premium), `mechanical` and `delta_reviewer` (fast); `builder` (standard) now means a builder on a proven foundation.
- **Per-worker cost.** Every `tasks[]` instruction asks the worker to call `report_usage` with `workerId`, `modelTier` and `costUsd` when it finishes. `report_usage` accepts `modelTier`; `workflow_run_query` timelines add `workers[]` and `costUsd` (null when nothing reported a cost).
- **Verify rows for non-code slices.** Slice verify files take `check` rows (value, limit, unit, control, control_result), controls on `cmd` rows (`control`, `control_exit`), a pointer form (`report:` to a report whose table has a Control column) and `owner_decision` (`at`, `quote`, `status_doc`). `validate-slice-verify` prints WEAK rows, gaps and owner decisions; `--require-controls` fails WEAK rows.
- **Evidence policy and owner decisions** in `pn-documentation`; owner-decision asking in `pn-build-gate`.

### Changed

- **Model hints name the active harness's models.** `workflow_step` and `suggest_model_tier` resolve the harness (`PNCORE_HARNESS` > process env > workspace; Cursor when none) and return `harness`, `model`, `effort` and `harnessSource`. Claude Code gets `opus` / `sonnet` with `low` / `medium` / `high`; Cursor keeps its picker ids. `suggest_model_tier({ harness })` asks for another harness.
- **Controls that must fail.** `pn-skeptic-challenge`, `pn-skeptic`, `pn-reviewer`, the `pn-build-gate` checker prompt and the slice-verify template require a control for every acceptance check; a check whose control did not fail is WEAK, never PASS.
- **Reviewers use their own code.** The reviewer re-derives the decisive numbers with its own scripts and audits the builder's scripts for checks that pass for the wrong reason.
- **Delivery verdicts.** The verifier contract adds `pass_under_decision` (with `decision_ref`) and `weak`; `/pn-deliver` lists slices without an independent review as gaps even when their verify file passes.
- `subagent-routing` replaces the June Cursor picker table with a per-harness table and a cost-aware routing table.

### Fixed

- `isSubagentRole` no longer accepts prototype keys such as `toString`.
- `pn-documentation` listed the date format twice.

## [0.26.3] - 2026-11-22

Each trail has one writer (ADR-0029).

### Security

- **Writers stay in their own trail.** `report_usage`, `workflow_handoff_append`, `workflow_confirm`, `gate_log_append` and `workflow_state_save` (`handoff_path`) refuse a path that resolves, after symlinks, to an engine trail they do not own: the run log, run events, human-gate tickets, gate log, handoff, usage, skill loads or state saves. A test enumerates every writing tool with a path argument, so a new one cannot skip the guard.
- **Symlinks no longer carry writes out of the workspace** through `harness_scaffold` (a symlinked `.cursor`, `.claude` or `.agents`) or the gate log behind `workflow_confirm` (a symlinked `.pncore`). Both now contain paths after resolving symlinks, like every other writer.
- No HMAC on trail lines: a key that survives restarts is readable by the model it would guard against. ADR-0029 records why; `SECURITY.md` keeps shell access to `.pncore/` outside the boundary.

## [0.26.2] - 2026-11-22

Coverage now measures the MCP surface it used to skip.

### Changed

- **The tool suite runs in process.** `index.tools.test.ts` connects a client to `createPnCoreServer()` over `InMemoryTransport`, so coverage sees the adapter, registry, handlers and tool runtime (about 1,800 lines that were excluded). `index.smoke.test.ts` still spawns `dist/index.js` over stdio and now checks that it serves the same tool list as the source registry.
- **Coverage floors go up**, not down: statements 98.09 → 98.5, branches 94.73 → 95.0, lines 98.97 → 99.3, functions stay at 100, with every file but the two-line bin entry included. New branch tests cover the handlers' error envelopes, Paperclip responses, scaffold failures, verify preflight and the run query.
- `src/adapters/mcp-server.ts` exports `createPnCoreServer()` and `startStdioServer()`; the bin entry calls the second.
- `PNCORE_SKILL_LOAD_LOG` moves the skill-load trail, like `PNCORE_RUN_LOG` and `PNCORE_HANDOFF_LOG` already do for theirs.

## [0.26.1] - 2026-11-22

CI and supply-chain hardening. Each item closes a gap from the 2026-11-21 review.

### Fixed

- **Auto-merge.**
  - Merges pin `--match-head-commit` to the commit whose checks passed.
  - One poller per PR (`concurrency`), and the job has `timeout-minutes: 30`.
  - The fallback check listing counts GitHub Actions check runs only.
  - PRs that change `.github/workflows/` stay manual, like semver-major bumps; this holds for Dependabot PRs too.
  - After each merge the job dispatches **Sync MCP content** on `main`, because merges by `GITHUB_TOKEN` start no push workflows.
- **Committed `dist/` is checked.** CI fails when `packages/pn-core-mcp/dist/` differs from a fresh `build:mcp`. Consumers run that `dist/`.
- **Full CI on every push to `main`.** The `paths:` filter on Sync MCP content is gone.
- **Commit trailers.** The hook, the CI check and the consumer templates (`docs/templates/consumer-gating/`) now catch Claude agent trailers too (`Co-authored-by … @anthropic.com`, `Claude-Session`, "Generated with Claude Code"), not only Cursor ones. pnCore's own CI check also rejects any `Co-authored-by`; consumers keep human co-authors.
- **Changelog gate.**
  - The version must go up, not just change.
  - The `## [version]` heading must be new at the base.
  - Deleted files count.
  - Release paths add `dist/`, `extensions/`, `.cursor-plugin/` and the two installer scripts.
- **Prune keeps evidence.** `prune-actions-history` keeps runs younger than 30 days and runs on open-PR head commits. Deleting their check runs had left #36 unable to merge.
- **Unpinned installs.** New gate `check-unpinned-installs` (in `validate`) fails content that runs `github:` or `git+` installs without a pinned ref, or pipes `curl` into a shell. `pn-engine-mcp` now pins its five third-party installs to `<commit-sha>` and says how to choose one.

### Changed

- `actions/setup-node` 7.0.0 → 7.1.0 in every workflow (supersedes Dependabot #36).
- `pn-gates` no longer runs `npm ci`; its scripts use Node builtins only.
- `pn-pr-review` installs `gh` only when missing (the `||` / `&&` precedence ran `apt-get install` every time).
- `commit-message-policy`, `link-check` and `sync-mcp-content` declare `permissions: contents: read`.
- `validate-skill-security.mjs` is labelled local and optional; CI never ran it. The CI gate for skill installs is `check-unpinned-installs`.

## [0.26.0] - 2026-11-22

The 🔺 contract gets a miss count on Claude Code (ADR-0028).

### Added

- **Indicator Stop hook for Claude Code.** `plugin-install --harness claude_code` installs `.claude/hooks/pn-indicator-stop.mjs` and merges one `Stop` entry into `.claude/settings.json`, keeping existing keys and hooks. After each turn that called a pn-core tool, ran a `pn-*` skill or got a `pn-indicator:` result, the hook checks that a reply opened with `[pn-<tag>] 🔺` and appends misses to `.pncore/indicator-misses.jsonl`. It prints nothing and never fails the session.
- `PNCORE_INDICATOR_STOP=block` turns the log into enforcement: the hook blocks the stop once per turn and the model restates its reply with the tag. Off by default.

## [0.25.0] - 2026-11-22

Codex sees every pnCore skill it is given in full (ADR-0027).

### Changed

- **Router skills for `.agents/skills/`.** `plugin-install --harness codex` (and `pi`) copies the 27 skills in `config/router-skills.json` instead of all 142. Codex lists name, description and path of every skill in 8,000 characters by default and shortened or dropped the rest; the 142 descriptions alone were 30,868 characters. The other skills load with `list_skills` and `get_skill`, which the managed `AGENTS.md` block now says.
- `--all-skills` copies the full catalog and prints the cost. A router-mode re-install names pnCore skills left over from an earlier full install and deletes nothing.

### Added

- **`check-router-skills`** (in `validate`): router ids exist, appear once, and their ids plus descriptions stay within 7,000 characters, leaving 1,000 for paths.

## [0.24.1] - 2026-11-22

Docs, ADRs and design held to gates instead of review comments.

### Added

- **`check-adr-index`** (in `validate`): every ADR is `NNNN-slug.md`, numbers run from 0001 with no duplicate and no gap, and `docs/adr/README.md` lists every file and only real files.
- **`check-public-voice`** (in `validate`): no em dash, no spaced hyphen used as one and none of the banned words on README, CONTRIBUTING, SECURITY, the package and plugin READMEs, this CHANGELOG and `docs/`. Code spans and fences are exempt.
- **Design tokens** in `.pncore-design.md`: color and type tokens with WCAG ratios computed on both grounds. `accent-text` (`#f87171`) carries red at text sizes; `accent` (`#dc2626`) and `text-muted` stay on borders, fills and large text.
- `node scripts/dashboard-server.mjs --json` prints the snapshot the live dashboard serves, so the static page refreshes from code.

### Changed

- **ADR numbering.** The feature-program ADR moves from a duplicate 0001 to 0026; `0007` gets a retired stub; the index lists 0001 to 0026.
- **`check-doc-inventory`** also checks public agents, internal agents and MCP tools against the README Catalog line.
- **Dashboard** on the pnCore identity: Press Start 2P over DM Mono, red accent, computed contrast, display sizes on the 8px grid, a two-column inventory on narrow screens. Static snapshot refreshed to v0.24.1 (142 skills, 47 commands, 36 rules).
- **README SVGs**: red labels at 11px and 13px use `#f87171` (6.98:1) instead of `#dc2626` (4.00:1).
- **Voice sweep** on public surfaces: em dashes replaced. The README title is `# pnCore vX.Y.Z`; `sync-version` and `validate-version` match it.

### Fixed

- The dashboard server's static handler rejects sibling-prefix paths (`docs/dashboard-x/`), not only `..` outside the root.

## [0.24.0] - 2026-11-22

`workflow_step` decides the next step, not only the next instruction (ADR-0025).

### Changed

- **Steps after 0 need the run.** `workflow_step` with `step > 0` requires `state.run_id`. The requested step must be one the run log shows as served for that run and workflow type, or one the engine returned as `nextStep`. Skips are refused with the reachable list. Repeats, loop-backs and resumes in a new chat keep working.
- **Tournament handoff.** `full_dev` step 5 with `tournamentHandoff: true` is reachable after the same run finished `implementation_tournament`. Both handoff templates now carry `run_id`.
- **Strict gate records need provenance.** Under `intent: "involved"` or `PNCORE_STRICT_SKEPTIC_GATES`, each gate record must name a `gate_id` from the gate log that `workflow_confirm` writes, with a matching verdict (`INVALID_GATE` otherwise).
- **`feature_program` merge phase** returns `nextStep: 5`, where its instruction sends the caller.
- **README** says what the gates prove in each mode, instead of claiming every step passes on an external decision. "The engine loads gates and skills automatically" becomes "each step names the skills it needs".
- With `PNCORE_RUN_LOG=""` (no run log) sequencing is skipped; that is an operator setting, not a tool argument.

## [0.23.0] - 2026-11-22

Engine integrity. Each fix closes a path, found by an adversarial review on 2026-11-21, that let a model pass a gate through pn-core tools alone. `SECURITY.md` now states the trust boundary.

### Fixed

- **Content ids never reach the filesystem as paths.** `get_rule` and `get_agent` (and the internal-agent fallback) accept only flat slugs (`^[A-Za-z0-9][A-Za-z0-9_-]*$`); `../` and separators return not found instead of reading any `.md`/`.mdc` on disk.
- **State saves cannot write trails.** `workflow_state_save` and `workflow_state_load` accept only `.json` paths. A state save could previously write one line into `.pncore/run-events.jsonl` or the human-gate ticket log that the readers accepted as a verify attestation or an issued ticket.
- **A failed gate never advances.** `skepticPassed`, `skepticOutputPassed` or `reviewComplete` set to `false` now blocks the step, except where the workflow defines a loop-back for `skepticOutputPassed` (design step 4, engine_feature step 3).
- **`no_go` needs a real ticket.** With strict gate records (`intent: "involved"` or `PNCORE_STRICT_SKEPTIC_GATES`), a `no_go` verdict advances only when `workflow_step` validates and consumes a ticket that `approval_checkpoint` issued for that run and step. Any non-empty string passed before.
- **Path containment resolves symlinks.** `resolveInside` checks the deepest existing ancestor's real path, so a symlinked `.pncore` (or any directory) pointing outside the workspace is rejected.
- **Verify jail.** bubblewrap adds `--unshare-pid`, `--unshare-ipc`, `--unshare-uts` and `--new-session`, and binds `.git` and `.pncore` read-only over the writable worktree: a candidate cannot plant a git hook or a trail line. Free-form argv refuses `npm exec`, `npm x`, `pnpm dlx`, `yarn dlx` and `bun x`.
- **Tournament attestations bind to the run.** With `state.run_id` set, an attestation from another run is refused. A candidate survives only if every report for it passed, so a red run outranks a green retry. Step 2 acceptance no longer claims `humanEarned`.
- **Checkpoint protocol (ADR-0022).** A plain save over a commit-mode checkpoint is refused (`RUN_MISMATCH`) instead of silently dropping its revision envelope. A handoff line at the committed revision with a different `stateHash` (an orphan from a crashed save) counts as uncommitted.

### Changed

- `SECURITY.md`: a Trust boundary section names what the engine guards (the MCP surface) and what it does not (a model with shell write access to `.pncore/`, or read access to `PNCORE_APPROVAL_TOKEN`). `docs/refs/README.md` no longer claims the model cannot pass `approval_checkpoint`.

## [0.22.0] - 2026-11-21

Catalog consolidation (ADR-0024): skills 171 → 142, tools 29 → 25, workflow types 16 → 15, commands 49 → 47. Nothing is aliased; every removal is listed below with its replacement.

### Removed

- **Tools.** `paperclip_issue_checkout`, `paperclip_issue_comment` and `paperclip_issue_update` are replaced by `paperclip_issue({ action: "checkout" | "comment" | "update", … })`. `workflow_usage_totals` is replaced by `workflow_run_query({ run_id, kinds: ["usage"] })`, and `workflow_handoff_read` by `workflow_run_query({ run_id, kinds: ["handoff"] })`.
- **Workflow type `svg_create`.** Use `image_create` with `imageSpec.format: "svg"`. A `workflow_step("svg_create", …)` call returns an error naming the replacement.
- **Commands `pn-user-stories` and `pn-document`.** Load `get_skill("pn-user-stories")` or `get_skill("pn-documentation")`.
- **Skills deleted** (no inbound references): `pn-analytics-reporting`, `pn-financial-analysis`, `pn-risk-monitor`, `pn-community-engagement`, `pn-growth-experiments`, `pn-workflow-reporter`, `pn-game-feature`.
- **Skills merged** (content kept as a section of the target):

  | Retired id | Load instead |
  |------------|--------------|
  | `pn-test-generation` | `pn-tdd` |
  | `pn-ci-triage` | `pn-ci-fix` |
  | `pn-job-stories`, `pn-sprint-prioritization` | `pn-user-stories` |
  | `pn-ui-design-specs` | `pn-design-system` |
  | `pn-placeholder` | `pn-frontend-scaffolding` |
  | `pn-babylon-scaffolding` | `pn-babylon-dev` |
  | `pn-trend-research` | `pn-idea-miner` |
  | `pn-tooling-mcp-maintenance` | `pn-create-mcp-architecture` |
  | `pn-domain-language` | `pn-create-domain-doc` |
  | `pn-browser-runtime-verify` | `pn-evidence-qa` |
  | `pn-compliance-check` | `pn-agent-governance` |
  | `pn-content-strategy` | `pn-copywriter` |
  | `pn-paperclip-create-agent`, `pn-paperclip-create-agent-adapter` | `pn-paperclip` |
  | `pn-svg-creator` | `pn-image-creator` (eval scenarios moved too) |
  | `pn-go-`, `pn-php-`, `pn-python-`, `pn-ruby-`, `pn-rust-scaffolding` | `pn-backend-scaffolding` |
  | `pn-unreal-mcp`, `pn-godot-mcp` | `pn-engine-mcp` (new) |

### Added

- `pn-engine-mcp`: one MCP-server selection skill for Unreal Engine 5.x and Godot 4.x. `engine_feature` step 0 loads it and names the engine section.
- `pn-backend-scaffolding` language references at `pn-core://skills/backend/pn-backend-scaffolding/{python,go,rust,ruby,php}.md` (`references/<lang>.md` in installed plugins), so one load pays for one language.
- `workflow_run_query` returns a `usage` summary when `kinds` includes `usage` or `timeline` is set: `lines`, `inputTokens`, `outputTokens`, `costUsd` (or null), `warn` and `warnMessage` from `PNCORE_USAGE_WARN_INPUT_TOKENS`.

### Changed

- `image_create` asks the format at step 0, writes an SVG spec to `docs/svg/` at step 1, and hand-authors SVG through `pn-svg` at step 2, which now runs on the premium tier.
- `pn-budget-cost-monitor` moves to `orchestration/`; the `support/` category is gone.
- `pn-audit-api` loads `pn-graphql` for GraphQL APIs; `pn-web3-security` points at `pn-web3-contracts`.
- Merged skills have descriptions that name what they absorbed, so discovery still finds them.
- README Honest edges lists non-Node backends, Solidity / web3, Unreal and Godot, and the manually invoked mobile, visionOS and WebXR agents. web3 leaves the best-fit list.
- The PR review gate and `validate-doc-structure` point at the `pn-documentation` skill instead of `/pn-document`.

## [0.21.0] - 2026-11-21

Solid 2.0 joins the frontend stacks. `solid-js` 2.0 went stable on 2026-11-16 and removed or renamed much of the 1.x API, and most model training data is React or Solid 1.x, so the stack ships as a rule that forbids the old surface.

### Added

- **Rule `pn-solid`** (globs `**/*.tsx`, `**/*.jsx`; applies when `package.json` depends on `solid-js` 2.x): run-once components, no prop destructuring, `createEffect(compute, apply)`, `onSettled`, async `createMemo` with `Loading` / `Errored` / `isPending`, `action` with `createOptimisticStore`, draft store setters, `<For keyed={false}>`, `@solidjs/web` imports and `jsxImportSource`, and a 1.x to 2.0 map of removed APIs.
- **Stack `solid`** in `config/stacks.json` (rule `pn-solid`, scaffold `pn-frontend-scaffolding`, agent `pn-frontend-developer`). `pn-frontend-scaffolding` gains a Solid 2.0 section; `pn-discovery-questionnaire`, `pn-create-stack-doc`, `pn-frontend-design` and `pn-frontend-developer` list it.

### Changed

- `pn-react` states it does not apply in a project that depends on `solid-js`. Both rules glob `.tsx` / `.jsx`, and React hooks in a Solid component are the most common failure.
- README Honest edges lists Solid 2.0: rule and scaffold only, no eval yet.

## [0.20.0] - 2026-11-21

The 🔺 marker now reaches Claude Code, Codex and Pi on the turn that owes it, not only Cursor (ADR-0023).

### Added

- **Every pn-core tool result ends with a `pn-indicator:` text block** naming the tag the tool implies: `get_agent` gives `[pn-agent] 🔺`, `get_command` and `workflow_step` give `[pn-command] 🔺`, `get_skill` gives `[pn-skill] 🔺`, any other tool gives `[pn-default] 🔺`. A more specific active tag still wins (plan > agent > command > skill > default). The JSON payload stays the first block. The wrap lives in `def()` in `tools/registry.ts`, so MCP and Pi share it.
- **MCP server `instructions`** state the indicator contract: the touch definition, every tag, the precedence.

### Changed

- The generated `AGENTS.md` / instructions line (`TRIANGLE_LINE` in `harness.ts`) follows the rule's "touched by pnCore" definition. It said "every response in this project", which contradicted the rule.
- The Pi extension forwards every content block of a tool result, not only the first.
- `ToolContentResult.content` is an array of text blocks, not a one-element tuple.
- Rule `pn-visual-indicator` documents the engine reminder.

## [0.19.14] - 2026-11-21

Every PR was red at `npm audit --audit-level=high`. This release clears the audit and takes an install-layout dependency out of the coverage gate.

### Fixed

- Lockfiles regenerated with `npm audit fix --package-lock-only` (root and `packages/pn-core-mcp`): `body-parser` 2.3.0 to 2.4.0 (high advisory, via `@modelcontextprotocol/sdk` and express), plus `hono`, `@hono/node-server`, `minimatch` and the eslint chain (moderate). `npm audit` reports 0 vulnerabilities in both trees. No `package.json` range changed.
- Coverage depended on the npm install layout. `fix-sdk-zod-runtime.ts` repairs the SDK's nested `zod` only when npm leaves it incomplete, so its branches ran or did not run depending on the lockfile, and the regenerated lockfile dropped lines and branches under the floor. The repair is now `ensureSdkNestedZod(pkgRoot, opts)`, and `fix-sdk-zod-runtime.test.ts` covers every outcome (`no_hoisted`, `complete`, `linked`, `copied`, `failed`) against temp directories. The coverage floor is unchanged.

## [0.19.13] - 2026-10-23

Fixes from an independent review of 0.19.10–0.19.12.

### Changed

- **`workflow_state_save` overwriting another run's file needs `overwrite_run: true`.** `expected_revision` alone no longer acknowledges it, because the engine asks for `expected_revision` on every save.
- An unparsable prior state file returns `PARSE_ERROR` unless `expected_revision: 0` acknowledges replacing it; with `history: true` its raw bytes are kept in `<state>.history.jsonl`.
- Plain-mode saves take the same `<state>.lock` as commit mode and drop a caller-supplied `_pncore` envelope.
- `workflow_verify` passes `env_required` variables to the command on every backend, through the spawn environment (never argv), when the operator lists them in **`PNCORE_VERIFY_PASS_ENV`** (comma-separated). `PNCORE_*` names, the approval token among them, are never forwarded. A required name outside the list fails preflight with `not in PNCORE_VERIFY_PASS_ENV`, and forwarded values are redacted from `stdoutTail` / `stderrTail`. Previously the check ran against the server's environment while the command never saw the variable. `owner` is recorded, not checked. A spawn `EACCES` is classified `missing_input`, like exit 126.
- full_dev step 6 earns verify only when `state.run_id` is set (reason `run_id_missing` otherwise); `run_id` is trimmed before matching attestations.
- `npm run check:context-index` also rejects duplicate artifact ids, `superseded_by` on an artifact that is not `superseded`, self-references, and `superseded_by` cycles. `npm run check:artifact-status` skips `historical` / `superseded` artifacts, matching `project_context`.
- `project-context.ts` split into `active-run.ts` (run selection, consistency) and `context-index.ts` (index shape, lifecycle): 911 → 465 lines. Commit-arg validation, plain save, and the handoff line writer moved into `checkpoint.ts`; preflight event building and the spawn-failure receipt left `handlers.ts` (1202 → 1168 lines).
- Root `@modelcontextprotocol/sdk` floor raised to `^1.32.1`.

### Fixed

- `workflow_state_save` / `workflow_state_load` / `project_context` reject the workspace root or a directory as the state path; a save could previously write its temp file outside the workspace.
- Two writers could both take over a stale checkpoint lock, and release deleted whatever lock was present. The lock now holds a token, a stale lock is broken by the one writer holding `<state>.lock.break` and only if it is still the file judged stale, and release checks the token.
- `project_context` read run events from `cwd` joined with `PNCORE_RUN_EVENTS_PATH`, so an absolute override found nothing and a `../` path was not contained. It now resolves inside the workspace and reports an outside path as `trail_path_rejected`.
- The `project_context` trail read the hardcoded handoff log while `active_run` honoured `PNCORE_HANDOFF_LOG`. An empty `PNCORE_HANDOFF_LOG` or `PNCORE_RUN_EVENTS_PATH` now falls back to the default instead of resolving to the workspace directory. A log override outside the workspace is reported as `trail_path_rejected` (warn).
- A `current_checkpoint` pointing at a historical artifact could become `next_incomplete`; a run that also owns the current checkpoint was flagged `historical_entry_selected`.
- `resume_run_bound` matched `run-1` inside `run-10`. `modelMismatches` compares trimmed, case-folded names. `counts.historical` is always present.
- Preflight no longer accepts a directory as the command and no longer echoes the actual hash on a sha256 mismatch. `workflow_run_query` loads preflight events only when `kinds` asks for them.

## [0.19.12] - 2026-10-22

### Added

- **full_dev step 6 delivery ledger.** The terminal step asks for `{ accepted[], implementedUnaccepted[], open[], remainingGates[], evidenceReuse[], nextAction }`. Every item is `{ item, scope, evidence }` with scope `source`, `static`, `runtime`, or `product`, never wider than the evidence observed. `Acceptance.scope` reports the strongest scope the server earned; it earns at most `static`.
- **Context-index schema 1.4.0.** `pointers.current_checkpoint` names the artifact id of the current checkpoint. `artifacts[].lifecycle` is `current`, `historical`, or `superseded` (with `superseded_by`). `npm run check:context-index` validates both, and `npm run migrate:context-index` upgrades a 1.3.0 index.
- `project_context` treats `historical` / `superseded` artifacts as evidence only: they are excluded from drift and `next_incomplete` and counted under `counts.historical`. `active_run.declared_current` reports the run of the declared checkpoint. `consistency` gains `state_vs_declared_current` (the state file holds a different run than the declared checkpoint) and `historical_entry_selected` (the selected run belongs to a historical or superseded artifact), both warnings.
- **`report_usage` requested vs observed model.** New optional fields `requestModel`, `responseModel`, `reasoningEffort`, `workerId`, and `observedBy` (`agent_claim` / `unavailable`; `hook` is reserved for lines a harness hook writes). `observedBy: "unavailable"` with `responseModel` is `INVALID_STATE`.
- The `workflow_run_query` timeline carries per-step `models` and `modelMismatches` (usage lines whose `responseModel` differs from `requestModel`).

### Changed

- full_dev step 6 computes server acceptance only when `disposeVerify` or `strictSkepticGates` is on. Otherwise `acceptance` is `"unearned"` and no acceptance event is written, so default runs are no longer reported as not accepted.
- full_dev steps 0 and 5 surface only guidance that applies to this run and do not re-ask decisions already recorded in state or context-index pointers. Review and integration remain hard gates.

## [0.19.11] - 2026-10-22

### Added

- **`workflow_state_save` commit mode** (ADR-0022). Pass `run_id` + `step` + `summary` (optional `expected_revision`, `handoff_path`, `history`) and one call takes `<state>.lock`, checks the revision and bound run, appends the handoff line with revision N+1 and `stateHash`, writes the state atomically, and reads it back. The response carries `revision`, `previous_revision`, `stateHash`, `handoffHash`, and `readBack`. New error codes: `REVISION_CONFLICT`, `RUN_MISMATCH`, `LOCKED`.
- `workflow_state_load` returns `{ state, meta, path }`: `state` without the `_pncore` envelope, `meta` = `{ revision, run_id, step, savedAt, stateHash }` or `null`. `workflow_step` strips the envelope too.
- `project_context.consistency` gains `handoff_revision_ahead` (an interrupted commit's handoff line is ignored for `last_completed_step`) and `state_unversioned` (info). `active_run.state_revision` reports the committed revision.
- **`workflow_verify` failure classes and in-call preflight.**
  - `GateReport.failureClass` is `none`, `missing_input`, `infrastructure`, or `behavioral`. It is diagnostic only; gates still pass on exit 0 alone.
  - `inputs` (`path`, `sha256`, `access`), `env_required`, and `owner` are checked in the same call right before spawn, together with the command itself. A failed check records a `preflight` run event and launches nothing; `preflight_only` runs just the checks without `disposeVerify`.
  - Spawn errors produce a receipt instead of `IO_ERROR`.
  - `workflow_run_query` accepts `kinds: ["preflight"]`.

### Changed

- The engine's after-step instruction (`HANDOFF_AFTER_STEP`) asks for one `workflow_state_save` commit-mode call with `expected_revision`; `workflow_handoff_append` is the fallback.
- `workflow_state_save` is annotated `idempotentHint: false`, since commit mode advances the revision.

## [0.19.10] - 2026-10-22

### Added

- `project_context` returns **`active_run`** and **`consistency`** in both modes. `active_run` reports the workspace root, the resolved state path and its source (`state_path` argument > `PNCORE_STATE_PATH` > default), the selected `run_id`, last served step (run log) vs last completed step (handoff log), `step_status`, the newest handoff run, and whether `.pncore/handoff.md` names the run. `consistency` lists `state_path_rejected`, `state_path_diverged`, `newer_run_in_log`, `handoff_run_mismatch` (errors), and `workspace_root_suspect`, `default_state_shadowed`, `state_run_differs`, `handoff_skipped`, `handoff_foreign` (warnings). With an error, no run is selected silently: `run_id` is `null` until the caller passes one.
- `drift_scope: "indexed_files"` on the packet: drift covers context-index artifacts only and is not a run-freshness signal.
- `workflow_state_save` records each target in `.pncore/state-saves.jsonl`, so a save to a custom path is visible to readers of the default.

### Fixed

- `project_context` ignored `PNCORE_STATE_PATH` and custom save paths and read the hardcoded `.pncore/workflow-state.json`, so a stale default state surfaced as the active run. Save, load, and `project_context` now share one resolver, and `project_context` also honours `PNCORE_RUN_LOG` and `PNCORE_HANDOFF_LOG`.
- `workflow_state_save` writes atomically (unique temp file, fsync, rename; transient Windows `EPERM` / `EBUSY` / `EACCES` on rename are retried with bounded backoff), so an interrupted save leaves the previous state intact.
- `workflow-state-schema.md` no longer recommends an absolute `PNCORE_STATE_PATH` outside the workspace; such paths are rejected and now reported instead of silently falling back.

## [0.19.9] - 2026-09-17

### Changed

- Realigned the companion MCP catalog and root operator guides with the four-harness architecture, current workflow inventory, runtime diagnostics, hooks, and maintained install commands.
- Updated Unreal and Godot MCP selection guidance, including current ChiR24 transports and GDAI setup.
- Business-strategy companion detection recognizes Exa's published `*_exa` tool names.

### Fixed

- `workflow_step` schema guidance now reports all nine `business_strategy` steps.
- Documentation inventory checks guard high-risk companion URLs, workflow coverage, hook descriptions, and retired command/workflow names.

## [0.19.8] - 2026-09-17

### Changed

- User-facing docs and house diagrams: one MCP engine, four harness adapters. Live "29 tools" counts stay on the Catalog line only; `pn-project-builder` is internal orchestration. Diagram file `03_three_surfaces.svg` renamed to `03_four_harnesses.svg`.

## [0.19.7] - 2026-09-17

### Changed

- **Commit policy** (`pn-no-cursor-commit-trailers` + `check-commit-no-ide-trailers`): CI fails when Author or Committer is Cursor Agent / `cursoragent@cursor.com` / `cursor@cursor.com`, not only when a `Made-with:` or `Co-authored-by` trailer is present. Cloud Agent PRs stay red on `no-ide-trailers`; land them with squash + empty body as the human.

## [0.19.6] - 2026-09-17

### Changed

- GitHub / marketplace / plugin manifest description: MCP engine for named, gated delivery steps across Cursor, Claude Code, Codex, and Pi. Replaces the old frontend/3D kit blurb.

## [0.19.5] - 2026-09-17

### Added

- **Q3 closeout audit** (ADR-0002): `docs/refs/audit-2026-Q3.md` dated section (2026-09-17) with current inventory, high-impact body pass, and follow-ups (EVAL backfill, unused `/pn-retro`).
- `check-doc-inventory` asserts **live** `pn-guide.md` slash-palette headlines against disk (submenu = visible minus `/pn` stub), not a denylist of last quarter's counts.

### Fixed

- Pi TypeBox `suggest_model_tier.role` includes `orchestrator` (parity with Zod); registry test checks nested literals.
- `pn-orchestration-philosophy` no longer tells agents to close gates with free-text "Reply yes"; it points at `ask_question` / `workflow_confirm`.
- Stale catalog copy in `pn-guide`, `plugin-reference`, and `how-to-use-guide`; ADR-0006 Consequences still said "P2 next"; CONTRIBUTING `prepare` description; README surfaces SVG tool count.

## [0.19.4] - 2026-09-17

### Added

- **Context budget packing, narrow** (ADR-0021): `project_context` gains `max_tokens` (chars ÷ 4). The packet is packed deterministically in a fixed order (trail oldest-first, settled artifacts' notes, settled artifacts, pointers, trail, artifacts, drift notes) and every packet (budgeted or not) now carries `budget: { maxTokens, estimatedTokens, chars, fits, steps[], hint? }` plus `artifacts_omitted` counts when artifacts were dropped. Drift, `next_incomplete`, `resume`, `counts`, `context_index` are never removed; `fits: false` is reported when the core alone is over.
- **Codex `AGENTS.md` cap honoured**: `plugin-install --harness codex --inline-rules` keeps the whole `AGENTS.md` under the 32 KiB chain cap (`PNCORE_AGENTS_MD_CAP_BYTES` overrides) by inlining always-on rules in priority order (`ALWAYS_ON_RULE_PRIORITY`) and listing the ones that do not fit as `get_rule` pointers; content outside the pnCore block is untouched; the installer prints bytes against the cap and warns when the file is over it on its own. `harness_scaffold` returns `instructionsBudget` for Codex (also in `dryRun`). `HarnessLayout.instructionsCapBytes` records the cap per harness.

## [0.19.3] - 2026-09-17

### Added

- **Step spans on the run log** (ADR-0020): every `workflow-runs.jsonl` entry now carries `stepIndex` (0-based, monotonic per `runId`, recovered from the log tail after a server restart), `sinceLastStepMs` (agent wall time since the previous step of the run; `null` on the first), and `engineMs` (time inside the engine). `get_skill` / `get_agent` / `get_command` / `get_rule` calls with `run_id` are tagged with the current `stepIndex` in `skill-load-log.jsonl`. No new files, no change to the `workflow_step` response.
- **`workflow_run_query` reads every trail**: `kinds` `step`, `usage`, `handoff`, `gate` (accepted before, never served) now return their `.pncore` records merged with verify/acceptance in time order; new kind `load` returns `get_*` loads. New `timeline: true` joins them per step (loads, tokens, handoff, gates, verify) with `totals`, `wallMs`, `slowest` step, `done`, `accepted`. Default `kinds` (verify + acceptance) are unchanged. Response gains `paths` (one per trail).

## [0.19.2] - 2026-09-17

### Added

- **Deterministic trajectory replay in CI** (ADR-0019): a recorded `workflow_step` run (the ordered calls one agent makes through a workflow, including same-step phases, parallel fan-outs, loop-backs, and iteration-cap errors) becomes a fixture under `packages/pn-core-mcp/src/fixtures/trajectories/` and is replayed through `getWorkflowStep` by `src/trajectory.test.ts` in `npm run test:full`. Any routing drift (`nextStep`, `gate`, `done`, `workflowPhase`, `parallel`, task ids, expected errors) fails CI with expected-vs-actual per step. Six fixtures ship (full_dev parallel + merge, full_dev phased specialists, design skeptic loop-back, project_kickoff, business_strategy Weak loop, authored design iteration-cap → approval). No LLM in the loop.
- **`npm run trajectory:record`** (`scripts/record-trajectory.mjs`): `--list` recorded runs; `--run-id <id> --name <kebab>` (or `--latest`) exports a fixture and replays it immediately. Refuses runs without state snapshots, non-continuous runs, and mixed workflow types.
- **`PNCORE_RUN_LOG_STATE=1`**: `workflow_step` adds a `state` snapshot to `.pncore/workflow-runs.jsonl` (strings capped at 240 chars, `pncoreHumanGateTicket` / approval tokens redacted, depth ≤ 6). Off by default.

### Changed

- `.pncore/workflow-runs.jsonl` entries now include `workflowPhase`, `parallel`, and `taskIds` when the step produced them. `pn-core://reference/workflow-runs-schema.md` documents the full entry and the replay flow; RUNBOOK and the MCP README point at it.
## [0.19.1] - 2026-09-16

### Added

- **ADR-0017 (Astra-era skill discovery):** MCP `list_skills` / `get_skill` is the progressive-disclosure path. Cursor plugin skill-index catalog size is a known gap (emptying `skills/` deferred). Response aliases stay agent-requested (ADR-0013): compact `responseAliases` on `project_context`, plus `/pn-guide`, `docs/how-to-use-guide.md`, and one `pn-mcp-proactive` row: not `alwaysApply`. New skills error if `description` exceeds 220 characters. Premium+ `renderTierHint` appends a router/local-tests sentence.
- **Chat shortcodes** in `/pn-guide`: whole-token `scr` / `eli` / `foc` / `ref` / `scp` expand via `get_skill("pn-response-aliases")`.
- `scripts/measure-tokens.mjs` reports skill-description catalog size against Codex’s ~8000-character initial-list budget.

### Changed

- Skill descriptions for `pn-prior-art-research`, `pn-context-engineering`, `pn-documentation`, `pn-trend-research`, `pn-program-orchestration`, and the longest catalog hits (`pn-html-to-video`, `pn-diagram-design`, `pn-agent-governance`, `pn-animation`, `pn-a2a-interop`) use a narrower WHEN.
- `pn-writing-skills` documents Astra WHEN tightness and treats `SKILL.md` as a router, not a full itinerary. Split skills with `reference.md` open with a one-line load-on-demand notice. `validate-skill-schema` **warns** on broad WHEN and on descriptions over 220 characters; **errors** only for newly added skills over that cap.
- `pn-mcp-proactive` always-on map is the high-traffic subset; full table stays in `RUNBOOK.md`.
- `prompt-provider-knobs.md` adds a GPT-6 Astra subsection. `agents-md-guide.md` adds “read what the task needs” vs read-everything-first.
- `project_context` includes `responseAliases` (`ref` keeps “Preserve codes for the rest of the session”). `renderTierHint` appends a router sentence on premium / premium_thinking / long_horizon.
- Sync MCP content CI sets `PR_BASE`/`PR_HEAD` (and `fetch-depth: 0`) so `validate-skill-schema` can error on newly added `SKILL.md` over 220 characters during `test:full`.

## [0.19.0] - 2026-09-14

### Added

- **Harness adapters** (ADR-0016): pnCore is one MCP engine with four surfaces, Cursor, Claude Code, Codex, Pi. `packages/pn-core-mcp/src/harness.ts` holds the single layout table (instructions file, rules dir + format, skills dir, commands dir, agents dir, MCP config, hooks) and detection (`PNCORE_HARNESS` > process env signals > workspace folders). Reference: `pn-core://reference/harness-matrix.md`.
- **MCP tools `harness_detect` and `harness_scaffold`** (29 tools): detect the active harness and write project-context / project skill / trailer rule / optional MCP config **only** into the folders that harness reads, `.cursor/rules/*.mdc`, `.claude/rules/*.md`, or a managed `<!-- pncore:start -->` block in `AGENTS.md` (Codex, Pi); `.cursor/skills`, `.claude/skills`, or shared `.agents/skills`. `dryRun` returns the plan with contents; existing files are skipped unless `overwrite`; managed blocks are replaced in place.
- **Installer `--harness <cursor|claude_code|codex|pi|auto|all>`** for `scripts/install-to-project.mjs` (`npx github:perniemann/pnCore plugin-install`): Claude Code gets `.claude/{skills,agents,rules,commands}` with `.mdc` → `.md` rule conversion (`globs` → `paths`, agent-requested rules stay MCP-only); Codex gets `.agents/skills` + an `AGENTS.md` pnCore block; Pi gets `.agents/skills` + `.pi/prompts` + the block. `--with-mcp-config` writes the harness-native server entry; `--inline-rules` inlines always-apply rules for Codex / Pi. `auto` falls back to Cursor and says so.
- Pi native extension sets `PNCORE_HARNESS=pi` on load so detection is authoritative on Pi.

### Changed

- `/pn-setup`, `/pn-new`, `project_kickoff` step 7, and `full_dev` step 1 no longer hardcode `.cursor/`; they call `harness_detect` → `harness_scaffold` and ask for the harness when detection is empty. `pn-mcp-proactive` adds a harness-aware-writes rule; `pn-tool-risk-policy` lists the new tools; RUNBOOK, FLOW, `starting-new-project`, `pn-build`, `pn-project-builder`, and `pn-agents-md` reference the harness-native project-skill / project-context locations.

## [0.18.10] - 2026-09-03

### Added

- **Consumer-project gating** (ADR-0015): `/pn-setup` and `/pn-new` write the trailer Cursor rule plus portable `.githooks`. Installer leaves an existing `core.hooksPath` (Husky/Lefthook) in place; `--replace-hooks-path` is ask-first. Canonical: `pn-core://reference/consumer-gating.md`.

### Changed

- **Fable 5.1 adapt (v1):** `long_horizon` exemplar is `claude-fable-5-1` (`claude-fable-5` remains an alternate). Prompt knobs teach effort, $0.25/MTok cache, append-only history, and anti-patterns. Opus remains the daily-driver premium.
- **`fast-uri` 3.1.7 override:** pin past GHSA-5jgf-p345-68v8 / GHSA-f65p-4m7j-42xc so Sync MCP content `npm audit --audit-level=high` passes.
- MCP package: `typebox` 1.3.19 and `@types/node` 26.4.0 (leftover from stale Dependabot #8).
- Plugin and MCP package versions stay in lockstep with the root package (0.18.10).

## [0.18.9] - 2026-08-27

### Added

- **MCP `project_context`:** dual-mode cold-session packet (operator counts / agent artifacts + handoff and run-events trail). Bootstrap via `pn-mcp-proactive` and `/pn-setup` project-context.mdc.
- **context-index 1.3.0:** optional typed `artifacts` array; `npm run check:artifact-status` for attested derived status (no checkbox truth).
- **sessionStart canary** (fail-open): `plugins/pnCore/scripts/pn-session-start-canary.mjs`, telemetry only; primary path remains `project_context`.
- **`/pn-setup` Section E:** scaffold `docs/refs/context-index.json` + artifacts for adopters.

### Changed

- Plugin and MCP package versions stay in lockstep with the root package (0.18.9).

## [0.18.8] - 2026-08-24

### Added

- **`pn-scroll-narrative` skill:** journey-first procedure for scroll-told marketing pages (Narrative Map, one peak, CSS scroll-driven or GSAP pin/scrub, timeline evidence). Trigger is narrative intent only, high `MOTION_INTENSITY` is not a load condition.
- Marketing ship-gate **N-01–N-04** (map present, one peak, timeline samples, reduced-motion readable).
- **ADR-0014:** original scroll-narrative procedure, prior-art attribution, and an explicit non-clone list.

### Changed

- Design workflow load-paths (`design-intent`, `pn-preflight`, `pn-design`, `pn-landing-page`, `pn-evidence-qa`) fork to the narrative skill when intent is present.
- Plugin and MCP package versions stay in lockstep with the root package (0.18.8).

## [0.18.7] - 2026-08-23

### Changed

- Plugin README MIT link now points at the repo-root `LICENSE`.
- Plugin `package.json` version is kept in lockstep with the root package (0.18.7).

### Security

- Added repo-root `SECURITY.md` (private vulnerability reporting).

## [0.18.6] - 2026-08-23

### Fixed

- **`pn-color-system` skill:** collapsed a duplicated `## Context Gathering` section and restored the missing intro sentence under `## Core Approach` (prior edit merge artifact).

### Changed

- **`pn-design-system` rule:** dedupe the OKLCH light/dark token code block against `pn-color-system`'s canonical example, replaced with a cross-reference to remove the two-file sync burden.

### Added

- **`pn-design-system` skill:** `EVAL.yaml` backfill (token-hierarchy authoring and consistency-audit scenario pairs) per the ADR-0002 quarterly audit convention.

## [0.18.5] - 2026-08-23

### Changed

- **User-facing README:** teaching structure (why it exists, four principles, user-only install, pain table, honest edges) and four house-styled diagrams under `docs/readme/`. Contributor scripts and local-dev steps live in [CONTRIBUTING.md](../../CONTRIBUTING.md#scripts).

## [0.18.4] - 2026-08-20

### Added

- **Communication contract** (agent-requested): rule `pn-communication-contract` (`alwaysApply: false`), reference `pn-core://reference/communication-contract.md`, skill `pn-response-aliases` (`scr`/`eli`/`foc`/`ref`/`scp`), and reference-point protocol in `pn-context-engineering`. Optional seed from pn-setup / pn-new. See [ADR-0013](../../docs/adr/0013-communication-contract-agent-requested.md).

## [0.18.3] - 2026-08-20

### Added

- **MCP dispose-verify:** `workflow_verify` runs catalog commands with no shell and returns a `GateReport`. `exitCode !== 0` is a completed verify. Tournament step 2 reads attested ids when `disposeVerify` is on; agent `passed` flags are ignored. `workflow_run_query` joins verify/acceptance events by `run_id`. See [ADR-0012](../../docs/adr/0012-mcp-dispose-verify.md).
- **Earned acceptance** on `workflow_step`: `accepted` is not `phasesPassed`. A red suite can finish verify and still be `accepted: false`.
- **Typed envelopes** (`typedEnvelopes`): `pn-*` `taskResults` must be specialist objects, not free strings.

### Changed

- MCP tool count is **26** (was 24). Flags default **off**. Jail is fail-closed (`bwrap`); `PNCORE_VERIFY_SANDBOX=restricted` is an explicit no-jail opt-in.

## [0.18.2] - 2026-08-18

### Changed

- Portable one-click MCP config sets `GIT_TERMINAL_PROMPT=0` and `GIT_ASKPASS=echo`. This checkout commits `.cursor/mcp.json` (`node` + `packages/pn-core-mcp/dist/index.js`) for Desktop clones. Cloud Agents still need that same entry in dashboard MCP JSON.

### Fixed

- **npx MCP install loading:** `pn-core` exits on a TTY after a stderr line (pre-warm no longer sits idle). Without the git fail-fast env, a private git package blocked Cursor on a hidden credential prompt.

## [0.18.1] - 2026-08-13

### Added

- **Diagram types:** state, quadrant, process, data-flow, and org-chart (`type-*.md`); remaining gallery names are a routing row (nearest grammar, no 27-type pack).
- **Import-redraw** on `/pn-diagram`: keep components/relationships, discard source layout/palette, emit a fidelity ledger. No draw.io/Python extractors.
- **Diagram tokens** (`paper` / `ink` / `muted` / `accent` / `link`) on `.pncore-design.md` (pn-setup + example template).

### Changed

- Rule `pn-diagrams` globs markdown, HTML, and `.mmd`/`.mermaid` (still not always-apply).
- Weave diagram quality through design-doc, workflow-roadmap, CX agent patterns, `pn-svg`, `pn-assets` / `pn-assets-manager` (fourth need: **Diagram**), human-facing artifacts, frontend-developer, best-practices, and the skills catalog.

### Fixed

- Doc-structure gate ignores ATX headings inside fenced code examples, so a `##` sample in a skill no longer flags a skip to the next `####`.

## [0.18.0] - 2026-08-13

### Added

- **Diagram quality layer:** skill `pn-diagram-design`, command `/pn-diagram`, rule `pn-diagrams` (narrow glob), and `pn-core://reference/diagram-baseline.md`. Mermaid-in-docs (`accTitle`/`accDescr`) or editorial HTML/SVG with tokens from `.pncore-design.md`. Types in v1: architecture, flowchart, sequence, loop, layers. **Ship gate D-01–D-10** plus skeptic (`pn-render-verify` on editorial HTML) so diagrams match `pn-preflight` / `svg_create`. See [ADR-0011](../../docs/adr/0011-diagram-design-native-layer.md).
- **EVAL.yaml** for `pn-diagram-design` (density, a11y, brand tokens, no import-redraw, D-table + skeptic), `pn-frontend-design` (slop test + `pn-preflight` GO/NO-GO), `pn-svg-creator`, and `pn-image-creator`.

### Changed

- `pn-svg-creator` routes `type: diagram` to `pn-diagram-design` instead of the logo questionnaire; skill-only path now requires skeptic on output (same as `svg_create`).
- `pn-writing-plans` and `pn-documentation` require type pick, Mermaid accessible titles, and the standard D-table when a diagram is warranted.
- `image_create` workflow is 0–4: generate is followed by `pn-render-verify` + `pn-skeptic-challenge` (parity with `svg_create`).

## [0.17.4] - 2026-08-05

### Added

- **Skill EVAL.yaml convention:** Schema and docs at `pn-core://reference/eval-convention.md`; `npm run scaffold:eval` / `check:evals`; pilot suites for `pn-writing-skills`, `pn-tdd`, `pn-discipline-philosophy`, `pn-orchestration-philosophy`, and `pn-context-engineering` (with/without skill + Accuracy×Efficiency tags). See [ADR-0010](../../docs/adr/0010-skill-evals-and-link-checking.md).
- **Offline doc link checker:** `npm run check:links` validates `pn-core://` URIs and relative markdown links (warning-first; skips fenced code examples). Scheduled lychee workflow covers external URLs without blocking PRs.
- **Skill authoring guidance:** Prefer remote MCP tools over CLI/API; optional `owner:` frontmatter; progressive-disclosure size advisory in `validate-skill-schema`.

### Fixed

- Corrected broken relative links in `pn-retro`, `docs/how-to-use-guide.md`, `docs/adr/0006`, and `docs/dashboard/README.md` surfaced by the offline link checker.
- **PR auto-merge timeout:** grant `checks`/`statuses`/`actions` read and fall back to commit check-runs when `gh pr checks` returns empty (labeled-trigger false negative).

### Changed

- **Link check is a merge gate:** `npm run check:links` fails on broken offline links (escape `PNCORE_STRICT_LINKS=0`).
- **EVAL gates tightened:** malformed `EVAL.yaml` fails CI; newly added skills must ship `EVAL.yaml` (escape `PNCORE_STRICT_EVALS=0`). Missing suites on existing skills stay advisory.

### Added

- **EVAL backfill kickoff:** `pn-core://reference/eval-backfill.md`, `/pn-backfill-evals`, and `npm run list:eval-backfill` for ranked local-agent batches (no mass stubs).

### Security

- Bump `ip-address` override to 10.4.0 (fixes high-severity SSRF/trust-boundary advisories via `express-rate-limit`).

## [0.17.3] - 2026-07-08

### Added

- **Orchestrator-lead mode:** `workflow_step` returns `orchestrationMode` and `subagentTierHints` on parallel fan-out when `leadModelTier` / `sessionModel` indicates `long_horizon` or premium + intent. New `orchestration-lead` module, always-apply rule `pn-orchestrator-lead`, loop catalog docs, `/pn-handoff`, and five-tier roadmap vocabulary (`long_horizon` Orchestration row).
- **Session model slug resolution:** boundary-safe `sessionModel` → tier matching (vendor prefix + display-name rules; no substring false positives).

## [0.17.2] - 2026-07-06

### Fixed

- CHANGELOG `[0.16.0]` section heading: `### Breaking` → `### Changed` (doc-structure gate).

## [0.17.1] - 2026-07-06

### Changed

- **Pi slash menu:** Single `/pn` extension command with selector UI (like `/model`); leaf workflows no longer flood the main slash menu. Removes flat `pi.prompts` registration; sync generates `pi-command-index.json`.

## [0.17.0] - 2026-07-05

### Added

- **Pi native tools:** `pi install git:…/pnCore` registers all 24 pn-core tools via `pi.registerTool()` (`packages/pn-core-mcp/extensions/pn-core.ts`). Shared handler registry extracted from the MCP server; stdio MCP unchanged for Cursor and other clients. See [ADR-0009](../../docs/adr/0009-pi-native-tools.md).

## [0.16.0] - 2026-07-04

### Changed

- Removed pnCursor-era local state: `.pncursor/` gitignore entries; use `.pncore/` only.
- **`run_id` only**: `pncoreRunId` state field no longer accepted.
- **`pn-core://reference/best-practices.md`** only: dated `best-practice-2026-03` URI no longer resolves.
- **`engine_feature` only** for UE/Godot: public `unreal_feature` / `godot_feature` workflow types removed from MCP enum.
- Human-gate tickets require **`run_id`** on issue (`approval_checkpoint`) and matching state on consume.
- Project doc discovery uses **`docs/refs/`** only (no flat `docs/PRD.md` fallbacks in rules/commands).

### Added

- **`scripts/check-no-legacy-names.mjs`**: CI guard against reintroducing pnCursor names and removed compat shims.

### Fixed

- **pi.dev git install:** root `package.json` now exposes `pi.prompts` / `pi.skills` pointing at `plugins/pnCore/` so `pi install git:github.com/perniemann/pnCore` loads slash prompt templates. Sync and `check-content-plugin-sync` enforce manifest + flat `prompts/` parity.

## [0.15.1] - 2026-07-04

### Added

- **`pn` command submenu** (ADR-0008): visible commands nested under `.cursor/commands/pn/{category}/` with top-level `pn.md` router.
- **Pi package delivery:** flat `plugins/pnCore/prompts/pn-*.md` + `package.json` `pi-package` manifest for [pi.dev](https://pi.dev) prompt templates.
- PM palette leaves: `/pn-create-prd`, `/pn-user-stories`.
- Recursive MCP `get_command` / `list_commands` with `menuPath`; `scripts/command-slash-filter.mjs` shared helpers.

### Changed

- Catalog: **28** visible palette files (27 submenu leaves + `/pn` stub), **46** commands total (18 palette-hidden).
- `pn-guide`, RUNBOOK, and companion catalog updated for submenu layout.

## [0.15.0] - 2026-07-03

### Added

- First quarterly documentation audit: [docs/refs/audit-2026-Q3.md](../../docs/refs/audit-2026-Q3.md) per ADR-0002.
- `scripts/check-doc-inventory.mjs`: README catalog counts validated against filesystem in `npm run validate`.
- `workflow-state-schema.md` sections for `prompt_optimize`, `engine_feature`, `godot_feature`, `feature_program`, and `implementation_tournament`.

### Changed

- Catalog alignment: **167** skills, **43** commands (25 visible + 18 palette-hidden), **18** workflow types, 24 MCP tools, 9 public + 6 internal agents.
- README workflow table, [docs/mcp-usage-guide.md](../../docs/mcp-usage-guide.md), [docs/plugin-reference.md](../../docs/plugin-reference.md), [docs/how-to-use-guide.md](../../docs/how-to-use-guide.md), and `pn-guide` updated for `implementation_tournament`, `feature_program`, and `pn-best-of-n`.
- ADR-0006 amended: P2 `implementation_tournament` shipped (flag-gated); skill-only path when `bestOfN.enabled` is false.
- `docs/refs/context-index.json` `last_reviewed` updated; `quarterly_audit` pointer added (schema 1.2.0).

### Fixed

- `workflow_step` tool description: `visual_tweak` step count 5 → 4 (matches `workflows.ts`).
- MCP one-click install deeplink: use `npx --package … -- pn-core` instead of `cmd` + relative `node` path (cross-platform).

## [0.14.6] - 2026-06-22

### Added

- **pnCore** public repository: MCP server (`packages/pn-core-mcp/`), Cursor plugin (`plugins/pnCore/`), and canonical content under `packages/pn-core-mcp/content/`.
- 166 skills, 17 workflow types, 24 MCP tools, 9 public agents + 6 internal orchestration agents, and `pn-core://` resources.
- Install paths: MCP one-click deeplink, `npx github:perniemann/pnCore plugin-install`, and local `npm run setup` / `npm run mcp-config`.

### Changed

- README rewritten as standalone product documentation: architecture (MCP + plugin), quick start, workflows, maintainer scripts.
- Repository scoped to the functional core, historical audit/eval artifacts removed; `bench`, `measure-tokens`, and `dashboard` scripts retained.

### Fixed

- MCP install deeplink base64 now targets `pnCore.git` and `packages/pn-core-mcp` (stale encoded config from an earlier copy).
