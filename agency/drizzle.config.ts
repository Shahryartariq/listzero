import { defineConfig } from "drizzle-kit";

// Mission Control's own database, never the one with people's tasks.
// From the main folder: npm run agency:db:generate
export default defineConfig({
  dialect: "postgresql",
  schema: "./agency/db/schema.ts",
  out: "./agency/db/migrations",
});
