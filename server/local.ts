/**
 * The API on your own machine, for `npm run dev` and for the browser tests.
 *
 * It keeps the database in memory (PGlite: real Postgres, compiled to run inside Node), so nothing
 * needs installing, and it keeps every email in an outbox instead of sending it. Vite forwards
 * /api to this server, so the browser sees one site.
 *
 *   npm run api                   starts it on http://localhost:8787
 *   GET /api/__test/outbox?to=…   the emails "sent" so far (only exists here, never in production)
 *   POST /api/__test/google-only?email=…   removes an account's password, as if it had only ever
 *                                 signed in with Google (only exists here, never in production)
 *
 *   POST /api/__test/second-factor?email=…   counts that person's sessions as signed in with a code
 *                                 (only exists here, never in production)
 *
 * Mission Control is at /manager for owner@listzero.test, with made-up work in a database in memory, or with the runner's
 * real work when MANAGER_DATABASE_URL and MANAGER_OWNER_EMAIL are set.
 * With VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and CRON_SECRET set, reminders go to real browsers too.
 */
import { createServer, type IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import { addSample } from "../agency/src/sample";
import { createApp } from "./app";
import type { Database } from "./auth";
import { outboxMailer, type Mail } from "./email";
import { readConfig, verifiedTls } from "./env";
import type { ManagerDb } from "./manager-data";
import * as schema from "./schema";
import { webPushSender } from "./webpush";

const port = Number(process.env.PORT ?? 8787);
const site = process.env.SITE_URL ?? "http://localhost:5173";

const { config, missing } = readConfig(
  {
    DATABASE_URL: "pglite://memory",
    // Only ever used on this machine, with a database that vanishes when the server stops.
    BETTER_AUTH_SECRET: "local-development-only-secret-not-used-anywhere-else",
    BETTER_AUTH_URL: site,
    PWNED_PASSWORD_CHECK: "false",
    ADMIN_EMAILS: "admin@listzero.test",
    MANAGER_DATABASE_URL: "pglite://manager",
    MANAGER_OWNER_EMAIL: "owner@listzero.test",
    ...process.env,
  },
  { emailOutbox: true },
);
if (!config) throw new Error(`Cannot start the local API: ${missing.join("; ")}`);

const client = new PGlite(process.env.PGLITE_DIR);
const db = drizzle(client, { schema });
await migrate(db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });

/** Mission Control's data: the runner's own database when MANAGER_DATABASE_URL names one, otherwise made-up work in memory. */
async function openManagerDb(): Promise<ManagerDb> {
  const url = config!.manager!.databaseUrl;
  if (/^postgres/.test(url)) return drizzlePg(new pg.Pool({ connectionString: verifiedTls(url), max: 3 })) as unknown as ManagerDb;
  const memory = drizzle(new PGlite());
  await migrate(memory, { migrationsFolder: fileURLToPath(new URL("../agency/db/migrations", import.meta.url)) });
  await addSample(memory);
  return memory as unknown as ManagerDb;
}
const managerDb = await openManagerDb();

const outbox: Mail[] = [];
const app = createApp({
  config,
  missing,
  db: db as unknown as Database,
  mailer: outboxMailer(outbox, process.env.QUIET !== "1"),
  push: config.push ? webPushSender(config.push) : undefined,
  manager: { db: managerDb, files: fileURLToPath(new URL("../api/_manager", import.meta.url)) },
});

async function toRequest(req: IncomingMessage, signal: AbortSignal): Promise<Request> {
  const url = new URL(req.url ?? "/", site);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(name, v);
    else if (value !== undefined) headers.set(name, value);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const chunks: Buffer[] = [];
  if (hasBody) for await (const chunk of req) chunks.push(chunk as Buffer);
  return new Request(url, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined, signal });
}

createServer(async (req, res) => {
  try {
    const left = new AbortController();
    res.on("close", () => left.abort());
    const request = await toRequest(req, left.signal);
    const { pathname, searchParams } = new URL(request.url);
    let response: Response;
    if (pathname === "/api/__test/outbox") {
      response = Response.json(outbox.filter((m) => !searchParams.get("to") || m.to === searchParams.get("to")));
    } else if (pathname === "/api/__test/google-only" && request.method === "POST") {
      const [person] = await db.select().from(schema.user).where(eq(schema.user.email, searchParams.get("email") ?? ""));
      if (person) await db.delete(schema.account).where(and(eq(schema.account.userId, person.id), eq(schema.account.providerId, "credential")));
      response = Response.json({ ok: Boolean(person) });
    } else if (pathname === "/api/__test/second-factor" && request.method === "POST") {
      const [person] = await db.select().from(schema.user).where(eq(schema.user.email, searchParams.get("email") ?? ""));
      if (person) await db.update(schema.session).set({ signInMethod: "two-factor" }).where(eq(schema.session.userId, person.id));
      response = Response.json({ ok: Boolean(person) });
    } else {
      response = await app(request);
    }
    res.statusCode = response.status;
    // Set-Cookie must stay as separate headers; everything else can be copied as is.
    for (const [name, value] of response.headers) if (name !== "set-cookie") res.setHeader(name, value);
    const cookies = response.headers.getSetCookie();
    if (cookies.length > 0) res.setHeader("set-cookie", cookies);
    // Sent as it comes, for live updates.
    if (response.body) for await (const part of response.body) res.write(part);
    res.end();
  } catch (error) {
    console.error("[local api]", error);
    res.statusCode = 500;
    res.end("Server error");
  }
}).listen(port, () => {
  console.info(`Listzero API for ${site} on http://localhost:${port} (in-memory database, emails kept in an outbox)`);
});
