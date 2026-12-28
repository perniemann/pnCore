/**
 * The tree a verify ran on (ADR-0035). A verify result is evidence about one working tree:
 * HEAD plus every uncommitted change. The server computes the subject itself, before and after
 * the spawn, and again when acceptance is computed, so a green on an earlier tree cannot stand
 * in for the tree that is delivered.
 *
 * Nothing is written: tracked changes are read with `git diff HEAD`, untracked files are hashed
 * in-process. The workspace's own `.pncore/` trail directory is excluded, because the server
 * appends to it between the verify and the acceptance check. Any other `.pncore/` directory is
 * part of the tree (WR-6 part 1b): a nested one is ordinary content.
 */

import { createHash } from "crypto";
import { execFileSync } from "child_process";
import { readFileSync, statSync } from "fs";
import { isAbsolute, join, relative, sep } from "path";
import { realpathDeepest, safeBase } from "./safe-path.js";

export type TreeSubject = { headSha: string; treeDigest: string };

/** The workspace's trail directory: the only `.pncore/` left out of the digest. */
export function defaultTrailDir(): string {
  return join(safeBase, ".pncore");
}

/**
 * Pathspec that leaves the trail directory out of git output for the repository at `top`.
 * Empty when the trail directory lies outside that repository.
 */
function trailExclude(top: string, trailDir: string): string[] {
  const rel = relative(realpathDeepest(top), realpathDeepest(trailDir));
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return [];
  return [`:(exclude,literal)${rel.split(sep).join("/")}`];
}
const GIT_TIMEOUT_MS = 30_000;
const GIT_MAX_BUFFER = 256 * 1024 * 1024;

function git(cwd: string, args: string[]): Buffer {
  return execFileSync("git", args, {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
}

/** Top level of the git repository that contains `cwd`, or null. */
export function gitTopLevel(cwd: string): string | null {
  try {
    const top = git(cwd, ["rev-parse", "--show-toplevel"]).toString("utf-8").trim();
    return top === "" ? null : top;
  } catch {
    return null;
  }
}

/**
 * Repository-relative paths that differ between `base` and the working tree, plus untracked,
 * non-ignored files. `base` falls back to HEAD when it is absent or not a commit. Null when git
 * fails. The trail directory is left out, as in the digest.
 */
export function changedPaths(
  top: string,
  base?: string | null,
  trailDir: string = defaultTrailDir()
): string[] | null {
  try {
    const exclude = trailExclude(top, trailDir);
    let from = "HEAD";
    if (base && /^[0-9a-f]{40,64}$/.test(base)) {
      try {
        git(top, ["cat-file", "-e", `${base}^{commit}`]);
        from = base;
      } catch {
        // An unknown base (rewritten history, shallow clone) falls back to HEAD.
      }
    }
    const split = (b: Buffer) =>
      b
        .toString("utf-8")
        .split("\0")
        .filter((p) => p !== "");
    const tracked = split(
      git(top, ["diff", "--name-only", "-z", "--no-ext-diff", from, "--", ".", ...exclude])
    );
    const untracked = split(
      git(top, ["ls-files", "--others", "--exclude-standard", "-z", "--", ".", ...exclude])
    );
    return [...new Set([...tracked, ...untracked])].sort();
  } catch {
    return null;
  }
}

/** HEAD and a digest of the working tree for the git repository that contains `cwd`, or null. */
export function computeTreeSubject(
  cwd: string,
  trailDir: string = defaultTrailDir()
): TreeSubject | null {
  try {
    const top = git(cwd, ["rev-parse", "--show-toplevel"]).toString("utf-8").trim();
    const exclude = trailExclude(top, trailDir);
    const headSha = git(top, ["rev-parse", "--verify", "HEAD"]).toString("utf-8").trim();
    if (!top || !/^[0-9a-f]{40,64}$/.test(headSha)) return null;
    const hash = createHash("sha256");
    hash.update(`head\0${headSha}\0diff\0`);
    hash.update(
      git(top, ["diff", "HEAD", "--binary", "--no-ext-diff", "--no-color", "--", ".", ...exclude])
    );
    hash.update("\0untracked\0");
    const untracked = git(top, [
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      ".",
      ...exclude,
    ])
      .toString("utf-8")
      .split("\0")
      .filter((p) => p !== "")
      .sort();
    for (const rel of untracked) {
      const abs = join(top, rel);
      let digest = "unreadable";
      try {
        if (statSync(abs).isFile()) {
          digest = createHash("sha256").update(readFileSync(abs)).digest("hex");
        }
      } catch {
        // A file that vanished between listing and reading still marks the tree as changed.
      }
      hash.update(`${rel}\0${digest}\0`);
    }
    return { headSha, treeDigest: hash.digest("hex") };
  } catch {
    return null;
  }
}

/**
 * Indirection so tests can pin the subject: parallel test files write into the repository, so a
 * real digest would move under them. Production code always goes through `treeSubjects`.
 */
export const treeSubjects = {
  resolve: (cwd: string): TreeSubject | null => computeTreeSubject(cwd),
  top: gitTopLevel,
  changed: (top: string, base?: string | null): string[] | null => changedPaths(top, base),
};

export function sameTree(a: TreeSubject | undefined | null, b: TreeSubject | undefined | null) {
  return !!a && !!b && a.headSha === b.headSha && a.treeDigest === b.treeDigest;
}
