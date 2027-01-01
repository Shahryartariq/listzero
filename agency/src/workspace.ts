/**
 * The agents' copy of the code: one folder and branch for each task, and the checks the runner does itself.
 * An agent saying "the tests pass" is not proof. The runner runs them.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isProtected } from "../config/care";
import type { Evidence } from "../db/store";
import type { Shell } from "./shell";

export interface Check {
  passed: boolean;
  /** What the agent is told when it didn't pass. */
  why: string;
  evidence: Omit<Evidence, "taskId">[];
  commit?: string;
  files?: string[];
}

/** One commit, taken apart so it can be sent to GitHub file by file and compared there. */
export interface Parcel {
  tree: string;
  parent: string;
  message: string;
  author: { name: string; email: string; date: string };
  /** bytes is null for a file that is gone. */
  files: { path: string; mode: string; bytes: Buffer | null }[];
}

export interface Workspace {
  /** Brings the copy up to date with main. Returns the commit. */
  refresh(signal?: AbortSignal): Promise<string>;
  /** A fresh folder at a commit, on a new branch or on none. */
  open(name: string, commit: string, options?: { branch?: string; build?: boolean; signal?: AbortSignal }): Promise<string>;
  /** Keeps an existing folder, so a second attempt goes on from the first. */
  has(name: string): boolean;
  folder(name: string): string;
  close(name: string): Promise<void>;
  /** Saves the work as one commit and proves it: the test fails without the change and passes with it. */
  proveFix(name: string, base: string, title: string, testFiles: string[], signal?: AbortSignal): Promise<Check>;
  diff(name: string, base: string): Promise<string>;
  /** What exactly is in a commit. */
  parcel(commit: string): Promise<Parcel>;
  /** Pictures and notes an agent left in .proof/. */
  proof(name: string): Promise<{ title: string; mime: string; bytes: Buffer }[]>;
}

const TEST = /^(src|server)\/[\w./-]+\.test\.tsx?$/;
const tail = (text: string, lines = 60) => text.trimEnd().split("\n").slice(-lines).join("\n");

interface VitestReport {
  numFailedTests: number;
  numPassedTests: number;
  testResults: { assertionResults: { fullName: string; status: string; failureMessages: string[] }[] }[];
}

