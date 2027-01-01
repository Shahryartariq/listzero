/**
 * The API on Vercel. `npm run build` bundles this file into api/_bundle.js, and api/index.js
 * (the Vercel Function) re-exports it. vercel.json sends every /api/* address here.
 */
import { fileURLToPath } from "node:url";
import { attachDatabasePool, waitUntil } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { createApp } from "./app";
import type { Database } from "./auth";
import { noMailer, smtpMailer } from "./email";
import { readConfig, verifiedTls } from "./env";
import type { ManagerDb } from "./manager-data";
import * as schema from "./schema";
import { webPushSender } from "./webpush";

const { config, missing } = readConfig(process.env);

let db: Database | undefined;
if (config) {
  const pool = new Pool({ connectionString: verifiedTls(config.databaseUrl), max: 5 });
  // Lets Vercel close idle connections before it suspends the function.
  attachDatabasePool(pool);
  db = drizzle(pool, { schema }) as unknown as Database;
} else if (process.env.DATABASE_URL || process.env.BETTER_AUTH_SECRET) {
  // Half set up: say what is missing. With nothing set, accounts are simply off, and that is quiet.
  console.warn(`[api] accounts are off: ${missing.join("; ")}`);
}

let manager: { db: ManagerDb; files: string } | undefined;
if (config?.manager) {
  const pool = new Pool({ connectionString: verifiedTls(config.manager.databaseUrl), max: 3 });
  attachDatabasePool(pool);
  // This file is bundled into api/_bundle.js, and the page is built next to it.
  manager = { db: drizzle(pool) as unknown as ManagerDb, files: fileURLToPath(new URL("./_manager", import.meta.url)) };
}

const app = createApp({
  config,
  missing,
  db,
  mailer: config?.smtp ? smtpMailer({ ...config, smtp: config.smtp }) : noMailer,
  background: waitUntil,
  push: config?.push ? webPushSender(config.push) : undefined,
  manager,
});

export default {
  fetch(request: Request): Promise<Response> {
    return app(request);
  },
};
