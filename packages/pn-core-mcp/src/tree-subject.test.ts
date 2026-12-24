import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { computeTreeSubject, sameTree } from "./tree-subject.js";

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

  it("ignores gitignored files and the .pncore trails, from any subdirectory", () => {
    const dir = repo();
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "k.txt"), "k");
    const before = computeTreeSubject(join(dir, "sub"));
    mkdirSync(join(dir, "ignored"));
    writeFileSync(join(dir, "ignored", "x"), "x");
    mkdirSync(join(dir, "sub", ".pncore"), { recursive: true });
    writeFileSync(join(dir, "sub", ".pncore", "run-events.jsonl"), "{}\n");
    mkdirSync(join(dir, ".pncore"));
    writeFileSync(join(dir, ".pncore", "workflow-runs.jsonl"), "{}\n");
    expect(sameTree(before, computeTreeSubject(dir))).toBe(true);
  });

  it("sameTree needs both subjects", () => {
    expect(sameTree(undefined, { headSha: "a", treeDigest: "b" })).toBe(false);
  });
});
