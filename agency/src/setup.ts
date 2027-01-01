/**
 * Walks the owner through setting Mission Control up, on Windows, Mac or Linux:
 *   npm run setup --prefix agency
 * It asks for three things, checks each one, and writes them to agency/.env, which is never committed. It can be run again:
 * what is already there is kept unless you paste something new.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { REPO } from "../config/site";
import { HOME } from "./roster";
import { readIfThere } from "./workspace";

const file = join(HOME, "agency/.env");
const TOKEN_PAGE = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name: "Mission Control", description: "Lets the runner open and merge approved changes", target_name: REPO.split("/")[0]!, expires_in: "90", contents: "write", pull_requests: "write", actions: "read" })}`;

const read = () => Object.fromEntries((readIfThere(file) ?? "").split(/\r?\n/).filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])) as Record<string, string | undefined>;
const save = (name: string, value: string) => writeFileSync(file, `${Object.entries({ ...read(), [name]: value }).map(([k, v]) => `${k}=${v}`).join("\n")}\n`, { mode: 0o600 });

/** Asks for something. A secret isn't shown while it is pasted. */
function ask(question: string, secret = false): Promise<string> {
  return new Promise((done) => {
    const lines = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    lines.question(question, (answer) => {
      lines.close();
      if (secret) console.log();
      done(answer.trim());
    });
    // Everything typed after the question is kept off the screen.
    if (secret) (lines as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = () => {};
  });
}
const step = (number: number, title: string) => console.log(`\n${number}. ${title}`);
const good = (text: string) => console.log(`   ✓ ${text}`);
const bad = (text: string) => console.log(`   ✗ ${text}`);
const get = (url: string, headers: Record<string, string>) => fetch(url, { headers: { "user-agent": "listzero-mission-control", ...headers }, signal: AbortSignal.timeout(15_000) });

/** Keeps what is there, or asks until the check agrees or the owner presses Enter on nothing. */
async function secret(name: string, hint: string, check: (value: string) => Promise<string | null>): Promise<boolean> {
  for (let value = read()[name] ?? ""; ; ) {
    const wrong = value ? await check(value).catch(() => "It couldn't be checked. Is the internet on?") : null;
    if (value && !wrong) {
      save(name, value);
      return true;
    }
    if (wrong) bad(wrong);
    else console.log(hint.replace(/^/gm, "   "));
    value = await ask("   Paste it here, or press Enter to skip: ", true);
    if (!value) return false;
  }
}

if (!process.stdin.isTTY) {
  console.error("Run this in a terminal: it asks you for a few things.");
  process.exit(1);
}
console.log("Setting up Mission Control. Nothing you paste leaves this computer, except to check that it works.");

step(1, "Programs");
const major = Number(process.versions.node.split(".")[0]);
if (major >= 22) good(`Node.js ${process.versions.node}`);
else bad("Node.js 22 or newer is needed: https://nodejs.org");
const docker = spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { encoding: "utf8" });
const hasDocker = docker.status === 0;
if (hasDocker) good(`Docker ${docker.stdout.trim()}`);
else bad(docker.error ? "Docker Desktop is needed: https://www.docker.com/products/docker-desktop" : "Docker is installed but not running. Start Docker Desktop.");

step(2, "Its own database");
let hasDatabase = !!read().AGENCY_DATABASE_URL;
if (hasDatabase && !/^y/i.test(await ask("   It is already set up. Set it up again, after an update? It gives the dashboard a new address. (y/N) "))) good("Kept as it is");
else {
  console.log("   Make a new, empty project at https://console.neon.tech (not Listzero's own), press Connect and copy the address.");
  hasDatabase = spawnSync(process.execPath, ["--import", "tsx", "agency/src/setup-db.ts"], { cwd: HOME, stdio: "inherit" }).status === 0;
  if (hasDatabase) console.log("   Copy the address above now. You need it in Vercel, and it isn't kept anywhere.");
}

step(3, "The key the agents think with");
const hasKey = await secret(
  "ANTHROPIC_API_KEY",
  "At https://platform.claude.com make a workspace for this alone, with a monthly limit and automatic top-up off.\nThen make a key in it.",
  async (key) => ((await get("https://api.anthropic.com/v1/models?limit=1", { "x-api-key": key, "anthropic-version": "2023-06-01" })).ok ? null : "Anthropic doesn't accept this key."),
);
if (hasKey) good("The key works");

step(4, "The token that puts approved changes live");
const hasToken = await secret(
  "AGENCY_GITHUB_TOKEN",
  `Open this page. The rights are filled in: choose "Only select repositories", then ${REPO}.\n${TOKEN_PAGE}\nAgents never see it. Without it, an approved change isn't merged for you.`,
  async (token) => {
    const response = await get(`https://api.github.com/repos/${REPO}`, { authorization: `Bearer ${token}` });
    if (!response.ok) return "GitHub doesn't accept this token.";
    return ((await response.json()) as { permissions?: { push?: boolean } }).permissions?.push ? null : `This token can't change ${REPO}.`;
  },
);
if (hasToken) good("The token works");

step(5, "Your day");
const zone = read().TZ && read().TZ !== "UTC" ? read().TZ! : Intl.DateTimeFormat().resolvedOptions().timeZone;
save("TZ", zone);
good(`The daily budget starts at midnight in ${zone}`);

step(6, "The lock on main");
try {
  const rules = (await (await get(`https://api.github.com/repos/${REPO}/rules/branches/main`, {})).json()) as { type: string }[];
  const has = (type: string) => rules.some((r) => r.type === type);
  if (has("pull_request") && has("required_status_checks")) good("main takes only pull requests with passing checks");
  else bad(`main isn't protected yet. Do this before you start the agents: https://github.com/${REPO}/settings/rules/new?target=branch`);
} catch {
  bad("GitHub couldn't be asked whether main is protected.");
}

console.log(`
What is left is on the web:
- In Vercel, for Production only: MANAGER_DATABASE_URL (the address from step 2) and MANAGER_OWNER_EMAIL (your Listzero
  account's email). Then deploy again.
- In Listzero, under Account: add a passkey. The dashboard doesn't open without a second factor.
`);
if (hasDocker && hasDatabase && hasKey && /^y/i.test(await ask("Start the runner now? The first time takes some minutes. (y/N) ")))
  process.exit(spawnSync("docker", ["compose", "up", "--build", "-d"], { cwd: join(HOME, "agency"), stdio: "inherit" }).status ?? 1);
console.log("To start it later: docker compose up --build -d, in the agency folder.");
