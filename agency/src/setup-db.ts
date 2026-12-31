/**
 * Makes or updates Mission Control's database and its two users. Run it once, and again after an update.
 *   npm run setup-db            (asks for the address, or reads AGENCY_ADMIN_DATABASE_URL)
 * It writes the runner's address to agency/.env, and prints the dashboard's for you to put in Vercel.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { verifiedTls } from "../../server/env";
import { HOME } from "./roster";
import { readIfThere } from "./workspace";

let admin = process.env.AGENCY_ADMIN_DATABASE_URL?.trim() ?? "";
if (!admin && process.stdin.isTTY) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  admin = (await ask.question("Paste the address of the new, empty database made for Mission Control: ")).trim();
  ask.close();
}
if (!/^postgres(ql)?:\/\//.test(admin)) {
  console.error("That isn't a database address. It starts with postgresql:// and Neon shows it under Connect.");
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: verifiedTls(admin), max: 1 });
try {
  const { rows } = await pool.query<{ found: string | null }>(`select to_regclass('public."user"')::text as found`);
  if (rows[0]?.found) throw new Error("This looks like Listzero's own database. Mission Control needs a separate one. Nothing was changed.");

  await migrate(drizzle(pool), { migrationsFolder: join(HOME, "agency/db/migrations") });
  const address = async (user: string) => {
    const password = randomBytes(24).toString("base64url");
    const { rowCount } = await pool.query("select 1 from pg_roles where rolname = $1", [user]);
    // The name is fixed below and the password has only letters, digits, - and _.
    await pool.query(`${rowCount ? "alter" : "create"} role ${user} with login password '${password}'`);
    const url = new URL(admin);
    url.username = user;
    url.password = password;
    return url.toString();
  };
  const web = await address("agency_web");
  const runner = await address("agency_runner");
  await pool.query(readFileSync(join(HOME, "agency/db/grants.sql"), "utf8"));

  const file = join(HOME, "agency/.env");
  const rest = (readIfThere(file) ?? "").split("\n").filter((l) => l && !l.startsWith("AGENCY_DATABASE_URL="));
  writeFileSync(file, [...rest, `AGENCY_DATABASE_URL=${runner}`, ""].join("\n"), { mode: 0o600 });
  console.log(`The database is ready. The runner's address is in ${file}.`);
  console.log(`\nPut this in Vercel as MANAGER_DATABASE_URL (Production only), then redeploy:\n${web}`);
} finally {
  await pool.end();
}
