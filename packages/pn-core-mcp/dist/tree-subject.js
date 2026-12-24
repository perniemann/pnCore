/**
 * The tree a verify ran on (ADR-0035). A verify result is evidence about one working tree:
 * HEAD plus every uncommitted change. The server computes the subject itself, before and after
 * the spawn, and again when acceptance is computed, so a green on an earlier tree cannot stand
 * in for the tree that is delivered.
 *
 * Nothing is written: tracked changes are read with `git diff HEAD`, untracked files are hashed
 * in-process. The `.pncore/` trails are excluded, because the server appends to them between
 * the verify and the acceptance check.
 */
import { createHash } from "crypto";
import { execFileSync } from "child_process";
import { readFileSync, statSync } from "fs";
import { join } from "path";
const TRAIL_EXCLUDE = ":(exclude,glob)**/.pncore/**";
const GIT_TIMEOUT_MS = 30_000;
const GIT_MAX_BUFFER = 256 * 1024 * 1024;
function git(cwd, args) {
    return execFileSync("git", args, {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
}
/** HEAD and a digest of the working tree for the git repository that contains `cwd`, or null. */
export function computeTreeSubject(cwd) {
    try {
        const top = git(cwd, ["rev-parse", "--show-toplevel"]).toString("utf-8").trim();
        const headSha = git(top, ["rev-parse", "--verify", "HEAD"]).toString("utf-8").trim();
        if (!top || !/^[0-9a-f]{40,64}$/.test(headSha))
            return null;
        const hash = createHash("sha256");
        hash.update(`head\0${headSha}\0diff\0`);
        hash.update(git(top, [
            "diff",
            "HEAD",
            "--binary",
            "--no-ext-diff",
            "--no-color",
            "--",
            ".",
            TRAIL_EXCLUDE,
        ]));
        hash.update("\0untracked\0");
        const untracked = git(top, [
            "ls-files",
            "--others",
            "--exclude-standard",
            "-z",
            "--",
            ".",
            TRAIL_EXCLUDE,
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
            }
            catch {
                // A file that vanished between listing and reading still marks the tree as changed.
            }
            hash.update(`${rel}\0${digest}\0`);
        }
        return { headSha, treeDigest: hash.digest("hex") };
    }
    catch {
        return null;
    }
}
/**
 * Indirection so tests can pin the subject: parallel test files write into the repository, so a
 * real digest would move under them. Production code always calls `treeSubjects.resolve`.
 */
export const treeSubjects = {
    resolve: computeTreeSubject,
};
export function sameTree(a, b) {
    return !!a && !!b && a.headSha === b.headSha && a.treeDigest === b.treeDigest;
}
