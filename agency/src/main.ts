/** Starts the runner. It only calls out: to the database, to GitHub for the public code, and to Anthropic. */
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { verifiedTls } from "../../server/env";
import { LIMITS } from "../config/limits";
import { REPO, SITE } from "../config/site";
import { createStore } from "../db/store";
import { claudeSessions } from "./claude";
import { createHub } from "./hub";
import { createLoop } from "./loop";
import { readRoster } from "./roster";
import { createShell, type Account } from "./shell";
import { createSite } from "./site";
import { createWorkspace } from "./workspace";

const setting = (name: string): string => {
  const value = process.env[name]?.trim();
  if (value) return value;
  console.error(`${name} is not set. See docs/agency/RUNNING.md.`);
  process.exit(1);
};

const databaseUrl = setting("AGENCY_DATABASE_URL");
const apiKey = setting("ANTHROPIC_API_KEY");
// Without it everything works except putting an approved change live.
const githubToken = process.env.AGENCY_GITHUB_TOKEN?.trim() || undefined;
const root = process.env.AGENCY_WORK_DIR?.trim() || join(homedir(), ".listzero-agency");
const uid = Number(process.env.AGENCY_AGENT_UID) || undefined;
const account: Account = { uid, gid: uid, home: process.env.AGENCY_AGENT_HOME?.trim() || homedir() };
mkdirSync(root, { recursive: true });

// The secrets are in this process now. Nothing started from here gets them by accident.
for (const name of ["AGENCY_DATABASE_URL", "AGENCY_ADMIN_DATABASE_URL", "ANTHROPIC_API_KEY", "AGENCY_GITHUB_TOKEN"]) delete process.env[name];

const pool = new pg.Pool({ connectionString: verifiedTls(databaseUrl), max: 4 });
pool.on("error", (e) => console.error("The database connection dropped:", e.message));
const store = createStore(drizzle(pool));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Two runners would do everything twice. A live one shows a new heartbeat within seconds.
const before = await store.runner();
if (before && before.status !== "stopped" && Date.now() - before.heartbeatAt.getTime() < 20_000) {
  console.log("Checking that no other runner is on…");
  await wait(10_000);
  if ((await store.runner())!.heartbeatAt > before.heartbeatAt) {
    console.error("Another runner is already on.");
    process.exit(1);
  }
}

const loop = createLoop({
  store,
  workspace: createWorkspace({ root, source: process.env.AGENCY_SOURCE?.trim() || `https://github.com/${REPO}.git`, run: createShell(account), locked: uid !== undefined }),
  hub: createHub({ repo: REPO, token: githubToken, baseUrl: process.env.AGENCY_GITHUB_URL?.trim() || undefined }),
  site: createSite(process.env.AGENCY_SITE?.trim() || SITE),
  start: claudeSessions({ account, apiKey, baseUrl: process.env.ANTHROPIC_BASE_URL?.trim() || undefined, sandbox: process.env.AGENCY_SANDBOX !== "off", weakerSandbox: process.env.AGENCY_SANDBOX === "weaker" }),
  agents: readRoster(),
  limits: LIMITS,
  timeZone: process.env.TZ?.trim() || "UTC",
});

let ending = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    if (ending) return;
    ending = true;
    void loop.halt("owner").finally(() => process.exit(0));
  });

await loop.open();
console.log("The runner is on.");
let trouble = 0;
while (!ending) {
  try {
    if (!(await loop.tick())) break;
    trouble = 0;
  } catch (error) {
    // Usually the database being away for a moment. Without it nobody could pause, so after a minute everything stops.
    console.error("This round failed:", error instanceof Error ? error.message : error);
    if (++trouble === 20) await loop.halt("owner").catch(() => {});
  }
  await wait(2_000);
}
if (!ending) {
  console.log("Stopped from the dashboard. Start it again when you want it back.");
  await pool.end();
  process.exit(0);
}
