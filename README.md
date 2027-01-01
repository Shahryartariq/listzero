# Listzero

A free to-do list for busy minds. Type tasks the way you think, see one day at a time, and get today to zero.

**Live: [listzero.vercel.app](https://listzero.vercel.app)**. No sign-up needed: your tasks stay in your browser.
Sign in, if you want to, to keep them the same on every device.

![Today view with a task being typed: "Call the dentist tomorrow 5pm #health p1 15m" is read into chips](docs/today-light.png)

## Why

Most to-do apps assume the hard part is organising. For a lot of people, and especially for people with ADHD, the
hard parts are getting the thought out of their head before it is gone, not drowning in a long list, and starting.
Listzero is built around those three moments.

| The moment | What Listzero does |
| --- | --- |
| "I need to write this down now" | One input on every view. It reads the day, time, list, priority and length out of the sentence. Paste a list and each line becomes a task. |
| "This list is too long to look at" | Today shows one number: how many tasks are between you and zero. Past a full day's worth, it offers to move the rest to tomorrow. |
| "I missed it yesterday" | Late tasks are "carried over", never red. One button moves them all, or drops their dates. |
| "I can't start" | Break a task into steps and the row shows only the next one. Focus puts a single task on the screen with a "just 2 minutes" timer. The board's Doing column keeps what is in progress small and visible. |
| "I got nothing done" | Done keeps what you finished, counted by day. |

![Plan my day: one leftover task at a time, with Today, Tomorrow and Next week buttons and their dates](docs/plan-day.png)

![The day menu on a task: Today, Tomorrow, Next week, No day and Pick a date, each with its date](docs/day-menu.png)

![Three tasks selected, with a bar to give them a day or a list, finish them or delete them](docs/select.png)

![The board: To do, Doing and Done today](docs/board-light.png)

![The Display sheet: five layouts, sort order and filters](docs/display-light.png)

<p>
  <img src="docs/calendar-light.png" width="49%" alt="Calendar layout: a month with tasks on their days" />
  <img src="docs/table-dark.png" width="49%" alt="Table layout in the Sky palette, dark mode: sortable columns" />
</p>

![Sharing a list: who has joined, who is still invited, their roles, and who else can join](docs/share-dialog.png)

![The six colour palettes: Chalk, Sage, Sky, Sand, Lilac and Rose, in light and dark](docs/palettes.png)

<p>
  <img src="docs/phone-swipe.png" width="270" alt="Phone, Sand palette: a task swiped right to finish it" />
  <img src="docs/phone-dark.png" width="270" alt="Phone, Lilac palette in dark mode: Today with the tab bar" />
</p>

![Focus view in the Sky palette, dark mode: one task, its next step, and a short timer](docs/focus-dark.png)

![The task sheet in the Sage palette: steps, day, time, priority, length, list and notes](docs/task-light.png)

## Features

- **Quick add that understands a sentence.** What it understood is shown as chips before you save. Close a chip and
  the words stay in the task name.

  | You type | It reads |
  | --- | --- |
  | `today` `tomorrow` `friday` `next week` `in 3 days` `12 dec` | the day |
  | `9am` `5:30pm` `17:00` `noon` | the time |
  | `every day` `every weekday` `every monday` `monthly` | a repeat |
  | `#work` | the list (a new name creates it) |
  | `p1` `p2` `p3` | the priority |
  | `15m` `1h` `1h 30m` | how long it takes |

- **Views:** Inbox (what is not planned yet: no day, no list), Today, Upcoming (grouped by day, with the planned
  time per day), Board, your own lists, Done, Search.
- **Plan my day:** one task at a time through what is left from earlier days and the Inbox: today, tomorrow, next
  week, done, delete or not now. It ends with what Today holds and how long it should take.
- **One day menu everywhere:** Today, Tomorrow, This weekend, Next week, No day or a date, each with its date shown.
  On a row: the calendar button, `W`, or a right-click.
- **Phone gestures:** swipe a task right to finish it, left to choose its day; a long press starts selecting.
- **Select several tasks** (Ctrl- or Shift-click, or a long press) and give them a day or a list, finish or delete
  them together, with one Undo.
- **Reminders** at a task's time or a little before: inside the app while it is open. For signed-in accounts they
  can also reach a closed app as notifications (Web Push), once the [server is set up for it](#reminders-when-the-app-is-closed-optional).
  They stop on a device as soon as it is signed out, from anywhere.
- **Add from anywhere:** the installed app's icon has "Add a task", and other apps can Share to Listzero.
- **Board:** a Kanban view with To do, Doing and Done today. Move cards with the buttons on each card or by
  dragging; show today's tasks, the Inbox, one list or everything. More than three in Doing gets a gentle note,
  never a block. On a phone it shows one column at a time.
- **Display:** a button on Inbox, Today, Upcoming and every list. It changes the layout (List, Cards, Board,
  Calendar or Table), the sort order (suggested, priority, day, name, newest, shortest) and which tasks show
  (by priority, list, in progress, or 15 minutes or less). Each view remembers its own choice. A note says
  how many tasks a filter hides, and Reset puts the view back. In the calendar, drag a task to another day; in the
  table, click a heading to sort.
- **Tasks:** steps, notes, day and time, repeats, priority, length and list. Changes save as you type. A task
  added to another page says where it went, with a Show button.
- **Focus:** one task at a time, "Not now" to skip without losing it, a 2-minute start timer.
- **Undo** on finish, delete and every bulk move. Undo is withdrawn the moment anything else changes, so it can
  never roll back later work.
- **Six calm colour palettes** (Chalk, Sage, Sky, Sand, Lilac, Rose), each with a light and a dark side. They are
  muted on purpose: no pure white, no pure black, one soft accent each. Switching cross-fades the whole page, and
  the saved look is applied before first paint. A unit test checks every palette for text contrast (AA or better).
- **Soft glass surfaces:** rounded tiles that let a little of the page show through, a floating sidebar, and
  sheets that blur what is behind them. The effect is kept weak so text contrast holds (unit-tested at the
  strongest point), and it turns solid for people who ask their system for more contrast or less transparency.
  On wide screens the content sits in the middle; cards, board, calendar and table use the full width.
- **Less to look at when you want it:** a larger text size, rows that show only the task name, and an option to
  turn the small animations off.
- **Today's progress** as a bar that fills as you finish things.
- **Phone layout** with a bottom tab bar; installable; works offline.
- **Keyboard:** `Q` add, `/` search, `J` `K` move, `X` finish, `W` choose a day, Ctrl/Shift-click to select,
  `G` then `I` `T` `U` `B` `D` `F` `P` `S` to jump.
- **Backups:** save everything to a JSON file and load it in another browser.
- **Honest about storage:** a warning when the browser will not keep data, a different one when it has run out
  of room, and if saved data ever cannot be read, a copy is kept and offered as a download instead of being lost.
- **Accessible:** real buttons and dialogs, visible focus, WCAG AA contrast in every palette, reduced-motion support.
  Text is set in Atkinson Hyperlegible Next, a typeface designed to keep similar letters apart.

### What it does not do

No team spaces, comments or chat (shared lists are for a few people). No streaks or points.

## Accounts and sync (optional)

Everything above works without an account. An account adds two things: your tasks and lists are the same on every
device you sign in on, and you can share lists with other people.

- **Ways in:** email and password, username and password, Google, or a passkey (fingerprint, face or device PIN).
- **Email confirmation** before the first sign-in, **password reset** by email, and a check that refuses passwords
  known from data leaks.
- **Two-factor codes** from an authenticator app, with ten one-time backup codes.
- **An Account page:** sync status, profile, password, two-factor, passkeys, Google, every device you are signed in
  on (sign any of them out), sign out, and delete the account (confirmed by email).
- **Guests and accounts are kept apart.** A guest's tasks live in the browser. Each account's tasks have their own
  place too, so people who share a browser never see each other's. Signing in with guest tasks asks once whether to
  add them to the account; signing out takes the account's tasks off the browser and shows the guest tasks again.
  Changes made offline are sent later. Appearance and other settings stay per device.
- **Shared lists.** Share a list with a few people, for example the day's work with a friend at the office:
  - **New shared list** in the sidebar, or **Share** on one of your own lists to move it there with its tasks.
  - The Share dialog works like Google Drive's: invite people by email, or turn on **Anyone with the link**. Each
    person can edit or only view; the owner can change roles, remove people, hand the list on, or delete it for
    everyone. Opening a link asks you to sign in, then adds you to the list, so the owner always sees who is in.
  - Someone invited sees the invite under **Shared** and chooses **Join list** or **Decline**. Until they
    join, they see the list's name but none of its tasks.
  - **Start** means "I'm on it": the others see "Abdullah is on it", and anyone who can edit can still tick it off.
    Finished tasks show who finished them, and stay under **Show finished** in the list, where anyone who can edit
    can bring them back or clear them. Someone else's task can be taken over, after a question.
  - People who can only view get the list as text, with nothing to press.
  - Shared tasks stay in their list: never in your Today, Upcoming, Board, Focus queue or backups. Search finds them,
    and Focus works on one at a time.
  - Changes show for the others within about ten seconds while the list is open (no websockets: the app asks while
    the list is on screen and when you come back to it). Edits made offline wait and go out later, and the list says so; when two people
    change the same task, each field keeps its latest change.
  - Up to 10 people per list and 50 shared lists per person. Deleting your account deletes the shared lists you
    own, and says which before it does.
- **An admin panel** for the people listed in `ADMIN_EMAILS`, signed into at its own address (`/admin/login`):
  - `ADMIN_EMAILS` is the only way to be an admin. A listed address (confirmed, or from Google) is an admin; every
    other account is a user. Roles are checked against the list each time someone signs in and each time the server
    starts, and nobody can make someone an admin from the app.
  - With Google sign-in on, the admin signs in with Google only, and the admin tools open only in a session started
    with Google. A Listzero password, guessed or leaked, never opens them; Google's own sign-in (and its two-step
    verification) guards the admin account.
  - The numbers at a glance (accounts, online now, active today, new this week, suspended), **who is online now**
    (a device of theirs synced in the last 3 minutes), and everyone, searchable by name, email or username.
  - One person's details: how they sign in (password, Google, passkeys), two-factor, their signed-in devices and when
    each was last here, and how many tasks, lists and shared lists they have. Counts only: admins never see anyone's
    tasks, and cannot sign in as someone else.
  - Suspend or lift a suspension, sign someone out everywhere, delete an account.
  - Hidden from everyone else: nothing links to it, to anyone who isn't an admin `/admin` is the ordinary "page not
    found" and its API answers 404, search engines are told not to index it (`X-Robots-Tag` and a robots meta
    tag), it is left out of `robots.txt` and the sitemap so they don't name it, and visit counting skips it.