export function readIfThere(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function createWorkspace(options: { root: string; source: string; run: Shell; locked?: boolean }): Workspace {
  const { root, run } = options;
  const repo = join(root, "repo");
  const tasks = join(root, "tasks");
  const bin = (name: string) => join(repo, "node_modules", ".bin", name);

  async function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string> {
    const result = await run("git", args, { cwd, signal });
    if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${tail(result.out, 5)}`);
    return result.bytes.toString("utf8").trimEnd();
  }

  /** Packages are shared and can't be changed from a task. The few folders tools write to are the task's own. */
  async function linkPackages(folder: string) {
    const shared = join(repo, "node_modules");
    if (!existsSync(shared)) return;
    await run("mkdir", ["-p", join(folder, "node_modules")], { cwd: folder });
    const names = readdirSync(shared).filter((n) => !n.startsWith(".") || n === ".bin");
    await run("ln", ["-sfn", ...names.map((n) => join(shared, n)), join(folder, "node_modules")], { cwd: folder });
  }

  async function vitest(folder: string, files: string[], signal?: AbortSignal): Promise<{ report: VitestReport | null; out: string; code: number }> {
    const result = await run(bin("vitest"), ["run", ...files, "--reporter=default", "--reporter=json", "--outputFile.json=node_modules/.report.json"], { cwd: folder, signal });
    const saved = await run("cat", ["node_modules/.report.json"], { cwd: folder });
    let report: VitestReport | null = null;
    if (saved.code === 0) {
      try {
        report = JSON.parse(saved.bytes.toString("utf8")) as VitestReport;
      } catch {
        // No readable report: the caller goes by the exit code and the output.
      }
    }
    return { report, out: result.out, code: result.code };
  }

  const failedNames = (report: VitestReport | null) =>
    (report?.testResults ?? []).flatMap((f) => f.assertionResults.filter((a) => a.status === "failed").map((a) => a.fullName));

  /** The shared copy is changed by one at a time: git refuses two at once. */
  let turn: Promise<unknown> = Promise.resolve();
  function inTurn<T>(job: () => Promise<T>): Promise<T> {
    const mine = turn.then(job, job);
    turn = mine.catch(() => {});
    return mine;
  }

  const workspace: Workspace = {
    folder: (name) => join(tasks, name),
    has: (name) => existsSync(join(tasks, name)),

    refresh: (signal) => inTurn(async () => {
      if (!existsSync(join(repo, ".git"))) {
        await git(root, ["clone", "--no-tags", options.source, repo], signal);
        await run("mkdir", ["-p", tasks], { cwd: root });
        writeProofExclude(await git(repo, ["rev-parse", "--absolute-git-dir"]));
      }
      await git(repo, ["fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"], signal);
      await git(repo, ["checkout", "--force", "--detach", "origin/main"], signal);
      const lock = readIfThere(join(repo, "package-lock.json"));
      if (lock !== null) {
        const print = createHash("sha256").update(lock).digest("hex");
        const stamp = join(root, ".packages");
        if (readIfThere(stamp) !== print) {
          rmSync(join(repo, "node_modules"), { recursive: true, force: true });
          const installed = await run("npm", ["ci", "--no-audit", "--no-fund"], { cwd: repo, signal, minutes: 15 });
          if (installed.code !== 0) throw new Error(`Installing packages failed: ${tail(installed.out, 5)}`);
          // From here on the agents can use the packages and not change them.
          if (options.locked) lockPackages(join(repo, "node_modules"));
          writeFileSync(stamp, print);
        }
      }
      return git(repo, ["rev-parse", "origin/main"], signal);
    }),

    async open(name, commit, { branch, build, signal } = {}) {
      await workspace.close(name);
      const folder = workspace.folder(name);
      const where = branch ? ["-B", branch, folder, commit] : ["--detach", folder, commit];
      await inTurn(() => git(repo, ["worktree", "add", "--force", ...where], signal));
      await linkPackages(folder);
      if (build) {
        const built = await run("npm", ["run", "build"], { cwd: folder, signal });
        if (built.code !== 0) throw new Error(`The site didn't build: ${tail(built.out, 15)}`);
      }
      return folder;
    },

    async close(name) {
      if (!existsSync(workspace.folder(name))) return;
      await run("rm", ["-rf", workspace.folder(name)], { cwd: root });
      await inTurn(() => git(repo, ["worktree", "prune"]));
    },

    async proveFix(name, base, title, testFiles, signal) {
      const folder = workspace.folder(name);
      const evidence: Check["evidence"] = [];
      const back = (why: string): Check => ({ passed: false, why, evidence });

      // Earlier attempts are folded in, so the branch is always one commit on top of where it started.
      await git(folder, ["add", "--all"], signal);
      await git(folder, ["reset", "--soft", base], signal);
      const changes = (await git(folder, ["diff", "--cached", "--no-renames", "--name-status", base], signal))
        .split("\n")
        .filter(Boolean)
        .map((line) => ({ kind: line[0]!, path: line.slice(line.indexOf("\t") + 1) }));
      const files = changes.map((c) => c.path);
      if (!files.length) return back("Nothing was changed.");
      const kept = files.filter(isProtected);
      if (kept.length) return back(`These files can't be changed by an agent: ${kept.join(", ")}.`);
      const removed = changes.filter((c) => c.kind === "D" && /\.(test|spec)\./.test(c.path));
      if (removed.length) return back(`Tests can't be deleted: ${removed.map((c) => c.path).join(", ")}.`);
      const tests = testFiles.filter((f) => TEST.test(f) && files.includes(f) && !f.includes(".."));
      if (!tests.length) return back("Name the unit test you added or changed, in src/ or server/. A fix without a test isn't proven.");
      if (files.every((f) => tests.includes(f))) return back("Only tests changed. The fix is missing.");

      const who = ["-c", "user.name=Listzero Builder", "-c", "user.email=builder@agency.invalid", "-c", "core.hooksPath=/dev/null"];
      const saved = await run("git", [...who, "commit", "--no-gpg-sign", "-m", title], { cwd: folder, signal, env: { TZ: "UTC" } });
      if (saved.code !== 0) throw new Error(`git commit failed: ${tail(saved.out, 5)}`);
      const commit = await git(folder, ["rev-parse", "HEAD"], signal);

      // The new test on the old code. It has to fail, or it doesn't show the problem.
      const before = await workspace.open(`${name}-before`, base, { signal });
      try {
        await git(before, ["checkout", commit, "--", ...tests], signal);
        const old = await vitest(before, tests, signal);
        const names = failedNames(old.report);
        evidence.push({ kind: "test", title: "The new test fails on the old code", passed: names.length > 0, commit: base, body: tail(old.out) });
        if (!names.length)
          return back(
            old.code === 0
              ? "The new test passes without the fix, so it doesn't show the problem."
              : `The new test doesn't run on the old code, so it can't show the problem there. Test what already existed.\n${tail(old.out, 15)}`,
          );
        const fixed = await vitest(folder, tests, signal);
        const still = failedNames(fixed.report);
        const passed = fixed.code === 0 && still.length === 0;
        evidence.push({ kind: "test", title: "The same test passes with the fix", passed, commit, body: tail(fixed.out) });
        if (!passed) return back(`The new test still fails with the fix.\n${tail(fixed.out, 30)}`);
      } finally {
        await workspace.close(`${name}-before`);
      }

      const checks: [string, string, string[]][] = [
        ["Types", "tsc", ["-b"]],
        ["Lint", "eslint", ["."]],
        ["All unit tests", "vitest", ["run"]],
      ];
      for (const [label, program, args] of checks) {
        const result = await run(bin(program), args, { cwd: folder, signal });
        evidence.push({ kind: "check", title: label, passed: result.code === 0, commit, body: tail(result.out) });
        if (result.code !== 0) return back(`${label} failed.\n${tail(result.out, 40)}`);
      }
      evidence.push({ kind: "diff", title: "The change", passed: null, commit, body: await git(folder, ["format-patch", "--stdout", base], signal) });
      return { passed: true, why: "", evidence, commit, files };
    },

    diff: (name, base) => git(workspace.folder(name), ["diff", base, "HEAD"]),

    async parcel(commit) {
      const bytes = async (type: "commit" | "blob", sha: string) => {
        const { code, bytes, out } = await run("git", ["cat-file", type, sha], { cwd: repo });
        if (code !== 0) throw new Error(`The change can't be read: ${tail(out, 3)}`);
        // Git names everything by its contents. Working the name out again shows this is the real thing.
        if (createHash("sha1").update(`${type} ${bytes.length}\0`).update(bytes).digest("hex") !== sha) throw new Error("The change isn't what was approved.");
        return bytes;
      };
      const text = (await bytes("commit", commit)).toString("utf8");
      const [head = "", ...message] = text.split("\n\n");
      const field = (name: string) => [...head.matchAll(new RegExp(`^${name} (.+)$`, "gm"))].map((m) => m[1]!);
      const [tree] = field("tree");
      const [parent, second] = field("parent");
      const [, name, email, seconds] = /^(.*) <(.*)> (\d+) /.exec(field("author")[0] ?? "") ?? [];
      if (!tree || !parent || second || !name || !email) throw new Error("The change isn't one ordinary commit.");
      const { bytes: raw } = await run("git", ["diff-tree", "-r", "-z", "--no-renames", parent, commit], { cwd: repo });
      const parts = raw.toString("utf8").split("\0").filter(Boolean);
      const files: Parcel["files"] = [];
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const [, mode = "", , sha = "", kind] = parts[i]!.split(" ");
        const path = parts[i + 1]!;
        if (kind === "D") files.push({ path, mode: "100644", bytes: null });
        else if (/^100(644|755)$/.test(mode)) files.push({ path, mode, bytes: await bytes("blob", sha) });
        else throw new Error(`${path} is a link, and links aren't sent.`);
      }
      return { tree, parent, message: message.join("\n\n"), author: { name, email, date: new Date(Number(seconds) * 1000).toISOString().replace(".000Z", "Z") }, files };
    },

    async proof(name) {
      const folder = workspace.folder(name);
      // Listed and read as the agents' user, so a link in there can't reach a file only the runner may see.
      const listed = await run("find", [".proof", "-maxdepth", "1", "-type", "f", "-size", "-1500k", "-name", "*.*"], { cwd: folder });
      if (listed.code !== 0) return [];
      const found = [];
      for (const path of listed.bytes.toString("utf8").split("\n").filter(Boolean).sort()) {
        const mime = path.endsWith(".png") ? "image/png" : path.endsWith(".txt") ? "text/plain" : null;
        if (!mime || found.length >= 8) continue;
        const { bytes } = await run("cat", ["--", path], { cwd: folder });
        if (mime === "image/png" && bytes.subarray(1, 4).toString() !== "PNG") continue;
        found.push({ title: path.replace(/^\.proof\//, "").replace(/\.\w+$/, "").replace(/[-_]/g, " "), mime, bytes });
      }
      return found;
    },
  };

  /** What agents save as proof never becomes part of a commit, and neither do links to packages. */
  function writeProofExclude(gitDir: string) {
    mkdirSync(join(gitDir, "info"), { recursive: true });
    writeFileSync(join(gitDir, "info", "exclude"), ".proof/\nnode_modules\n");
  }

  return workspace;
}

function lockPackages(folder: string) {
  // The runner is root in its container; the agents are not.
  spawnSync("chown", ["-R", "root:root", folder]);
}

