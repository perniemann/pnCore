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
export type TreeSubject = {
    headSha: string;
    treeDigest: string;
};
/** HEAD and a digest of the working tree for the git repository that contains `cwd`, or null. */
export declare function computeTreeSubject(cwd: string): TreeSubject | null;
/**
 * Indirection so tests can pin the subject: parallel test files write into the repository, so a
 * real digest would move under them. Production code always calls `treeSubjects.resolve`.
 */
export declare const treeSubjects: {
    resolve: typeof computeTreeSubject;
};
export declare function sameTree(a: TreeSubject | undefined | null, b: TreeSubject | undefined | null): boolean;
