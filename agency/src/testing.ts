/** A database in memory with the real tables, for tests. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createStore } from "../db/store";
import { HOME } from "./roster";

let template: Promise<PGlite> | undefined;

async function makeTemplate() {
  const client = new PGlite();
  await migrate(drizzle(client), { migrationsFolder: join(HOME, "agency/db/migrations") });
  await client.exec("create role agency_web; create role agency_runner;");
  await client.exec(readFileSync(join(HOME, "agency/db/grants.sql"), "utf8"));
  return client;
}

export async function testStore(now?: () => Date) {
  const client = (await (await (template ??= makeTemplate())).clone()) as PGlite;
  const db = drizzle(client);
  return { client, db, store: createStore(db, now) };
}
