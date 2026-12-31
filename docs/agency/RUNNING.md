# Running Mission Control

Mission Control has two halves. The **runner** works on your PC and does the work. The **dashboard** at
`/manager` shows it and takes your answers. They meet only in a small database of their own. [PLAN.md](PLAN.md) explains
why.

## Set it up once

You need Docker Desktop, Node.js 22 and this repository on the PC.

1. **Protect `main`.** On GitHub, open Settings, Rules, New branch ruleset for `main`. Require a pull request, require the
   checks "Lint, types, unit tests, build", "Browser tests" and "Scan the code", and block force pushes and deletion.
2. **Make a second database.** In Neon, make a new, empty project next to Listzero's. Never use Listzero's own. Then, in
   the repository:

   ```
   npm ci
   npm ci --prefix agency
   npm run setup-db --prefix agency
   ```

   It asks for the new database's address, makes the tables and two users with few rights, saves the runner's address in
   `agency/.env`, and prints the dashboard's address for step 5. Running it again gives both users new passwords.
3. **Make an API key.** In the Claude Console, make a workspace for this alone. Set a monthly spend limit, turn automatic
   top-up off, make a key there, and add `ANTHROPIC_API_KEY=` and `TZ=` to `agency/.env`
   ([.env.example](../../agency/.env.example) shows both). The budget day starts at midnight in that time zone.
4. **Give your Listzero account a second factor**, a passkey or a code app, under Settings. The dashboard doesn't open
   without one.
5. **Turn on the dashboard.** In Vercel, for Production only, set `MANAGER_DATABASE_URL` to the address from step 2 and
   `MANAGER_OWNER_EMAIL` to your Listzero account's email. Deploy again. Until both are set, `/manager` is a plain 404.
6. **Start the runner**:

   ```
   cd agency
   docker compose up --build -d
   ```

   The first start takes some minutes: it downloads a browser and the packages.

## Every day

| You want to | Do this |
| --- | --- |
| See what happens | Open `/manager`. Sign in with your passkey, or with your password and a code. Google alone is not enough. |
| Take a break | **Pause**. Agents end within seconds, and **Resume** starts the interrupted steps again. |
| Turn it all off | **Stop**. The runner ends too, and only `docker compose up -d` on the PC brings it back. |
| Turn it off without the dashboard | `docker compose stop` in `agency/`. |
| Start it after the PC restarts | `docker compose up -d` in `agency/`. |
| See the runner's own messages | `docker compose logs -f` in `agency/`. |
| Update it | `git pull`, then `docker compose up --build -d`. Run `npm run setup-db --prefix agency` first if `agency/db/` changed, and put the new address in Vercel. |

A finished fix waits for your answer with its pictures, tests and review. In this milestone **Approve doesn't change
the site**: it records your yes, and you download the change and apply it with `git am <file>` on a branch. After five
waiting fixes the agents start nothing new.

## What it may spend

`agency/config/limits.ts` has the limits: $5 a day, $100 a month, $4 for a task, $1.50 for a run, two agents at once. When
one is reached the runner pauses and says so. These are the runner's own sums from list prices, so the limit in the Console
is the one that can't be passed. Change the file, commit it and rebuild.

The runner asks the database for your commands every two seconds, so the database stays awake while the runner is on. Neon's
free plan covers about 13 hours of that a day. **Stop** it when you don't need it: Pause keeps the database awake.

## What the agents can't do

| Rule | What holds it |
| --- | --- |
| Never touch `main` or push | No agent has a GitHub login, and `git push`, `commit`, `checkout` and the like are refused. The runner commits, on one branch per task. |
| Never read secrets | The keys belong to another Linux user. They are missing from the agents' commands, and `.env` files are refused. |
| Never reach the internet | Their commands run in a sandbox with no network. |
| Never write outside their own folder | The same sandbox, and a check before each action. |
| Never change their own rules | `.claude/`, `agency/`, `.github/` and `CLAUDE.md` are refused. |
| Never see people's data | They only have the in-memory database with made-up accounts. |
| Never approve their own work | The runner's database user can't add a command. Only the dashboard can. |

`agency/src/guard.test.ts` tries each forbidden action, and `agency/src/claude.test.ts` tries them through the real
Agent SDK and the real sandbox.

`compose.yaml` turns off Docker's own system call filter, because it keeps the agents' sandbox from starting. The
container has no ports and no folder of your PC. If the sandbox still doesn't start, set `AGENCY_SANDBOX=weaker` in
`agency/.env`: the walls stay, but commands can see the list of other processes. The runner never works without a sandbox by itself.

## Change it

| To change | Edit |
| --- | --- |
| Who an agent is and what it may use | `.claude/agents/<name>.md` |
| Which model it runs on | The `model` in that file. Names and prices are in `agency/config/models.ts`. |
| What it is told for each kind of work | `agency/src/prompts.ts`. The list of places it looks for problems is there too. |
| A skill of the agents | `agency/skills/<name>/SKILL.md`, and its name in the agent's file |
| What always needs a closer look from you | `agency/config/care.ts` |
| The tables | `agency/db/schema.ts`, then `npm run agency:db:generate`, then `setup-db` |

## When something is wrong

| You see | Do this |
| --- | --- |
| "The runner is off" | `docker compose ps` and `logs`. Is the PC asleep? Then `docker compose up -d`. |
| "Another runner is already on" | One is running elsewhere, or ended a moment ago. Wait half a minute. |
| Every run fails at once and the reason names the sandbox | See the end of "What the agents can't do". |
| A task came to you after three tries | Open it: the last reason is there. Close it, or fix it by hand. |
| `/manager` is a 404 | One of the two settings is missing in Vercel, or it wasn't deployed again. |
| `/manager` keeps asking you to sign in | Your sign-in had no second factor, or it is more than 12 hours old. |
| Start over with a clean workshop | `docker compose down -v`. The database, with its history, stays. |

## Work on it without AI

`npm run dev` and `npm run api` show the dashboard with made-up work: sign up as `owner@listzero.test`, add a passkey, and
open `/manager`. Tests: `npm test` and `npm run test:e2e` for everything but the Agent SDK and the sandbox, and `npx vitest run --config agency/vitest.config.ts` for those two (Linux, with
bubblewrap and socat, after `npm ci --prefix agency`).
