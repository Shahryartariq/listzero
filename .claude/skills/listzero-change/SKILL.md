---
name: listzero-change
description: How to change Listzero without breaking the parts that must move together. Use for any code change in this repository, such as a new page or route, a new task field, sync or shared lists, reminders, database schema, security headers, or flaky browser tests, even when the request only names a screen or a bug.
---

# Changing Listzero

`CLAUDE.md` has the rules and commands. This is what the code does not tell you until something breaks.

## Things that must change together

| You change | Also change | Why |
| --- | --- | --- |
| A route in `src/App.tsx` | `rewrites` in `vercel.json` | An address without a rewrite is a real 404 on the live site, though it works in `npm run dev`. |
| `public/theme.js` | The `sha256-…` in the Content-Security-Policy in `vercel.json` | The script is put in the page at build time and is only allowed by its hash. `src/site.test.ts` prints the new one. |
| Words on the front page or How it works | The page's date in `scripts/pages.mjs` | The sitemap tells search engines when a page last changed. |
| A field on a task | `readTask` in `src/lib/backup.ts`, and `FIELDS` in `src/shared/space.ts` | Every task from storage, a backup or the network goes through `readTask`, which drops what it does not know. `FIELDS` is what a shared list sends. |
| What the app can do | `public/llms.txt`, `CHANGELOG.md`, `README.md` | They describe the app to people and search tools. |

## Data: never lose a task

- Tasks live in the browser first. Signed out and offline must keep working.
- While a request is away, the person keeps typing. When the reply comes, compare it with the state **now**, not
  with the state when it was sent. Read it again with `store.read()` or `freshSpace()`: another tab may have
  written too.
- A reply that does not mention something new may simply be older than it. That is not a deletion.
- Limits (5,000 tasks, 100 lists) refuse and keep the typed text. They never drop what is there.

## Server

- Anything that checks and then writes (a limit, "is the owner") belongs in one transaction that locks the row it
  depends on. For people in shared lists that is `inTurn` in `server/shared.ts`.
- Shared lists are asked for every 10 seconds by every open app: `server/shared-cost.test.ts` counts the queries.
- Replies about accounts must not reveal whether an address has one. Tell the owner by email instead.
- Tests run the real API in-process with an in-memory database: start from `testApp()` in `server/testing.ts`, and
  begin the file with `// @vitest-environment node`.

## Interface

- Options of which one is chosen (`radiogroup`, `tablist`) use `onOptionKeys` and `tabStop` from
  `src/components/optionKeys.ts`.
- Styles for the collapsed sidebar start with `.side`: the Menu page uses the same items outside it.
- In-app text is short and plain.

## Browser tests

- They run against `dist`, so build first: `npm run build`, then `npm run test:e2e`.
- On Windows with Chrome installed, set `PW_CHROME=1`. Ports 4173 and 8787 must be free, or the tests use whatever
  is running there.
- A page is on screen before the app listens to it. Wait for what the test depends on (`settled`, `goWithKeys` and
  others in `tests/e2e/helpers.ts`), not for a number of seconds.
