# ADR-0035: Verify evidence is the run's whole record on the delivered tree

## Status

Accepted, 2026-12-24. War-room item WR-6 (first part), built under full auto. Scoring rule b, chosen by Per on 2026-12-17. Amends [ADR-0012](./0012-mcp-dispose-verify.md) (earned acceptance). Decisions 1, 3 and 4 amended by [ADR-0037](./0037-the-server-decides-which-directories-must-be-green.md).

## Context

`workflow_verify` writes every report to the run events file, and the model cannot write one itself. Acceptance did not read that record. It read the ids the model listed.

- **The model curated the evidence.** `full_dev` step 6 and tournament step 2 scored only `state.verifyAttestationIds`. Run verify three times, list the green id, and verify counted as earned.
- **A red could hide under another run.** `run_id` on `workflow_verify` is the caller's argument. A red filed under a throwaway id never met the run it was about.
- **A green said nothing about the delivered code.** A report carried no HEAD and no tree. A green from before the last edit earned the same `static` scope as a green on the final tree.
- **Any command earned verify.** A green `npm_validate`, a format and lint pass, earned `static` scope in a project whose test suite never ran.
- **The reader could lose a red.** Reports were read from the last 768 KB of a file all runs share.

## Decision

1. **A report names its tree.** `workflow_verify` records `subject: { headSha, treeDigest }`: HEAD plus a SHA-256 over `git diff HEAD` and every untracked, non-ignored file, read before the spawn. The server reads the tree again after the spawn; a command that changed it gets `treeChanged: true`. Nothing is written to git. The `.pncore/` trails are left out of the digest, because the server appends to them between verify and acceptance.
2. **The whole record counts.** Step 6 scores every report of the run, listed or not. `verifyAttestationIds` becomes a must-include list: each id must exist and belong to the run.
3. **The delivered tree decides (rule b).** Reports are grouped per command and directory. Step 6 reads the tree again and, per group, looks only at reports on that tree. A red there fails the run, whatever `run_id` it was filed under, and outranks any green retry. Without a red, a green from this run that left its tree unchanged passes the group. Otherwise the group fails: `stale_attestation`, or `tree_changed_during_verify`. A red on an earlier tree does not count, so a fix loop is not punished.
4. **The test command is required.** Where a test command from the catalog (`npm_test`, `npm_test_full`, `pytest`) is detected for a directory with reports, one of them must be green there (`required_command_missing`).
5. **No tree, no verify.** Outside a git repository, or when git fails, there is no tree to bind to: `tree_unavailable`, verify not earned.
6. **Gates read the whole file.** Gate checks parse the full events file. The query tool keeps its tail read; it gates nothing.
7. **The tournament counts unlisted reds.** At tournament step 2 a red report of the same run for a listed candidate kills that candidate, listed or not. The any-red rule of ADR-0012 stands.

## Consequences

- `accepted: true` on `full_dev` now needs a green test command on the tree that is delivered. Callers that verified before the last edit must run verify again.
- A red anywhere on the delivered tree blocks acceptance until the code changes. A flaky test has to be fixed or the tree has to move; a green retry on the same tree no longer wins.
- Reports carry two new optional fields. Older reports have no subject, so they are stale.
- Acceptance runs git once per directory with reports. The digest reads every untracked file; a repository with large untracked build output pays for it.

## Limits

- A tree is bound, a command is not watched. A green still means the command exited 0. Control runs that must fail and limits fixed before the build are the second part of WR-6.
- The digest covers one git repository. Files outside it, services and data the command reads are not part of the subject.
- The tournament does not bind candidates to a tree. Each candidate lives in its own worktree; binding them waits for the same second part.
- The red-from-any-run rule reads the shared events file. A model that writes to that file directly is outside this guard (ADR-0029).

## Alternatives rejected

- **Any red in the run fails acceptance (rule a).** Every fix loop would need a fresh run.
- **The latest report per command wins (rule c).** It reopens retry-until-green.
- **Refuse `workflow_verify` for a `run_id` the run log never served.** It stops throwaway ids but not reds filed under an old, served run. Counting reds on the delivered tree from any run closes both.
- **Write the tree with `git add -A` into a temporary index and `git write-tree`.** Exact, but it writes objects into the user's repository on every verify.
- **Require every detected catalog command.** A project with `test`, `test:full` and `validate` would run its suite twice to be accepted.
