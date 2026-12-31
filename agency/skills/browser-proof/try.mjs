// Starts the built site and its API in the current folder, runs one browser script, and stops everything.
// It is one command because an agent's commands are cut off from each other, network included.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const folder = process.cwd();
const script = process.argv[2];
if (!script) throw new Error("Say which script to run, such as .proof/check.mjs");
const need = createRequire(join(folder, "package.json"));
const { chromium, devices, expect } = need("@playwright/test");
const bin = (name) => join(folder, "node_modules", ".bin", name);
mkdirSync(".proof", { recursive: true });

const site = "http://localhost:4173";
const servers = [
  // Not the tsx command: it opens a socket the sandbox doesn't allow.
  spawn(process.execPath, ["--import", "tsx", "server/local.ts"], { stdio: ["ignore", "ignore", "inherit"], detached: true, env: { ...process.env, SITE_URL: site, QUIET: "1" } }),
  spawn(bin("vite"), ["preview", "--port", "4173", "--strictPort"], { stdio: ["ignore", "ignore", "inherit"], detached: true }),
];
const stop = () => {
  for (const s of servers) {
    try {
      process.kill(-s.pid, "SIGKILL");
    } catch {
      // It already ended.
    }
  }
};
process.on("exit", stop);

async function up(url) {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${url} didn't start`);
}

let browser;
let code = 0;
try {
  // The API first, and directly: asking through the site too early fills the output with errors.
  await Promise.all([up("http://localhost:8787/api/config"), up(site)]);
  // The sandbox around this command does what Chromium's own would.
  browser = await chromium.launch({ args: ["--no-sandbox"] });
  const open = async ({ phone = false, ...options } = {}) => {
    const context = await browser.newContext({ ...(phone ? devices["Pixel 7"] : { viewport: { width: 1280, height: 800 } }), baseURL: site, ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    page.on("pageerror", (e) => console.log(`Error on the page: ${e.message}`));
    return page;
  };
  const page = await open();
  const shot = (name, which = page) => which.screenshot({ path: join(".proof", `${String(name).replace(/[^\w-]+/g, "-")}.png`) });
  const { default: run } = await import(pathToFileURL(resolve(script)).href);
  await run({ page, open, shot, expect, log: console.log });
  console.log("The script finished.");
} catch (error) {
  code = 1;
  console.log(`The script stopped: ${error instanceof Error ? error.message : error}`);
} finally {
  await browser?.close();
  stop();
}
process.exit(code);
