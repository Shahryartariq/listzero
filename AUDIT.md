# Audit, 24 December 2026

A full pass over Listzero before calling it production-ready: every source file read, every screen opened on
desktop, tablet and phone (light and dark), the suspected bugs reproduced, then fixed. It starts from `main` at
`d02c542`, after the audits of 16 and 24 December (pull requests 66 to 78), and lists only what those missed or
left open.

Line numbers are those of `d02c542`. Status is one of **fixed**, **deferred** (with the reason) or **won't fix**.

## What the product is

A to-do list for people who get overwhelmed by to-do lists. A task is typed as a sentence ("Pay rent friday 9am p1
#home"), Today shows one number to bring to zero, and Focus shows one task. It works with no account and offline.
An account is optional and adds sync, reminders to a closed app, and shared lists.

Stack: React 19, TypeScript, Vite, a service worker (Workbox); one API function on Vercel, Better Auth, Drizzle,
PostgreSQL (Neon). How to run, build and test it is in [README.md](README.md).

### Flows walked

| Flow | State |
| --- | --- |
| Landing page, continue as a guest, example tasks | Finished |
| Quick add (day, time, priority, list, repeat, length; many lines at once; share target) | Finished; A-05 |
| Today, carried-over tasks, "too much today", Plan my day | Finished |
| Inbox, Upcoming, own lists, Board, table, calendar and card layouts, ordering by hand | Finished; A-16 |
| Task sheet: name, day, time, repeat, priority, length, list, steps, notes | Finished; A-06 |
| Focus and its timer, Done, Search, Undo | Finished |
| Settings, appearance, keyboard shortcuts, install, offline, backup and restore | Finished; A-10, A-12, A-13 |
| Sign up, confirm, sign in (password, username, Google, passkey), two-factor, reset, change email, delete | Finished; A-01 |
| Sync between devices, two accounts on one browser, offline edits | Finished |
| Shared lists: make, move an own list, invite, link, roles, hand on, leave, delete | Finished; A-02, A-03, A-04, A-08, A-09 |
| Reminders with the app open, and to a closed app | Finished; A-07, A-14 |
| Admin panel | Finished; A-18 |

There are no stubs: no TODO, mock data, empty handler, dead button or route without a page was found.

## Findings

| Id | Severity | Where | What is wrong | Fix | Status |
| --- | --- | --- | --- | --- | --- |
| A-01 | high | `server/auth.ts:65` | Signing up with an address that already has an account shows "Check your email", and no email ever comes. If someone else had signed up with that address and never confirmed it, its real owner could not use it: a password reset did not confirm the address either. | Email the owner a way in (the reply to the browser stays the same, so it gives nothing away). A reset by email confirms the address, since only its owner can open the link. | fixed |
| A-02 | high | `src/shared/ShareOwnList.tsx:26` | Data loss. While a list is being moved to Shared, a task added to it or changed in it is deleted when the reply comes. The list's other tasks were also off the screen until the next sync answered, and stayed away with no connection. | Compare with the list as it is when the reply arrives; what is new, changed or deleted goes to the shared list. | fixed |
| A-03 | high | `src/shared/space.ts:247` | Data loss. A sync that was already on its way when a list was made or joined answers without it, and the app then dropped the list and its unsent tasks. | Keep a list that this device learned about after the request left. | fixed |
| A-04 | high | `server/shared.ts:310`, `:322` | A list could end up with no owner (nobody can manage or delete it) when it is handed to someone at the moment they leave, or with two. | Changes to who is in a list take turns, and check again once it is their turn. | fixed |
| A-05 | medium | `src/lib/parse.ts:264` | "every weekday 9am" typed on a Friday after 9 or at the weekend starts on a Saturday or Sunday. "every monday 9am" typed on Monday after 9 is late the moment it is added. | Move the first day on to one the repeat allows. | fixed |
| A-06 | medium | `src/components/TaskSheet.tsx:284` | Renaming a step and pressing Escape loses the new name; Enter does nothing. A name or step changed on another device does not show in an open sheet, and could be written over. | Steps are saved as they are typed, like the task's name. The sheet shows the latest name unless it is being edited. | fixed |
| A-07 | high | `server/push.ts:174`, `:209` | With two devices set to different "minutes before" (or in different time zones), only the first is ever reminded. A reminder that fails to send is never tried again. Reminders are sent one after another, so a slow push service can use up the function's time. | One record per device; a failed one is tried again the next minute; sent in small groups at once. | fixed |
| A-08 | medium | `server/shared.ts:245` | The limit of 10 people could be passed by adding people at the same moment. In a full list, the role of someone still waiting could not be changed. | Count and add under the list's lock; only a new person counts against the limit. | fixed |
| A-09 | medium | `server/shared.ts:150` | Invites ignored the limit of 50 shared lists for the person invited. | The invite waits until they have room. | fixed |
| A-10 | medium | `src/lib/backup.ts:43` | A time far outside what a date can hold (from a damaged or hand-edited backup, or another member of a shared list) was accepted and shows as "NaN" days. | Only times a date can hold are read. | fixed |
| A-11 | medium | `server/shared.ts:475`, `:487` | Performance. Every member's app asks every 10 seconds; each time the server opened a locking transaction for every list, changed or not, and wrote changed tasks one query at a time. | Lists with nothing new cost nothing, reading takes no lock, and changes are written together. | fixed |
| A-12 | medium | Appearance, Settings, Display, list colours, board tabs | Accessibility. These are announced as radio buttons and tabs, but arrow keys do nothing and every option is its own Tab stop (17 in Settings). | Arrow keys, Home and End move between the options; each group is one Tab stop. | fixed |
| A-13 | medium | `src/components/TaskRow.tsx:189` | Ctrl+X or Cmd+X on a task finishes it. | Only a plain X does. | fixed |
| A-14 | low | `public/sw-push.js:35` | Clicking a reminder while Listzero is open in a tab this service worker does not control does nothing: the browser refuses to move that tab. | Open the task in a new window then. | fixed |
| A-15 | medium | `server/auth.ts` | Names had no limit on the server, and go into invite emails and to everyone in a shared list. | One line, 80 characters at most (what the app already allows). | fixed |
| A-16 | low | `src/components/layouts/CalendarLayout.tsx:63` | At the limit of 5,000 tasks, a task typed in the calendar is refused and its text is lost. | Keep the text, as quick add does. | fixed |
| A-17 | low | `src/lib/store.ts:108` | A task that repeats on the 31st forgets that when it is "moved" to the day it already has. | Keep it unless the day changes. | fixed |
| A-18 | low | `src/views/account/Admin.tsx:154` | A slow answer to an earlier search could replace the newer one. | Use only the latest. | fixed |
| A-19 | low | `src/views/account/Account.tsx:753` | The Account page is blank while a slow connection checks who is signed in. | Say it is loading. | fixed |
| A-20 | low | `vercel.json:67` | Every page logs a browser warning: the header names a feature browsers have dropped (`browsing-topics`). | Remove it. | fixed |
| A-21 | low | `src/styles/app.css:668` | With the sidebar collapsed (always so on a tablet), the Menu page's "Lists" heading is centred. | Limit the rule to the sidebar. | fixed |
| A-22 | low | `src/shared/space.ts:261` | Taking in a large reply looks through every task for each change (slow on a phone with thousands of tasks). | Look tasks up by id. | fixed |
| A-23 | low | `src/shared/SharedNav.tsx:39` | "Shared with 1 people" on a list nobody else is in. | Count the others. | fixed |
| A-24 | medium | `tests/e2e` | The browser tests fail now and then on a busy computer: 10 of 400 in the baseline, none of them on a second run with fewer workers. | Find the cause of each, not a longer wait. | fixed |
| A-25 | low | `package-lock.json` | Six advisories in build and test tools (none in what is deployed). | Update those with a fix. | fixed for minimatch and terser. Deferred for esbuild inside drizzle-kit (4 advisories, one cause): no fix without a breaking downgrade, and it runs only on a developer's computer |
| A-27 | low | `src/lib/parse.ts:217` | "29 feb" was not understood unless this year or the next is a leap year. | Look for the next leap year. | fixed |
| A-28 | low | `src/components/Shell.tsx:251` | On a busy page the second key of a shortcut ("G then T") could be ignored: the time between the keys was counted from when the page got round to them. | Count from when they were pressed. | fixed |
| A-29 | low | `public/llms.txt` | Said reminders only work while Listzero is open. | Say what an account adds. | fixed |
| A-26 | low | `server/schema.ts` | Deleted tasks keep an empty row for ever, so other devices learn they are gone. | See the proposals. | deferred: it changes how sync works; proposal below |

### Measured before and after

| What | Before | After |
| --- | --- | --- |
| Database queries for one sync of 20 shared lists when nothing changed (every open app asks every 10 seconds) | 44, with a lock on every list | 4, no lock |
| Database queries to save 1,000 tasks in a shared list | 1,009 | 11 |
| Taking in a reply with 2,000 changes to a list of 5,000 tasks | 811 ms | 34 ms |
| Main script | 389.6 kB (124 kB compressed) | 390.8 kB |

The main script is nearly all React and the router; the app's screens already load when opened. The times come from
a busy computer, so read them as a ratio. Page speed (Lighthouse, phone) was not the target of any change.

### Checked and fine

- Every page (22 addresses, including unknown ones) on desktop, tablet and phone, light and dark: no console
  errors other than A-20, no failed requests, nothing wider than the screen.
- Sign-in rules, admin rights, isolation between accounts, rate limits, request sizes, and the security headers.
  Google sign-in cannot take over an unconfirmed account.
- Own-task sync, two tabs, offline use, backups, and what happens when the browser has no room.
- Database indexes match the queries that run often. No secrets in the tracked files.
- SEO: titles, descriptions, canonical addresses, sitemap, robots, structured data and social images. Lighthouse
  gives 100 for SEO, accessibility and best practices.
- Images are WebP at the right sizes, and screens load when opened.

## Missing features

### Necessary

None. Every core flow can be completed. (Being able to use your own address after someone else signed up with it was
the one gap; it is A-01.)

### Recommended

| Feature | Why | Effort | Decision |
| --- | --- | --- | --- |
| Accept or decline a shared list | Today, being added puts the list in your sidebar at once. | 1 to 2 days | Built after this audit, on 25 December. |
| Clear out old deleted rows | Keeps the database small over the years (A-26). | 1 day | Proposal below. |
| Reminders for shared tasks | Only your own tasks remind you. | 2 days | Proposal below. |

Tags, nested lists, comments and attachments are left out of the product on purpose.

## Proposals

**Accepting an invite (1 to 2 days). Built since.** An invited person sees "Sam invited you to Office" with Join and Decline, and
the list joins their sidebar only after Join. Everyone would then go through the waiting-invite path that already
exists for people without an account. Recommended: yes, since today anyone who knows your address can put a list in
your sidebar.

**Clearing out old deleted rows (1 day).** Once a day, delete rows that were deleted more than 90 days ago and
remember the highest number removed for each account and list. A device that was away longer than that has an older
number, and is sent everything again; that reply already exists (`reset`). It needs one new column, and tests for a
device that comes back late with unsent changes. Nothing is wrong today: the rows are small and hold no task text.

**Reminders for shared tasks (2 days).** Remind whoever is on the task ("I'm on it"), or everyone when nobody is.
Which of the two is a product choice.
