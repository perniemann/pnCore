# ADR-0032: One model registry, checked

## Status

Accepted, 2026-12-15. War-room item WR-24, widened and decided unanimously on 2026-12-15. Amends ADR-0030 (per-harness model catalog). Extended by [ADR-0036](./0036-media-pipeline-models-bound-to-the-registry.md) (2026-12-24): `media_director` runs check their pinned model ids against the registry.

## Context

ADR-0030 named `model-tiers.ts` the one place to bump model ids. The code disagreed. Ids lived as literals in `TIER_META`, `HARNESS_MODEL_CATALOG` and `TOURNAMENT_PATH_DEFS`, and as hand copies in `subagent-routing.md`, `loop-orchestration-guide.md`, `RUNBOOK.md`, `pn-create-workflow-roadmap` and `best-of-n.contract.json`. Nothing checked any of them. By 2026-12-15 the Claude Code and Pi rows named `claude-fable-5-1` (superseded by `claude-fable-5-2` on 2026-11-09), and the Codex rows named `gpt-5.5` and `gpt-5.3-codex` (gone from Codex; `gpt-6.3-astra` shipped on 2026-12-11). `resolveTournamentBuilderModel` handed Cursor picker ids to every harness. Media models had no entry anywhere.

## Decision

1. `src/model-registry.ts` declares every model id once: `id`, `vendor`, `kind` (`llm`, `image`, `video`, `music`, `tts`, `stt`), `status` (`current`, `unverified`, `deprecated`, `retired`), `checkedOn`, `sourceUrl`, optional `caps` and `sessionTier`. `current` requires a source and a date. Media entries carry no tier and no quality rank.
2. `scripts/check-model-ids.mjs` runs in `validate`. Every vendor-shaped id in engine source and canonical content must be in the registry; an unknown or retired id fails. Deprecated uses and never-checked entries are reported, never failed. Dates never fail a PR.
3. Rows refresh to evidence: Claude Code and Pi `long_horizon` move to `claude-fable-5-2`; every Codex tier moves to `gpt-6.3-astra` with its effort level. Cursor rows stay `unverified` until checked against the picker.
4. The tier-by-harness table in `subagent-routing.md` is generated from `HARNESS_MODEL_CATALOG` (`npm run sync:model-tables`); a vitest drift test fails when it differs. The other hand copies are replaced by a pointer to it.
5. `resolveTournamentBuilderModel` takes the harness. Tournament path ids are Cursor picker ids and apply only on Cursor; other harnesses get their own row for the capped tier.
6. Older ids keep their session routing through `sessionTier`, so a session on `claude-fable-5-1` still resolves to `long_horizon` without being an exemplar.

## Consequences

- `suggestedModelTier` on Claude Code, Codex and Pi names new ids. That is harness output, hence this ADR.
- A new id in content or source fails CI until it gets a registry entry with a source. That is the point: an id nobody checked cannot enter quietly.
- The check proves internal consistency only. Whether an `unverified` id exists in a picker is still a human or vendor-page check.
- Not in this change: binding `media_director` model ids to the registry (WR-42), moving the tool tables out of `pn-tts` and `pn-transcribe`, and a scheduled staleness job (a workflow edit, which `pr-automerge` does not merge).

## Alternatives rejected

- **A separate media model table.** Two tables drift; one registry split by kind does not.
- **Polling vendor APIs at runtime.** Needs network and makes routing nondeterministic.
- **An engine "best model" picker.** Ranking quality lets a model grade; the registry records what sources state.
- **Scheduling on GPT-6.3 Astra's persistent mode.** A vendor capability is not an orchestrator; `workflow_step` decides.
