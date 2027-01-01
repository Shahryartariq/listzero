// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { HOME } from "./roster";
import { createShell } from "./shell";
import { createWorkspace, type Workspace } from "./workspace";

let workspace: Workspace;
let base: string;

const put = (folder: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
};
const imports = 'import { expect, it } from "vitest";\nimport { double } from "./a";\n';
const goodTest = `${imports}it("doubles 3", () => expect(double(3)).toBe(6));\n`;

beforeAll(async () => {
  // A tiny repository with a mistake in it, using this one's own tools.
  const root = mkdtempSync(join(tmpdir(), "workspace-"));
  const source = join(root, "source");
  put(source, {
    "src/a.ts": "export const double = (n: number): number => n + 2;\n",
    "src/a.test.ts": `${imports}it("doubles 2", () => expect(double(2)).toBe(4));\n`,
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, module: "ESNext", moduleResolution: "bundler", skipLibCheck: true, noEmit: true, types: [] }, include: ["src"] }),
    "eslint.config.js": 'export default [{ ignores: ["**/*.ts"] }];\n',
    "vite.config.ts": 'export default { test: { include: ["src/**/*.test.ts"] } };\n',
    ".gitignore": "node_modules\n",
  });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: source });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "Start");
  workspace = createWorkspace({ root, source, run: createShell({ home: root }) });
  await workspace.refresh();
  symlinkSync(join(HOME, "node_modules"), join(root, "repo/node_modules"));
  base = await workspace.refresh();
});

const attempt = async (name: string, files: Record<string, string>, tests = ["src/b.test.ts"]) => {
  const folder = await workspace.open(name, base, { branch: `agency/${name}` });
  put(folder, files);
  return workspace.proveFix(name, base, "Doubling works for every number", tests);
};
const fix = { "src/a.ts": "export const double = (n: number): number => n * 2;\n" };

// Each of these starts the real tests, type check and lint, some of them twice.
describe("proving a fix", { timeout: 30_000 }, () => {
  it("takes an approved commit apart exactly as git has it, with a new file too", async () => {
    const { commit } = await attempt("parcel", { ...fix, "src/b.test.ts": goodTest });
    const parcel = await workspace.parcel(commit!);
    expect(parcel).toMatchObject({ parent: base, message: "Doubling works for every number\n", author: { email: "builder@agency.invalid" } });
    expect(parcel.files.map((f) => [f.path, f.mode, f.bytes?.toString()])).toEqual([["src/a.ts", "100644", fix["src/a.ts"]], ["src/b.test.ts", "100644", goodTest]]);
    await expect(workspace.parcel("f".repeat(40))).rejects.toThrow("can't be read");
  });

  it("accepts one whose test fails before and passes after, and keeps the evidence", async () => {
    const check = await attempt("good", { ...fix, "src/b.test.ts": goodTest, ".proof/x.txt": "note" });
    expect(check.why).toBe("");
    expect(check).toMatchObject({ passed: true, files: ["src/a.ts", "src/b.test.ts"] });
    expect(check.evidence.map((e) => [e.title, e.passed])).toEqual([
      ["The new test fails on the old code", true],
      ["The same test passes with the fix", true],
      ["Types", true],
      ["Lint", true],
      ["All unit tests", true],
      ["The change", null],
    ]);
    expect(check.evidence.at(-1)!.body).toContain("+export const double = (n: number): number => n * 2;");
    expect(await workspace.proof("good")).toMatchObject([{ title: "x", mime: "text/plain" }]);
  });

  it.each<[string, Record<string, string>, string[] | undefined, RegExp]>([
    ["passes", { ...fix, "src/b.test.ts": goodTest.replace("double(3)).toBe(6)", "double(2)).toBe(4)") }, undefined, /passes without the fix/],
    ["wrong", { "src/a.ts": "export const double = (n: number): number => n + 4;\n", "src/b.test.ts": goodTest }, undefined, /still fails with the fix/],
    ["breaks", { "src/a.ts": "export const double = (n: number): number => (n === 3 ? 6 : 0);\n", "src/b.test.ts": goodTest }, undefined, /All unit tests failed/],
    ["types", { "src/a.ts": 'export const double = (n: number): number => n * 2;\nexport const x: number = "1";\n', "src/b.test.ts": goodTest }, undefined, /Types failed/],
    ["untested", fix, [], /Name the unit test/],
    ["onlytest", { "src/b.test.ts": goodTest }, undefined, /The fix is missing/],
    ["rules", { ...fix, "src/b.test.ts": goodTest, "vite.config.ts": "export default {};\n", ".github/workflows/x.yml": "x" }, undefined, /can't be changed by an agent: .github\/workflows\/x.yml, vite.config.ts/],
  ])("sends back one that %s", async (name, files, tests, why) => {
    const check = await attempt(name, files, tests);
    expect(check.passed).toBe(false);
    expect(check.why).toMatch(why);
  });

  it("goes on from the last attempt with one commit, and never touches main", async () => {
    await attempt("twice", { "src/a.ts": "export const double = (n: number): number => n + 4;\n", "src/b.test.ts": goodTest });
    put(workspace.folder("twice"), fix);
    expect(await workspace.proveFix("twice", base, "Doubling works", ["src/b.test.ts"])).toMatchObject({ passed: true });
    const count = execFileSync("git", ["rev-list", "--count", `${base}..HEAD`], { cwd: workspace.folder("twice") });
    expect(count.toString().trim()).toBe("1");
    expect(await workspace.refresh()).toBe(base);
  });

  it("leaves nothing behind when a folder is closed", async () => {
    const folder = await workspace.open("gone", base);
    await workspace.close("gone");
    expect(existsSync(folder)).toBe(false);
  });
});