## How it is built

- **React 19 + TypeScript (strict) + Vite 8**, React Router for views. No UI library, no CSS framework:
  hand-written CSS and a small set of inline SVG icons.
- **Themes are five colours each.** A palette names its paper, surface, ink, accent and accent text
  (`src/styles/themes.css`); muted text and outlines are mixed from ink and paper with `color-mix()`, so every
  palette gets the same contrast steps. Theme changes use the View Transitions API.
- **Local-first.** State is a single reducer (`src/lib/store.ts`); every change is written to `localStorage` and
  mirrored to other open tabs. The app never waits for a server: without an account there is none involved.
- **Accounts are a small API beside the site** (`server/`), one Vercel Function at `/api`:
  [Better Auth](https://better-auth.com) for sign-in, Drizzle ORM on Postgres (Neon) for storage, nodemailer for
  email. The whole API is one function from `Request` to `Response` (`server/app.ts`), so tests drive it directly
  against an in-memory Postgres (PGlite). When the database, secret or address is missing, `/api/config` says so
  and the app shows no sign-in at all.
- **Sync merges tasks field by field.** Every saved task or list gets a number from a per-account counter; a
  device sends what changed since it last synced and receives everything numbered after its cursor
  (`server/sync.ts`, `src/sync/`). For a task it names the fields it changed (it keeps one short fingerprint per
  field), and only those are written, so a title edited offline doesn't undo a tick made on another device. A
  task deleted elsewhere stays deleted; a list is one piece, last change wins. The server checks each item with
  the same validator as backup files and caps the size of an account.
- **Shared lists are their own space.** Each shared list has its own counter, members with roles, invites waiting for
  a yes, and a link token (128 random bits; New link replaces it). The server checks membership and role on every read and
  write, merges changes field by field, and works out who started or finished a task itself, so a device can't say
  someone else did (`server/shared.ts`). On the device they live in a separate store (`src/shared/`); a shared
  list's page swaps in a store for that list, so the same rows, board, calendar, table and task sheet work on it.
- **Nothing from outside is trusted.** Saved and imported data goes through one validator
  (`src/lib/backup.ts`) that checks and clamps every field. Unreadable saved data is set aside, not overwritten,
  and the app says so.
- **The parser is plain functions** (`src/lib/parse.ts`), with `now` passed in, so every rule is unit-tested
  against a fixed date.
- **Dates are local calendar days** (`YYYY-MM-DD` strings), never UTC instants, so a task due "today" does not
  move when the clock crosses midnight UTC.
- **Offline** through a service worker generated by `vite-plugin-pwa`.
- **Fast first load.** The script that sets the saved look runs inline before the first paint, the service
  worker registers after load, and screens most visits never open (Settings, Board, Focus, the calendar and table)
  are separate downloads fetched in idle time. Lighthouse on a phone profile: 95 to 99 performance, 100 accessibility,
  100 best practices, 100 SEO.
- **Strict Content-Security-Policy** and other security headers in `vercel.json`: scripts and styles only from the
  site itself, the one inline script allowed by its hash, and the analytics hosts by name. The preview server sends
  the same headers, so the browser tests run under the real policy. A unit test fails if the script and its hash,
  or the app's routes and the host's rewrites, drift apart. See [SECURITY.md](SECURITY.md).
- **A single-page app that still behaves like a site.** A build step (`scripts/pages.mjs`) writes the text of the
  front page and "How it works" into their HTML, so they can be read before (or without) any script, a real page head
  for `/about`, a `404.html` so unknown addresses answer 404 instead of 200, and a sitemap with the
  date each page last changed (kept by hand in the script). `version.json` says which commit the site was
  built from, so a deployment that didn't happen can be noticed. The app's own
  screens (Inbox, Settings and the rest) are served from `app.html`, which is marked `noindex`; only the home page
  and "How it works" ask to be indexed. The preview server follows the same rewrites as the host.

- **Mission Control** (optional, for the owner): a few Claude agents that look for problems in Listzero, fix them on a
  branch and prove the fix, run by a small program on the owner's own machine. `/manager` is a private page that shows
  the work and takes the owner's yes or no. Nothing reaches the site without it.
  [How it works](docs/agency/PLAN.md) and [how to run it](docs/agency/RUNNING.md).

```
src/
  lib/         parser, dates, reducer and views, backup validation (all pure, all unit-tested)
  state/       the store provider, whose tasks are on screen (guest or account), theme and URL helpers
  components/  quick add, task row, task sheet, dialogs, shell
  views/       Today, Inbox, Upcoming, lists, Done, Focus, Search, Settings, About
  styles/      themes.css (palettes), app.css (layout and components)
  account/     the auth client, sign-in form parts, the sync runner, the guest-task offer and sign-out
  sync/        working out what changed, applying the account's changes, the sync loop
  shared/      shared lists: their store, sync loop, Share dialog and sidebar section
server/        the API: auth, sync, shared lists, email, database schema (all tested in-process)
api/           the Vercel Function entry; the bundled server is built into it
drizzle/       database migrations
agency/        Mission Control's runner: agents that work on Listzero (docs/agency/)
src/manager/   Mission Control's private page, a separate bundle that visitors never download
tests/e2e/     Playwright tests
scripts/       pages.mjs: the extra HTML files written after the build; build-api.mjs, migrate.mjs
```

## Privacy

Without an account, your tasks never leave your browser.

With an account, the server stores your email, name, username, a hash of your password (never the password), your
two-factor secret and passkeys, and your tasks and lists. They are used to sign you in and to sync, nothing else.
Deleting the account deletes all of it.

The public site at listzero.vercel.app counts visits with Google Analytics so I can see whether anyone uses it.
It records which kind of screen was opened ("Today", "a list") and the usual browser details Google collects. Task
names, notes, list names, ids and search words are never sent: addresses and page titles are replaced with fixed
ones first (`src/lib/analytics.ts`, covered by unit and browser tests). Advertising features are off. It can be
turned off in Settings, it is off when the browser sends Do Not Track or Global Privacy Control, and it never runs
on a local copy, a preview, or a copy you host yourself.

## Run it

Needs Node 22 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
npm run api        # optional: accounts and sync on http://localhost:8787, in-memory database
```

`npm run api` prints the emails it would send (confirmation links and so on) instead of sending them. Sign up with
`admin@listzero.test` to try the admin page.

### Turning accounts on for a deployment

1. Connect a Neon Postgres database to the Vercel project (this sets `DATABASE_URL`).
2. Add the variables in [.env.example](.env.example) under Project → Settings → Environment Variables.
3. Redeploy. The build applies database migrations on production deploys.

Emails go out through Gmail unless told otherwise. To send them from your own domain, verify the domain with an email
service (for example [Resend](https://resend.com)) and set `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` and `EMAIL_FROM`.
Set `SUPPORT_EMAIL` to show a contact address on the site and receive the replies to those emails.

### Reminders when the app is closed (optional)

Reminders always work while Listzero is open. For signed-in accounts the server can also send them to a closed app.
Vercel's free plan can't run a job every minute, so a free outside clock calls the server instead.

1. Make a key pair once: `npx web-push generate-vapid-keys`. Add `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`.
2. Make a secret for the clock (`openssl rand -hex 32`) and add it as `CRON_SECRET`. Redeploy.
3. At [cron-job.org](https://cron-job.org), add a job: `POST https://<your site>/api/reminders/run`, every minute,
   with the header `Authorization: Bearer <CRON_SECRET>`. Each call answers `{"sent":…,"gone":…,"failed":…}`.

```bash
npm run lint
npm run typecheck
npm test           # unit tests (Vitest)
npm run build      # type-checks, builds index.html and app.html, then writes the page text, about/index.html, 404.html and sitemap.xml
npm run test:e2e   # browser tests (Playwright); run `npx playwright install chromium` once first
```

## Tests

- **API (Vitest, in-process with PGlite):** sign-up, email confirmation, sign-in by email and username, password
  reset, rate limits, admin rights (and that impersonation is refused), sync between two devices, offline batches,
  quotas, isolation between accounts, and account deletion. Shared lists: who can see and change what,
  accepting and declining invites, links and new links, roles and ownership, the people limit, field-by-field
  merging, who started and finished a task, what deleting an account takes with it, changes made at the same moment,
  and how many database queries a sync takes. Reminders: one for each device, and trying again.
- **Unit (Vitest):** the sync engine, the parser, date maths (month ends, leap days, repeats), the reducer and views, backup
  validation, display filters and sorting, the contrast of every palette in both modes, what analytics may send,
  and the site files (security policy, rewrites, page head, sitemap).
- **Mission Control (Vitest and Playwright):** who may open `/manager`, the runner's rounds, budgets and pauses, each action
  an agent must be refused, and the real Agent SDK and sandbox against a stand-in for Claude.
- **Browser (Playwright), on a desktop and a phone profile:** every flow above, plus axe accessibility checks on
  every view, layout and palette, a no-sideways-scroll check at 360px, the Content-Security-Policy, the offline path,
  two-tab sync, which screens ask to be indexed, and that visit counting sends nothing a visitor typed. Accounts are
  tested end to end against the real API: sign-up with the emailed link, username sign-in, password reset,
  two-factor with a computed code and a backup code, a passkey through a virtual authenticator, sync between two
  browsers, offline catch-up, both ways of signing out, a shared browser, signing other devices out, deleting the
  account, the admin page, and a copy with accounts turned off. Shared lists run with two and three people on their
  own devices: sharing, inviting, accepting and declining, joining by link, roles, leaving, deleting, "on it",
  taking over, a viewer's view, search and focus, with accessibility checks on the list and the Share dialog.

CI runs all of it on every pull request, with CodeQL scanning the code. Releases are made by the `Release`
workflow from the version in `package.json` and its section of [CHANGELOG.md](CHANGELOG.md).

## Where it came from

Listzero replaces five earlier to-do experiments of mine: three 2021 React tutorials (Create React App, Material UI,
Redux), and ZapList (2025), a React + Vite front end with an Express + PostgreSQL API. ZapList's history is the
history of this repository. The other four are kept, with their commits, on the
[`legacy`](https://github.com/Shahryartariq/listzero/tree/legacy) branch.

## License

[MIT](LICENSE). Fonts are under the SIL Open Font License; see [`src/assets/fonts`](src/assets/fonts/README.md).
