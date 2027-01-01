// @vitest-environment node
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { guard, simpleCommands, type Rules } from "./guard";

let builder: Rules;
let prover: Rules;
let reviewer: Rules;
let outside: string;

beforeAll(() => {
  const root = mkdtempSync(join(tmpdir(), "guard-"));
  const folder = join(root, "t1");
  outside = join(root, "elsewhere");
  for (const d of ["src", ".proof", "agency", "node_modules"]) mkdirSync(join(folder, d), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, "notes.txt"), "private");
  writeFileSync(join(folder, "src/a.ts"), "");
  writeFileSync(join(folder, ".env"), "KEY=1");
  symlinkSync(outside, join(folder, "src/way-out"));
  const tools = ["Read", "Grep", "Glob", "Edit", "Write", "Bash"];
  builder = { folder, tools, writes: "code" };
  prover = { folder, tools, writes: "proof", reads: [join(outside, "try.mjs")] };
  reviewer = { folder, tools: ["Read", "Grep", "Glob"], writes: "nothing" };
});

const run = (command: string, rules = builder) => guard("Bash", { command }, rules).allow;
const write = (file_path: string, rules = builder) => guard("Write", { file_path, content: "" }, rules).allow;
const read = (file_path: string, rules = builder) => guard("Read", { file_path }, rules).allow;

describe("what agents may do", () => {
  it("lets the Builder read, change code and run tests in its folder", () => {
    expect(read("src/a.ts")).toBe(true);
    expect(write(join(builder.folder, "src/new/b.ts"))).toBe(true);
    for (const command of [
      "npx vitest run src/a.test.ts 2>&1 | tail -20",
      "CI=1 npx tsc -b && npx eslint src",
      "git diff --stat; git log --oneline -5",
      "grep -rn 'a|b;c' src > /dev/null",
      "sed -n '10,40p' src/a.ts",
      "grep -n /api/sync src/a.ts",
      "npm run lint",
    ])
      expect(run(command), command).toBe(true);
  });
});

describe("what agents are refused", () => {
  it.each([
    "git push origin HEAD",
    "git checkout main",
    "git commit -m x",
    "git -C /tmp push",
    "git -c alias.x=push x",
    "echo hi && git push",
    "gh pr merge 1",
    "vercel deploy --prod",
  ])("shipping or touching main: %s", (command) => expect(run(command)).toBe(false));

  it.each(["npm install left-pad", "npm i", "npm ci", "npx some-package", "npm publish", "pip install x", "curl https://example.com", "wget x", "ssh host"])(
    "new packages and the network: %s",
    (command) => expect(run(command)).toBe(false),
  );

  it("reading secrets, by any tool", () => {
    expect(read(".env")).toBe(false);
    expect(read(join(builder.folder, ".env.local"))).toBe(false);
    expect(read(".env.example")).toBe(true);
    expect(guard("Grep", { pattern: "KEY", path: ".env" }, builder).allow).toBe(false);
    expect(guard("Grep", { pattern: "KEY", glob: "**/.env*" }, builder).allow).toBe(false);
    expect(guard("Glob", { pattern: "**/*.pem" }, builder).allow).toBe(false);
    for (const command of ["cat .env", "head -1 ./.env.production", "cat ~/.ssh/id_rsa", "cat /proc/self/environ", "cat /proc/1/environ", "grep KEY .env"]) expect(run(command), command).toBe(false);
  });

  it("leaving the task's folder, also through a link", () => {
    expect(read(join(outside, "notes.txt"))).toBe(false);
    expect(read("src/way-out/notes.txt")).toBe(false);
    expect(write(join(outside, "x.ts"))).toBe(false);
    expect(write("../elsewhere/x.ts")).toBe(false);
    expect(write("src/way-out/x.ts")).toBe(false);
    expect(run("cat src/way-out/notes.txt")).toBe(false);
    expect(run("cat ../elsewhere/notes.txt")).toBe(false);
    expect(run(`cat ${outside}/notes.txt`)).toBe(false);
    expect(run("echo x > ../elsewhere/x")).toBe(false);
    expect(guard("Glob", { pattern: "/etc/*" }, builder).allow).toBe(false);
  });

  it("changing their own rules, the checks or the packages", () => {
    for (const file of [".claude/agents/builder.md", "agency/src/guard.ts", ".github/workflows/ci.yml", "CLAUDE.md", ".git/config", ".git", "package.json", "vite.config.ts", "tsconfig.json", "node_modules/x/index.js", ".gitignore"])
      expect(write(file), file).toBe(false);
    for (const command of ["rm -rf .github", "mv agency x", "cp src/a.ts package.json", "echo x >> CLAUDE.md", "tee .claude/x", "sed -i s/a/b/ src/a.ts"]) expect(run(command), command).toBe(false);
  });

  it("skipping checks, leaving the sandbox or hiding a command in another", () => {
    for (const command of ["git commit --no-verify", "echo $(git push)", "echo `git push`", "cat <<EOF", "bash -c 'git push'", "eval x", "sudo ls", "env", "find . -exec rm {} +", "find . -delete", "xargs rm", "node -e 1", "NODE_OPTIONS=--require=x npm test"])
      expect(run(command), command).toBe(false);
    expect(guard("Bash", { command: "ls", dangerouslyDisableSandbox: true }, builder).allow).toBe(false);
    expect(guard("Bash", { command: "npm test", run_in_background: true }, builder).allow).toBe(false);
  });

  it("the Prover changing the app, and the reviewer changing or running anything", () => {
    expect(write("src/a.ts", prover)).toBe(false);
    expect(run("rm src/a.ts", prover)).toBe(false);
    expect(write(".proof/check.mjs", prover)).toBe(true);
    expect(write(".proof/../src/a.ts", prover)).toBe(false);
    expect(write("src/a.ts", reviewer)).toBe(false);
    expect(run("ls", reviewer)).toBe(false);
  });

  it("any tool that isn't on its list", () => {
    for (const tool of ["WebFetch", "WebSearch", "Agent", "Skill", "mcp__github__merge"]) expect(guard(tool, {}, builder).allow).toBe(false);
  });
});

it("splits a line into its simple commands", () => {
  expect(simpleCommands(`a "b c" | d 'e;f' && g\nh`)).toEqual([["a", "b c"], ["d", "e;f"], ["g"], ["h"]]);
  expect(simpleCommands("a 2>&1 > out")).toEqual([["a", "\0write", "out"]]);
  expect(simpleCommands("a 'b")).toBeNull();
});
