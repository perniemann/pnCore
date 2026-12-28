import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  changedPaths,
  computeTreeSubject,
  gitTopLevel,
  sameTree,
  treeSubjects,
} from "./tree-subject.js";

const dirs: string[] = [];

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "pncore-tree-"));
  dirs.push(dir);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, stdio: "ignore", env: { ...process.env, HOME: dir } });
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  writeFileSync(join(dir, "a.txt"), "one\n");
  writeFileSync(join(dir, ".gitignore"), "ignored/\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return dir;
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("computeTreeSubject (ADR-0035)", () => {
  it("is null outside a git repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "pncore-nogit-"));
    dirs.push(dir);
    expect(computeTreeSubject(dir)).toBeNull();
  });

  it("is stable for an unchanged tree and moves with tracked and untracked edits", () => {
    const dir = repo();
    const clean = computeTreeSubject(dir);
    expect(clean).not.toBeNull();
    expect(sameTree(clean, computeTreeSubject(dir))).toBe(true);

    writeFileSync(join(dir, "a.txt"), "two\n");
    const edited = computeTreeSubject(dir);
    expect(edited?.headSha).toBe(clean?.headSha);
    expect(sameTree(clean, edited)).toBe(false);

    writeFileSync(join(dir, "a.txt"), "one\n");
    expect(sameTree(clean, computeTreeSubject(dir))).toBe(true);

    writeFileSync(join(dir, "new.txt"), "x");
    const untracked = computeTreeSubject(dir);
    expect(sameTree(clean, untracked)).toBe(false);
    writeFileSync(join(dir, "new.txt"), "y");
    expect(sameTree(untracked, computeTreeSubject(dir))).toBe(false);
  });

  it("ignores gitignored files and the workspace trail directory, from any subdirectory", () => {
    const dir = repo();
    const trail = join(dir, ".pncore");
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "k.txt"), "k");
    const before = computeTreeSubject(join(dir, "sub"), trail);
    mkdirSync(join(dir, "ignored"));
    writeFileSync(join(dir, "ignored", "x"), "x");
    mkdirSync(trail);
    writeFileSync(join(trail, "workflow-runs.jsonl"), "{}\n");
    expect(sameTree(before, computeTreeSubject(dir, trail))).toBe(true);
  });

  it("a nested .pncore directory is ordinary content (WR-6 part 1b)", () => {
    const dir = repo();
    const trail = join(dir, ".pncore");
    const before = computeTreeSubject(dir, trail);
    mkdirSync(join(dir, "sub", ".pncore"), { recursive: true });
    writeFileSync(join(dir, "sub", ".pncore", "run-events.jsonl"), "{}\n");
    expect(sameTree(before, computeTreeSubject(dir, trail))).toBe(false);
  });

  it("gitTopLevel names the repository; a nested repository has its own", () => {
    const dir = repo();
    mkdirSync(join(dir, "sub"));
    expect(gitTopLevel(join(dir, "sub"))).toBe(gitTopLevel(dir));
    const nested = join(dir, "nested");
    mkdirSync(nested);
    execFileSync("git", ["init", "-q"], { cwd: nested, stdio: "ignore" });
    expect(gitTopLevel(nested)).not.toBe(gitTopLevel(dir));
    const plain = mkdtempSync(join(tmpdir(), "pncore-nogit-"));
    dirs.push(plain);
    expect(gitTopLevel(plain)).toBeNull();
  });

  it("changedPaths lists edits since a base commit plus untracked files, not the trail", () => {
    const dir = repo();
    const trail = join(dir, ".pncore");
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: dir, env: { ...process.env, HOME: dir } });
    const base = git("rev-parse", "HEAD").toString().trim();
    expect(changedPaths(dir, base, trail)).toEqual([]);
    mkdirSync(join(dir, "pkg"));
    writeFileSync(join(dir, "pkg", "c.txt"), "c");
    git("add", ".");
    git("commit", "-q", "-m", "c");
    writeFileSync(join(dir, "a.txt"), "edited\n");
    writeFileSync(join(dir, "u.txt"), "u");
    mkdirSync(trail);
    writeFileSync(join(trail, "run-events.jsonl"), "{}\n");
    expect(changedPaths(dir, base, trail)).toEqual(["a.txt", "pkg/c.txt", "u.txt"]);
    expect(changedPaths(dir, null, trail)).toEqual(["a.txt", "u.txt"]);
    expect(changedPaths(dir, "f".repeat(40), trail)).toEqual(["a.txt", "u.txt"]);
    expect(treeSubjects.changed(dir, base)).toContain("pkg/c.txt");
    expect(treeSubjects.resolve(dir)).not.toBeNull();
    const plain = mkdtempSync(join(tmpdir(), "pncore-nogit-"));
    dirs.push(plain);
    expect(changedPaths(plain)).toBeNull();
  });

  it("sameTree needs both subjects", () => {
    expect(sameTree(undefined, { headSha: "a", treeDigest: "b" })).toBe(false);
  });
});
