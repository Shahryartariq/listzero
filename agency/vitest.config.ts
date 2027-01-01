import { defineConfig } from "vitest/config";

// The one test file that needs the Agent SDK. The rest of agency/ is tested with the app: npm test.
export default defineConfig({ test: { root: import.meta.dirname, include: ["src/claude.test.ts"], testTimeout: 60_000 } });
