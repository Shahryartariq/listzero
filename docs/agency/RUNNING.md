# Running Mission Control

Mission Control has two halves. The **runner** works on your PC and does the work. The **dashboard** at
`/manager` shows it and takes your answers. They meet only in a small database of their own. [PLAN.md](PLAN.md) explains
why.

## Set it up once

You need Docker Desktop, Node.js 22 and this repository on the PC.

1. **Protect `main`.** On GitHub, open Settings, Rules, New branch ruleset for `main`. Require a pull request, require the
   checks "Lint, types, unit tests, build", "Browser tests" and "Scan the code", and block force pushes and deletion.
   Don't require an approval there: yours is given on the dashboard.
2. **Run the setup.** In the repository:

   ```
   npm ci
   npm ci --prefix agency
   npm run setup --prefix agency
   ```

   It asks for three things, says where to get each, checks that they work, and saves them in `agency/.env`:

   - the address of a second, empty Neon project. Never use Listzero's own. It makes the tables and two users with few
     rights, and prints the dashboard's address for step 4.
   - an API key from a workspace of its own in the Claude Console, with a monthly limit and automatic top-up off.
   - a GitHub token for this repository only, which lets the runner merge what you approved. It lasts 90 days. Without it
     everything else works, and you apply an approved change yourself with `git am <file>`.

   Run it again at any time. What already works is kept.
3. **Give your Listzero account a passkey** (or a code app), under Account. The dashboard doesn't open without a second
   factor, and asks for it again when you put something live.
4. **Turn on the dashboard.** In Vercel, for Production only, set `MANAGER_DATABASE_URL` to the address from step 2 and
   `MANAGER_OWNER_EMAIL` to your Listzero account's email. Deploy again. Until both are set, `/manager` is a plain 404.
5. **Start the runner**, if the setup didn't already:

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

## How a fix moves

| Step | Who | Left out when |
| --- | --- | --- |
| Find a problem | Prover, in a real browser | |
| Define: is it worth it, and what does done mean | Head of Product | |
| Design: how it looks and reads | Head of Design | nothing on a screen is new |
| Plan: the smallest safe way | Chief Architect | the way is clear |
| Build: a test that fails first, then the fix | Builder | |
| Review | Code reviewer, who sees only the change | |
| Prove: try it in a browser | Prover | |
| Ship: what people notice, what could go wrong, how to undo it | Release Manager | |
| **Your answer** | You | never |
| Pull request, GitHub's checks, merge, a look at the live site | The runner, no agent | there is no GitHub token |
| Learn | Librarian | nothing went wrong on the way |

Work that fails three times goes to the lead of its department, then to the Coordinator, then to you. Each of them gets one look.

**Your answer** is on the Approvals page. *Put it live* is for one exact commit: if anything changes, you are asked again.
It wants your passkey if you last used it more than 15 minutes ago, and a change to the database, sign-in or the security headers
wants a tick for each. *Do it again* sends it back with your words as something to check. *No, drop it* closes the problem,
and the Librarian keeps your reason. After five waiting fixes the agents start nothing new.

If a check on GitHub fails or `main` has moved on, nothing is merged: the fix is done again and you are asked again. If the
site still runs the old version 15 minutes after a merge, or a page stops working, you are told and what to press in Vercel. The
runner never rolls back by itself. Once an hour it also looks at the site and at the checks on `main`.

## What it may spend

`agency/config/limits.ts` has the limits: $5 a day, $100 a month, $4 for a fix with everything around it,
$1.50 for a run, $3 a day for one agent, two agents at once. When
the day's or the month's is reached the runner pauses and says so. These are the runner's own sums from list prices, so the limit in the Console
is the one that can't be passed. Change the file, commit it and rebuild.

The runner asks the database for your commands every two seconds, so the database stays awake while the runner is on. Neon's
free plan covers about 13 hours of that a day. **Stop** it when you don't need it: Pause keeps the database awake.

## What the agents can't do

| Rule | What holds it |
| --- | --- |
| Never touch `main` or push | No agent has a GitHub login, and `git push`, `commit`, `checkout` and the like are refused. The runner commits, on one branch per task. Its GitHub token stays in its own process. |
| Never put anything live | Only the runner can merge, only after your yes, and only if GitHub holds exactly the files you approved. |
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
| The repository, the site and the checks a merge needs | `agency/config/site.ts` |
| The tables | `agency/db/schema.ts`, then `npm run agency:db:generate`, then `setup-db` |

## When something is wrong

| You see | Do this |
| --- | --- |
| "The runner is off" | `docker compose ps` and `logs`. Is the PC asleep? Then `docker compose up -d`. |
| "Another runner is already on" | One is running elsewhere, or ended a moment ago. Wait half a minute. |
| Every run fails at once and the reason names the sandbox | See the end of "What the agents can't do". |
| A task came to you after three tries | Open it: the last reason is there. Close it, or fix it by hand. |
| "Can't go live: GitHub answered 401" or 403 | The token ended or lacks a right. Run `npm run setup --prefix agency`, then `docker compose up -d`. |
| "The live site is still the old one" | Vercel skipped the deployment or couldn't build it. Open Deployments and deploy `main` again. The rest finishes by itself. |
| `/manager` is a 404 | One of the two settings is missing in Vercel, or it wasn't deployed again. |
| `/manager` keeps asking you to sign in | Your sign-in had no second factor, or it is more than 12 hours old. |
| Start over with a clean workshop | `docker compose down -v`. The database, with its history, stays. |

## Work on it without AI

`npm run dev` and `npm run api` show the dashboard with made-up work: sign up as `owner@listzero.test`, add a passkey, and
open `/manager`. Tests: `npm test` and `npm run test:e2e` for everything but the Agent SDK and the sandbox, and `npx vitest run --config agency/vitest.config.ts` for those two (Linux, with
bubblewrap and socat, after `npm ci --prefix agency`).
