# ADR-0037: The server decides which directories must be green

## Status

Accepted, 2026-12-28. War-room item WR-6 (part 1b), built under full auto. Amends [ADR-0035](./0035-verify-evidence-bound-to-the-delivered-tree.md), decisions 1, 3 and 4.

## Context

ADR-0035 bound verify evidence to the delivered tree and required a green test command. The caller still chose where that requirement applied.

- **The caller picked the directories.** The test command was required only in directories that had reports. A green `npm_validate` in a scratch `x/package.json`, or `npm_test` in the smallest workspace package, earned `static` scope while the root suite never ran.
- **A nested repository was its own tree.** The digest used the git top level of the verify cwd. Verify inside `git init x/` bound to x's tree, not the delivered one.
- **The red rule grouped by spelling.** Reports were grouped by the lexical cwd plus `commandId` or the argv string. A red filed under another run_id through a symlinked cwd, or as free argv instead of the catalog id, formed its own group and never met the green.
- **Every `.pncore/` was left out of the digest.** Any nested directory of that name could change without moving the tree.

## Decision

1. **The workspace repository is the delivered tree.** Step 6 reads the tree of the git repository that holds the workspace. A report whose cwd sits in another repository proves nothing about it: `foreign_tree`, verify not earned. `workflow_verify` itself still runs anywhere in the workspace; tournament candidates live in their own worktrees.
2. **The server names the required directories.** They are the workspace root, the nearest manifest directory (`package.json`, `pyproject.toml`, `setup.py`, `setup.cfg`, `pytest.ini`) of every path the run changed, and every directory with reports. Changed paths are the diff from the HEAD of the run's first verify report to the working tree, plus untracked files. Where a catalog test command is detected for a required directory, a green catalog test command must exist there: `required_command_missing:<dir>:<ids>`. Git failing to list changed paths fails verify (`changed_paths_unavailable`).
3. **Free argv never satisfies a requirement.** Only a report that names a catalog test command earns it.
4. **Groups are keyed by what ran, where it ran.** The key is the real path of the cwd plus the argv that ran, with the program reduced to its name. A symlinked cwd, a catalog id and the same command passed as argv share one group, so a red in any of those forms counts against the green.
5. **Only the workspace trail directory leaves the digest.** The exclude is anchored to the workspace's `.pncore/` relative to the git top level. Any other `.pncore/` is ordinary content.
6. **`loadGateReport` is deleted.** It had no production caller left after ADR-0035.

## Consequences

- A run that touched two workspace packages needs a green test command in both, plus the root when the root has one.
- A monorepo whose root `test` script runs every package satisfies the root; packages with their own `test` script need their own green when the run changed them.
- Acceptance runs git twice more per step 6: the top level and the changed-path list.
- A workspace that is not itself inside a git repository earns no verify, even when it holds repositories below it (`tree_unavailable`).

## Limits

- Changed paths start at the HEAD of the run's first verify report. Work committed before the first verify is outside that diff; the workspace root requirement still applies to it.
- A directory with a manifest but no detected test command needs nothing. The catalog decides what a test command is.
- Gitignored files never move the tree and never count as changed. Build output and scratch directories under `.gitignore` stay out of both.
- The red rule still reads the shared events file. A model that writes to that file directly is outside this guard (ADR-0029).

## Alternatives rejected

- **Refuse `workflow_verify` in a cwd from another repository.** It would break tournament candidates, which run in their own worktrees. Step 6 flags the report instead.
- **Require every manifest directory in the workspace.** A monorepo would run every package's suite for a one-line change.
- **Use the git top level as the required root.** Verify cannot run outside the workspace, so a repository root above the workspace could never be satisfied.
- **Resolve argv[0] through PATH.** It depends on the environment of the acceptance call, not of the verify. The program name is stable.
