/** Which files need more than an ordinary look. */

/** Agents never change these: their own rules, the checks that judge them, the packages, and anything with a secret. */
const PROTECTED = [
  /^\.claude(\/|$)/,
  /^agency(\/|$)/,
  /^docs\/agency(\/|$)/,
  /^\.github(\/|$)/,
  /^\.git(\/|$|ignore$|attributes$)/,
  /^CLAUDE\.md$/,
  /(^|\/)\.env/,
  /(^|\/)\.npmrc$/,
  /(^|\/)node_modules(\/|$)/,
  /^package(-lock)?\.json$/,
  /^tsconfig[^/]*\.json$/,
  /^(vite|vite\.manager|playwright|eslint|drizzle)\.config\.\w+$/,
  /^\.dockerignore$/,
  /^src\/test-setup\.ts$/,
];

/** Changing one of these is allowed, and the owner is told why it needs a closer look. */
const CARE: [RegExp, string][] = [
  [/^drizzle\/|^server\/schema\.ts$/, "Changes the database"],
  [/^server\/(auth|admin|env|manager)[^/]*\.ts$|^src\/account\/|^src\/views\/account\/|^src\/manager\//, "Changes sign-in or access"],
  [/^vercel\.json$|^public\/theme\.js$/, "Changes the security headers or addresses"],
  [/^scripts\//, "Changes how the site is built"],
];

export const isProtected = (path: string): boolean => PROTECTED.some((rule) => rule.test(path));

export const careFor = (paths: string[]): string[] => [
  ...new Set(CARE.filter(([rule]) => paths.some((p) => rule.test(p))).map(([, why]) => why)),
];
