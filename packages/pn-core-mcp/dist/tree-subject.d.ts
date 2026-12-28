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
export type TreeSubject = {
    headSha: string;
    treeDigest: string;
};
/** The workspace's trail directory: the only `.pncore/` left out of the digest. */
export declare function defaultTrailDir(): string;
/** Top level of the git repository that contains `cwd`, or null. */
export declare function gitTopLevel(cwd: string): string | null;
/**
 * Repository-relative paths that differ between `base` and the working tree, plus untracked,
 * non-ignored files. `base` falls back to HEAD when it is absent or not a commit. Null when git
 * fails. The trail directory is left out, as in the digest.
 */
export declare function changedPaths(top: string, base?: string | null, trailDir?: string): string[] | null;
/** HEAD and a digest of the working tree for the git repository that contains `cwd`, or null. */
export declare function computeTreeSubject(cwd: string, trailDir?: string): TreeSubject | null;
/**
 * Indirection so tests can pin the subject: parallel test files write into the repository, so a
 * real digest would move under them. Production code always goes through `treeSubjects`.
 */
export declare const treeSubjects: {
    resolve: (cwd: string) => TreeSubject | null;
    top: typeof gitTopLevel;
    changed: (top: string, base?: string | null) => string[] | null;
};
export declare function sameTree(a: TreeSubject | undefined | null, b: TreeSubject | undefined | null): boolean;
