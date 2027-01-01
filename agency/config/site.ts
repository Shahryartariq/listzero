/** What the agents work on, and where it runs. */
export const REPO = "Shahryartariq/listzero";
export const SITE = "https://listzero.vercel.app";

/** Checks on GitHub that must pass before a merge, by name (.github/workflows). Any other that fails stops it too. */
export const REQUIRED_CHECKS = ["Lint, types, unit tests, build", "Mission Control runner", "Browser tests", "Scan the code"];
