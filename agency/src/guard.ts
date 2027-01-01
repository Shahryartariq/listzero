/**
 * Decides whether an agent may use a tool, before it does. No AI and no exceptions: anything not on the list
 * is refused. The container, the second Linux user and the sandbox are the walls behind this one.
 */
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isProtected } from "../config/care";

export interface Rules {
  /** The task's own folder. Nothing outside it can be written, and little outside it can be read. */
  folder: string;
  /** Tools this agent has. */
  tools: string[];
  /** Where it may write, inside the folder. */
  writes: "code" | "proof" | "nothing";
  /** Folders outside its own that it may read, such as a helper script. */
  reads?: string[];
}

export type Verdict = { allow: true } | { allow: false; why: string };
const yes: Verdict = { allow: true };
const no = (why: string): Verdict => ({ allow: false, why });

const SECRET = /(^|[/\s"'=:])(\.env(?!\.example\b)[\w.-]*|\.npmrc|\.netrc|\.git-credentials|id_(rsa|ed25519|ecdsa)[\w.]*|[\w.*-]*\.(pem|key|p12|pfx))(?=$|[\s"'/:;,)*?{])|\/proc\/\S*environ|(^|\/)\.(ssh|aws|claude\.json|docker)(\/|$)/i;

/** The real place a path leads to, also when the file doesn't exist yet. */
function real(path: string): string {
  let at = path;
  const rest: string[] = [];
  while (!existsSync(at) && dirname(at) !== at) {
    rest.unshift(basename(at));
    at = dirname(at);
  }
  return join(realpathSync(at), ...rest);
}

const inside = (folder: string, path: string): boolean => path === folder || path.startsWith(folder + sep);

function mayRead(path: unknown, rules: Rules): Verdict {
  if (path === undefined || path === "") return yes;
  if (typeof path !== "string") return no("That is not a path.");
  const place = real(resolve(rules.folder, path));
  if (SECRET.test(path) || SECRET.test(place)) return no("Files with secrets can't be read.");
  const folders = [rules.folder, ...(rules.reads ?? [])].map(real);
  // Packages are links to one shared copy.
  if (folders.some((f) => inside(f, place)) || resolve(rules.folder, path).startsWith(join(rules.folder, "node_modules") + sep))
    return yes;
  return no("Only files in this task's folder can be read.");
}

function mayWrite(path: unknown, rules: Rules): Verdict {
  if (typeof path !== "string" || !path) return no("That is not a path.");
  const folder = real(rules.folder);
  const place = real(resolve(rules.folder, path));
  if (rules.writes === "nothing") return no("This agent only reads. It can't change files.");
  if (SECRET.test(path) || SECRET.test(place)) return no("Files with secrets can't be written.");
  if (!inside(folder, place) || place === folder) return no("Only files in this task's folder can be changed.");
  const name = relative(folder, place).split(sep).join("/");
  if (isProtected(name)) return no(`${name} is one of the agents' own rules, checks or packages. Agents can't change it.`);
  if (rules.writes === "proof" && !name.startsWith(".proof/")) return no("This agent tests. It writes only in .proof/.");
  return yes;
}

/** Splits a command into its simple commands. Anything cleverer than quotes, pipes and "and" is not understood. */
export function simpleCommands(line: string): string[][] | null {
  const commands: string[][] = [[]];
  let word = "";
  let started = false;
  let quote = "";
  const endWord = () => {
    if (started) commands.at(-1)!.push(word);
    word = "";
    started = false;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote === "'") {
      if (c === "'") quote = "";
      else word += c;
      continue;
    }
    if (c === "`" || (c === "$" && /[({]/.test(line[i + 1] ?? ""))) return null;
    if (c === "\\") {
      word += line[++i] ?? "";
      started = true;
    } else if (quote) {
      if (c === quote) quote = "";
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      started = true;
    } else if ((c === "<" && /[<(]/.test(line[i + 1] ?? "")) || (c === ">" && line[i + 1] === "(") || c === "(" || c === ")") return null;
    else if (/[;|\n]/.test(c) || (c === "&" && line[i - 1] !== ">" && line[i + 1] !== ">")) {
      endWord();
      if (commands.at(-1)!.length) commands.push([]);
    } else if (/\s/.test(c)) endWord();
    else if (c === ">" || c === "<") {
      // A redirect: the place it writes is checked like any other word.
      if (/^\d$/.test(word)) {
        word = "";
        started = false;
      }
      endWord();
      if (line[i + 1] === ">") i++;
      if (line[i + 1] === "&") {
        i++;
        while (/[\d-]/.test(line[i + 1] ?? "")) i++;
      } else commands.at(-1)!.push(c === ">" ? "\0write" : "\0read");
    } else {
      word += c;
      started = true;
    }
  }
  if (quote) return null;
  endWord();
  return commands.filter((c) => c.length);
}

const READERS = "ls cat head tail wc grep rg find sort uniq diff cut tr echo printf pwd cd true false test file stat jq basename dirname sleep date seq".split(" ");
const WRITERS = "mkdir touch cp mv rm sed tee".split(" ");
const GIT_READS = "status diff log show blame grep ls-files rev-parse".split(" ");
const TOOLS = "vitest tsc eslint playwright tsx".split(" ");
const SCRIPTS = "test lint typecheck build".split(" ");

function mayRun(line: unknown, rules: Rules): Verdict {
  if (typeof line !== "string" || !line.trim()) return no("There is no command.");
  if (SECRET.test(line)) return no("Files with secrets can't be read or written.");
  if (/--no-verify|--dangerously/.test(line)) return no("Checks can't be skipped.");
  const commands = simpleCommands(line);
  if (!commands) return no("Use simple commands: no $( ), backticks, brackets or <<. Write files with the Write tool.");

  for (const words of commands) {
    for (let i = words.indexOf("\0write"); i !== -1; i = words.indexOf("\0write", i + 1)) {
      const target = words[i + 1] ?? "";
      if (target === "/dev/null") continue;
      const verdict = mayWrite(target, rules);
      if (!verdict.allow) return verdict;
    }
    const args = words.filter((w, i) => !w.startsWith("\0") && words[i - 1] !== "\0write");
    while (/^\w+=/.test(args[0] ?? "")) {
      if (!/^(CI|TZ|NODE_ENV|PW\w*)=/.test(args[0]!)) return no(`Setting ${args[0]!.split("=")[0]} is not allowed.`);
      args.shift();
    }
    const [program = "", ...rest] = args;
    if (!program) continue;
    const paths = rest.filter((a) => !a.startsWith("-"));

    if (READERS.includes(program)) {
      if (program === "find" && rest.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint|fls)/.test(a))) return no("find can only look.");
      if (program === "rg" && rest.some((a) => a.startsWith("--pre"))) return no("rg can only look.");
      if (program === "sort" && rest.some((a) => /^(-o|--output|--compress)/.test(a))) return no("sort can only print.");
      if (!["echo", "printf", "sleep", "date", "seq", "tr"].includes(program))
        // Words that aren't files, such as what grep looks for, lead nowhere and are left alone.
        for (const path of paths.filter((p) => p.includes("..") || existsSync(resolve(rules.folder, p)))) {
          const verdict = mayRead(path, rules);
          if (!verdict.allow) return verdict;
        }
      continue;
    }
    if (WRITERS.includes(program)) {
      if (program === "sed") {
        // sed's own language can write files and run commands, so it is only for printing lines.
        if (rest.some((a) => /^(-[a-z]*[if]|--in-place|--file)/.test(a)) || !/^\d*(,\d*)?p?$/.test(paths[0] ?? "")) return no("Use sed only as sed -n '10,40p' file. Change files with the Edit tool.");
        const verdict = mayRead(paths[1], rules);
        if (!verdict.allow) return verdict;
        continue;
      }
      for (const path of paths) {
        const verdict = mayWrite(path, rules);
        // cp may take from anywhere it can read.
        if (!verdict.allow && !(program === "cp" && path !== paths.at(-1) && mayRead(path, rules).allow)) return verdict;
      }
      continue;
    }
    if (program === "git") {
      const verb = rest.find((a) => !a.startsWith("-")) ?? "";
      if (rest[0]?.startsWith("-") || !GIT_READS.includes(verb))
        return no(`git ${verb} is not allowed. The runner keeps the branch, commits and never touches main.`);
      if (rest.some((a) => /^(--output|--ext-diff|--textconv|-O|--open-files-in-pager)/.test(a))) return no("git can only look.");
      continue;
    }
    if (program === "npm") {
      const script = rest[0] === "run" ? rest[1] : rest[0];
      if (SCRIPTS.includes(script ?? "")) continue;
      return no("Only npm test and npm run lint, typecheck or build are allowed. New packages need the owner's yes.");
    }
    if (program === "npx") {
      if (TOOLS.includes(rest[0] ?? "")) continue;
      return no(`npx ${rest[0] ?? ""} is not allowed. These are: ${TOOLS.join(", ")}.`);
    }
    if (program === "node") {
      if (rest[0]?.startsWith("-") || !rest[0]) return no("node can only run a file.");
      const verdict = mayRead(rest[0], rules);
      if (!verdict.allow) return verdict;
      continue;
    }
    return no(`${program} is not on the list of commands agents can run.`);
  }
  return yes;
}

export function guard(tool: string, input: Record<string, unknown>, rules: Rules): Verdict {
  // How an agent hands in its answer when a set shape is asked for.
  if (tool === "StructuredOutput") return yes;
  if (!rules.tools.includes(tool)) return no(`This agent doesn't have ${tool}.`);
  switch (tool) {
    case "Read":
      return mayRead(input.file_path, rules);
    case "Grep":
    case "Glob": {
      const pattern = tool === "Glob" ? String(input.pattern ?? "") : String(input.glob ?? "");
      if (SECRET.test(pattern)) return no("Files with secrets can't be read.");
      if (pattern.startsWith("/") || pattern.includes("..")) return no("Only files in this task's folder can be read.");
      return mayRead(input.path, rules);
    }
    case "Write":
    case "Edit":
      return mayWrite(input.file_path, rules);
    case "Bash":
      if (input.dangerouslyDisableSandbox) return no("Commands always run in the sandbox.");
      if (input.run_in_background) return no("Commands can't be left running.");
      return mayRun(input.command, rules);
    default:
      return no(`${tool} is not allowed.`);
  }
}
