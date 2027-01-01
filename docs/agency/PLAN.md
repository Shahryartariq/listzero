# Mission Control: the plan

Status: **milestones 1 and 2 are built** and wait for the owner. Approved on 31 December 2026 with every recommended
answer in section 17. [RUNNING.md](RUNNING.md) says how to set it up and use it. Milestones 3 and 4 are still a plan.

What turned out different:

| Planned | Built | Why |
| --- | --- | --- |
| Agents hand things in through typed tools | Each run ends in one answer with a fixed shape, checked by the runner | Fewer turns, so fewer tokens |
| Skills from other repositories | Only this project's own skills. The others come with the agents that need them, in milestone 3 | Every skill is read, and paid for, on every run |
| Type and lint checks by the Prover | The runner does them itself, before the reviewer reads anything | Free, and a broken change never costs a review |
| The Coordinator decides about every problem | The Head of Product does. The Coordinator steps in only when a department's lead couldn't help | One agent on Opus for each decision, not two |
| Every department looks at every fix | Design and Plan only when the Head of Product asks for them. The dashboard shows "Not needed for this fix" | An ordinary fix needs neither |
| A pull request before the approval | After it, for every fix | Nothing is public before the owner's yes, and there is one way to release instead of two |
| `git push` by the runner | The change is sent through GitHub's API and compared with the approved commit there | The token never leaves the runner's own process |
| Improve reads GitHub issues, Dependabot and npm advisories | It looks at the live site, the version it runs and the checks on `main` | Text from strangers waits for the agents that are built to read it, in milestone 3 |
| A `budgets` table | The limits are in a file, and what was used is added up from the runs | One number less that can be wrong |
| Recordings of the browser | Pictures | A recording is many times larger, and the free database is small |

Mission Control is a small software house made of AI agents that works on Listzero by itself, and a private page at
`/manager` where the owner watches it and talks to one Coordinator. It finds a problem, fixes it on a branch, proves
the fix, and stops at an approval. Nothing reaches the live site without the owner.

## 1. The short version

| Question | Answer |
| --- | --- |
| What runs the agents? | A Node process (the **runner**) on a machine the owner controls, in a Linux container, built on the Claude Agent SDK for TypeScript. |
| Where is the truth kept? | In a **separate** Postgres database, never the one with people's tasks in it. |
| Where is the dashboard? | `https://listzero.vercel.app/manager`, inside this app, served and checked by the existing API function. |
| How do they talk? | The runner only calls out. It writes events to the database and reads commands from it. The web app cannot reach the runner. |
| What stops an agent doing harm? | It never holds a GitHub, database or Vercel secret. The runner pushes and merges, and only merges a commit the owner approved. |
| What does it cost? | About $3 to $4 for each small finished fix (an estimate, section 9). Hard daily and monthly caps. |

## 2. What is here today

| Area | What the repo has | What it means for this |
| --- | --- | --- |
| App | React 19, Vite 8, TypeScript, hand-written CSS, a service worker | `/manager` is a separate bundle, so visitors download none of it. The service worker must leave `/manager` alone. |
| API | One Vercel Function (`server/app.ts`), 30 seconds at most, Frankfurt | `/manager` pages and data go through it. The runner cannot live there. |
| Sign-in | Better Auth: password, Google, passkeys, TOTP, sessions checked in the database, rate limits kept in the database | Most of it is reused. One gap, in section 6. |
| Admin panel | `/admin`, Google only, `ADMIN_EMAILS`, plain 404 for everyone else | Same checks as a starting point. `/manager` is stricter: one owner, second factor. |
| Database | Drizzle and Neon Postgres, production only. Migrations run in the production build. | **There is no staging database.** Agents use the in-memory one that the tests use (`npm run api`), with made-up accounts. |
| Tests | Vitest, Playwright on desktop and phone sizes, axe | A good base for proof. Browser tests use fixed ports and reuse a running server, so two at once could test the wrong build. One browser job at a time. |
| Delivery | GitHub Actions, CodeQL, Dependabot. Vercel deploys `main`. | **Merging is deploying**, and it runs migrations. So the merge is what needs approval. `main` needs protecting before the first agent runs. |
| Monitoring | None beyond analytics, CI and an hour of Vercel logs | The Improve department has little to watch at first. M2 adds a live check after each deploy. |

## 3. What the current docs say, and what I chose

Read on 31 December 2026 from <https://code.claude.com/docs>. Agent SDK 0.3.358.

| Topic | What the docs say | Choice |
| --- | --- | --- |
| Agents inside agents | [Subagents can start subagents](https://code.claude.com/docs/en/sub-agents.md), three layers deep by default | Possible, but not used for the hierarchy (see below) |
| Agent teams | [Experimental, and they don't start in SDK sessions](https://code.claude.com/docs/en/agent-teams.md) | Not used |
| Permissions | [Hooks run first, then deny rules](https://code.claude.com/docs/en/agent-sdk/permissions.md). `dontAsk` refuses whatever is not allowed. | `dontAsk`, a short allow list, deny rules and a hook that blocks if it fails. Never bypass mode. |
| Reading secrets | [Read rules cover the file tools and common commands, not every script](https://code.claude.com/docs/en/permissions.md) | Rules alone are not enough. Secrets are kept out of the agents' container account altogether. |
| Sandbox | [Not on native Windows](https://code.claude.com/docs/en/sandbox-environments.md). For unattended work the docs advise a container or VM. | A Linux container (Docker on WSL2, or a server), with the Bash sandbox inside it |
| Budgets | [`maxBudgetUsd` per run; the cost is an estimate and can overshoot](https://code.claude.com/docs/en/agent-sdk/cost-tracking.md) | Used per run, plus our own daily total, plus a spend limit at Anthropic as the real stop |
| Size of machine | [About 1 GB of memory, 5 GB of disk and 1 CPU for each agent](https://code.claude.com/docs/en/agent-sdk/hosting.md) as a start | 2 agents at once need about 6 GB free with a browser and builds |

**One change from the brief.** The brief has leads run their specialists as subagents. I recommend that a lead hands
out *tasks*, and the runner starts each specialist as its own session. A subagent's cost is folded into its parent's
total, it shares the parent's budget, and it can't be paused alone. As separate sessions, each agent has its own cost,
budget, folder, permissions and stop button, and a reviewer really does start fresh. The dashboard shows the same
hierarchy either way.

## 4. Architecture

```
 You ── /manager (browser)
          │  signed in, second factor
          ▼
   API function on Vercel ──────── reads everything
          │  writes only: commands, messages
          ▼
   State store (its own Postgres)
          ▲
          │  outbound only: events, heartbeats; reads commands
   Runner (container on your machine)
      ├── loop, scheduler, budgets, forecast    plain code, no AI
      ├── git, GitHub, merge after approval     holds the GitHub token
      └── agent sessions (second Linux user, no secrets)
            Coordinator · leads · specialists · reviewers
```

- **Runner.** `agency/`, with its own `package.json`, so the SDK never becomes a dependency of the web app. It decides
  what runs next, starts and stops sessions, makes one git worktree and branch per task, and records everything.
- **The loop is code.** Finding out what is ready, routing, counting attempts, spotting a stuck task and forecasting
  need no AI. Agents are started only when there is something to think about.
- **Agents report through typed tools** (`task_update`, `problem_report`, `evidence_add`, `ask_owner`…) that the runner
  provides and checks. They have no database access.
- **Agent files** are in `.claude/agents/`, one each, with description, prompt, tools, model and skills. The runner loads
  them from its own installed copy, so an agent can't rewrite its own rules from inside a branch.
- **Model names** live in one file, `agency/config/models.ts`.
- **Pausing.** The runner reads commands every 2 seconds. *Pause* starts nothing new and interrupts what is running.
  *Stop* ends the processes. If the runner is off, the dashboard says so within a minute, and the command waits for it.

### Talking to the Coordinator without a hole in the wall

The brief wants a chat, and also no endpoint that sends raw prompts to an agent. Both hold like this: a chat message is
saved as a row in `messages`. The runner hands it to the Coordinator, which has **no** shell, file or web tools, only
the typed tools that read state and create tasks. Someone who stole the owner's session could ask for work, but could not
run a command, and shipping still needs an approval.

## 5. Data model

A separate Drizzle schema and migrations in `agency/db/`. Listzero's own database gets no new tables.

| Table | Holds |
| --- | --- |
| `departments`, `agents` | The roster, copied from the files at start-up |
| `tasks` | State, owner agent, department, dependencies, attempt count, size, last update, branch, commit |
| `runs` | One agent session: agent, task, model, skills used, start, end, result, tokens, estimated cost |
| `events` | Everything that happened, in order. Append-only. |
| `problems` | P001…, severity, steps to reproduce, status, linked task |
| `evidence` | Test output, screenshots, diffs, recordings; which task and commit it proves |
| `approvals` | What is asked, why, the exact commit, the answer, who and when |
| `commands`, `messages` | What the owner asked for, and the conversation |
| `skills` | Name, source, pinned commit, licence, checksum |
| `release` | One approved change on its way to the live site: step, pull request, merge |
| `memory` | Lessons and what the owner decided, kept by the librarian |
| `milestones`, `forecasts` | Dates, and what moved them |

Two database users enforce the split. The **web** user may read, and add to `commands` and `messages`. The **runner**
user may write the rest, but can't add a command, so it can't approve its own work. Neither may change or delete an
event; a trigger refuses it too.

Task states: `waiting`, `ready`, `working`, `in review`, `needs me`, `blocked`, `done`, `failed`, `skipped`. After 3 failed attempts
or 30 minutes with no update a task goes to the lead, then the Coordinator, then the owner.

Kept for: events 90 days, screenshots and recordings 30 days, decisions and problems for good.

## 6. Security of /manager

- **Every page and request is checked on the server.** Today's screens are static files, so a check can't run before
  them. `/manager` is therefore routed to the API function, which sends a visitor who isn't signed in to
  `/manager/login`, and serves the page only to the owner.
- **One owner,** from a `MANAGER_OWNER_EMAIL` setting on the server. Any other account gets "not found".
- **Second factor.** A passkey that asks for a fingerprint, face or PIN, or a password plus a TOTP code. Google sign-in
  alone is not enough: Better Auth asks for the TOTP code only after a password sign-in. The session has to be
  recent (12 hours), and approving a release asks for the passkey again if the last check is over 15 minutes old.
- **Already there and reused:** rate-limited sign-in, secure httpOnly cookies, SameSite plus an Origin check on every
  change, sessions checked in the database.
- **Added:** `noindex` and `no-store` headers, no link from the site, nothing in the sitemap, and the service worker
  told to ignore `/manager`.
- **Off by default.** With the settings missing (every preview, every fork), `/manager` doesn't exist.

Passkeys belong to one domain. If the site moves to a new address later, the owner registers a new passkey.

## 7. Guardrails, and what enforces each one

| Rule | Enforced by |
| --- | --- |
| Never commit to `main` | A GitHub rule on `main` (pull request and green checks required), a hook, and no push rights for agents |
| One branch and folder per task | The runner makes them; file writes outside are refused |
| Nothing ships without approval | Only the runner can merge, and only the exact commit approved. A new commit cancels the approval. |
| Migrations, deleting data, sign-in code | Their own approval, detected from the files changed (`drizzle/`, `server/auth.ts`, `server/admin.ts`, `server/env.ts`, `src/account/`, `src/views/account/`, `vercel.json`) |
| Agents don't change their own rules | `.claude/`, `agency/` and `.github/` are read-only to agents |
| No production data | Agents have no production address or password, and the network list leaves it out |
| No secrets | Not in the agents' account; deny rules and a hook for `.env` and key files; credentials stripped from commands |
| No strange network calls | An allow list of hosts for shell commands |
| New packages | An approval, because an install script runs code |
| No messages to real people, no spending | No tool that can do either |
| Budgets and number of agents | The runner, checked before each start and during each run |
| Reviewer is never the author | The runner refuses to assign it |
| Full audit log | Append-only `events` |

Text from the web, from GitHub issues and from dependencies can carry instructions meant to trick an agent. Agents that
read such text have no shell and no write access, and what they report is treated as information.

Each row gets a test that tries the forbidden thing and shows it refused.

## 8. This repository is public

Whatever is committed or pushed here can be read by anyone, including a branch.

- **Public:** the code, the agents' prompts, the project skills, and this folder. They suit a portfolio project.
- **Private, in the state store only:** problems, evidence, conversations, memory, costs.
- **Security problems:** the fix stays on the runner's machine and isn't pushed until the owner approves it. It is then
  pushed, checked by CI and merged straight away, so the weakness is public only for those minutes. The pull request
  says what changed, not how to exploit the old version.
- Personal email addresses are never written into the repository.

## 9. Tokens and cost

**What it should use.** Prices from <https://platform.claude.com/docs/en/about-claude/pricing>. The turns and sizes are my
assumptions, not measurements. M1 replaces them with real numbers.

| Step of one small fix | Model | Estimate |
| --- | --- | --- |
| Coordinator, a few short turns | Opus 5.6 | $0.17 |
| Define lead: confirm the problem, write what "done" means | Opus 5.6 | $0.35 |
| Plan lead: approach and tests | Opus 5.6 | $0.35 |
| Build: about 40 turns, one and a half attempts | Sonnet 5.6 | $1.10 |
| Review: fresh eyes on the diff | Opus 5.6 | $0.60 |
| Prove: tests and a real browser | Sonnet 5.6 | $0.50 |
| Ship: notes, changelog, pull request | Sonnet 5.6 | $0.20 |
| Librarian and sorting | Haiku 5.5 | $0.01 |
| **One finished fix** | | **about $3.30, 7 to 8 million tokens** |

Most of those tokens are the same text read again from the cache, at a twentieth of the normal price on Opus and
Sonnet. The bill is driven by the number of turns, the size of what each agent reads, and failed attempts. So $5 a day
buys one or two finished small fixes. A quiet day, with nothing found, should cost well under $1.

**How it stays low**

1. Code does the scheduling, forecasts, counters, log reading and the *How it works* page. No AI is started to check
   whether there is work.
2. A department with nothing to add is skipped and shown as "not needed". A one-line fix doesn't need Design.
3. Sessions are short, one task each. The runner hands over a small pack (task, files, criteria, lessons that apply)
   instead of a long history.
4. The cheapest model that does the job, set per agent. An agent moves up a model only after a failed attempt.
5. At most 2 skills loaded in full per agent. Each is roughly 2,000 to 5,000 tokens on every start. Others load on demand.
6. Affected tests while working, the whole suite once at the end, and long output cut to the failures.
7. Prompts start with the same text every time, so the cache works.
8. No agents inside agents, a turn limit on each run, and a stop after 3 attempts.
9. Paused when the approvals queue holds 5 items: more finished work nobody has looked at is waste.

**Limits proposed:** $5 a day, $100 a month, $4 a task, $1.50 a run, 2 agents at once. At 80% it finishes what is
running. At 100% it pauses and says so.

**How it is paid.** Two ways work today:

- **API key (recommended).** Real spend limits, and it can't use up the plan the owner works with. Claude Max includes
  [$100 of API credit a month, Ultra $200, Pro none](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans).
  Unused credit expires. With automatic top-up off, it simply stops at zero.
- **The Claude plan.** The SDK [still draws on plan limits](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
  for now. But an always-on system shares those limits with the owner's own work, and the
  [terms](https://code.claude.com/docs/en/legal-and-compliance.md) describe plan limits as meant for ordinary individual use.

## 10. Things in the brief that hosting makes hard

| Wish | The problem | What I recommend |
| --- | --- | --- |
| Always on | A PC that sleeps stops the loop | Start on Sherry-PC, then move the same container to a small server when it has earned it |
| Always-on database, free | Neon's free plan has [100 compute hours a month](https://neon.com/docs/introduction/plans.md), about 400 hours at the smallest size. A runner that checks every 2 seconds keeps it awake, so a full month (730 hours) doesn't fit. | A separate free Neon project covers about 13 hours a day. For day and night: Neon's paid plan, about $20 a month for this, or Supabase's free plan, which lists no hour limit. The code works with either. |
| Live stream all day | On Vercel's free plan a function has [360 GB-hours of memory a month](https://vercel.com/docs/functions/usage-and-pricing) and a stream uses it the whole time it is open. If ours has 2 GB (to be checked), that is about 180 hours, shared with Listzero's own API. **Running out can take Listzero offline.** | Stream only while the tab is visible and in use, reconnecting as needed. A light check every 15 seconds otherwise. A monthly cap of 40 streaming hours, then checks only. |
| Pause within seconds | Works while the runner is online | If it is offline nothing is running, and the pause waits for it |
| A staging site | Previews have no database | Agents test a full local copy with an in-memory database. A real staging database can come later. |
| Users' feedback and monitoring | Listzero has little of either yet | Improve starts with CI, CodeQL, Dependabot, npm advisories, GitHub issues and a live check |

## 11. The organisation

Built in waves. Models: **O** Opus 5.6, **S** Sonnet 5.6, **H** Haiku 5.5. The lead of each department is on Opus.

| Wave | Agents |
| --- | --- |
| M1 | Coordinator (O), Builder (S), Prover (S), Code reviewer (O) |
| M2 | Head of Product, Head of Design, Chief Architect, Head of Engineering, Head of QA, Release Manager, Head of Operations (all O), Librarian (H) |
| M3 | The specialists below |

| Department | Specialists | Skills to start with |
| --- | --- | --- |
| Coordinator | none | context-engineering, coordinator-briefing |
| 1 Define | product definition, discovery, user research, market research, technical research, requirements, fact-checker, roadmap | idea-refine, spec-driven-development, source-driven-development, doubt-driven-development |
| 2 Design | UX flows, visual system, components, accessibility, microcopy, design QA | frontend-design, frontend-ui-engineering, web-design-guidelines, accessibility-engineering |
| 3 Plan | architecture, API design, data model, feasibility, breakdown, test strategy | planning-and-task-breakdown, api-and-interface-design, constraint-driven-development, documentation-and-adrs |
| 4 Build | backend, frontend, database, integrations, AI features, infrastructure, refactoring | test-driven-development, incremental-implementation, listzero-change, debugging-and-error-recovery, vercel-react-best-practices, vercel-composition-patterns, better-auth-best-practices, neon-postgres |
| 5 Prove | browser, regression, API, security, performance, accessibility, data integrity, independent verifier | browser-proof, agent-browser, security-and-hardening, sharp-edges, supply-chain-risk-auditor, performance-optimization, property-based-testing |
| 6 Ship | release, CI/CD, migration and rollback, documentation, changelog, live check | shipping-and-launch, ci-cd-and-automation, git-workflow-and-versioning, release-checklist |
| 7 Improve | analytics, monitoring, bug triage, dependencies, cost, root cause, lessons | debugging-and-error-recovery, deprecation-and-migration, variant-analysis, code-simplification |
| Review Guild | code reviewer, security reviewer, skeptic, librarian | code-review-and-quality, differential-review, fp-check |

Researchers, reviewers and the Coordinator can't edit files. Listzero has no AI features and has chosen not to add them
everywhere, so that specialist will mostly sit idle. The roster shows it as "nothing to do" rather than inventing work.

## 12. Skills: what really exists

Checked by cloning each source on 31 December 2026. These are the pins, and the names that did not match.

| Source | Pinned commit | Licence |
| --- | --- | --- |
| addyosmani/agent-skills | `abeb209` | MIT |
| trailofbits/skills | `c8b8821` | CC BY-SA 4.0 |
| vercel-labs/agent-skills | `18e8440` | MIT, stated in its README |
| vercel-labs/agent-browser | `e8d8cd2` | Apache 2.0 |
| anthropics/skills (frontend-design) | `719bc4d` | Apache 2.0 |
| neondatabase/agent-skills | `b12c0ff` | Apache 2.0 |
| better-auth/skills | `20c9e88` | no licence file found |

| Name in the brief | What I found | What I do |
| --- | --- | --- |
| insecure-defaults | Not a skill: a command that starts a parallel workflow of agents | A short project skill, `insecure-defaults-check`, that uses its reference lists. Cheaper too. |
| browser-testing-with-devtools | Exists, but needs the Chrome DevTools MCP server | Left out at first. Playwright is already here; `browser-proof` uses it. |
| agent-browser | Lives in its own repository, and is a pointer to a command-line tool | Install the tool, pinned, in the runner's container in M3 |
| interview-me | Exists, but interviews a person | Only for the Coordinator, when the owner is in the chat |
| fp-check, variant-analysis | Exist. The plugins also carry hooks or a many-agent workflow. | Use the skill text, not the hooks or workflow |

Everything else in the brief's map exists under the name given. I checked names, sizes and licences, and opened some of
them; the full review of each skill's text happens before it is installed.

Skills from others are **downloaded into the runner's container at their pinned commit, not copied into this
repository**. That keeps their licences apart from this MIT project. `agency/skills.lock.json` records source, commit
and checksum, and the runner refuses a skill that doesn't match.

Project skills to write: `project-conventions`, `run-app-locally`, `browser-proof`, `evidence-format`,
`problem-report-format`, `release-checklist`, `coordinator-briefing`, `insecure-defaults-check`. The existing
`listzero-change` is reused.

## 13. The dashboard's look

The owner's reference screenshot shows *which information* belongs here. The look is our own: modern, with real depth.

**The idea.** Listzero is about reaching zero. So the Overview is one large, softly lit **zero**, a thick ring seen at an
angle, floating in a dark room. The ring *is* the loop: the seven departments are solid blocks standing on it, in order.
The Coordinator is the light in the middle, and the owner's own marker sits in front of it.

- **Depth means something.** A department rises when it is working and rests when it is not. Choosing one brings it
  forward and its team unfolds behind it in layers, lead first. Approvals float nearest to you, because they wait for you.
- **Work is visible.** Each task is a small bead that travels along the ring when one department hands it to the next.
- **Status is shape, height and colour together,** never colour alone.
- **Material:** frosted glass and matte ceramic, soft shadows, one light source. No neon grid, no purple gradient, no
  stock "AI" glow.
- **Colour:** near-black with a warm tint, a light option, and Listzero's own chalk yellow as the one accent. Coral only
  for blocked, and for what needs you.
- **Type:** the two fonts the app already ships, with monospace only for ids and numbers.
- **Text stays flat and sharp.** Cards, tables, chat and drawers are ordinary HTML over the scene. A card has a status, one
  sentence and a time. Depth is for the Overview; the Board and lists use layers and light shadows only.

**How.** Three.js, loaded only on the Overview and only in the manager bundle. It draws when something changes, and stops
when the tab is hidden. The page's strict security policy stays as it is: no outside scripts.

**For everyone.** The scene has a matching list that screen readers and the keyboard use. Reduced motion gives a still
scene with no pulsing or travelling beads. On a phone the ring sits small at the top with the departments as a list
below. Without 3D support the list stands alone. `Ctrl K` opens the command palette.

A still of the Overview comes first in M1, for the owner to approve before the interface is built.

## 14. Milestones

Work stops after each one for the owner to look. One pull request per piece, not one giant one.

**M1, thin slice (built).** Protect `main`. State store, runner, Coordinator, Builder, Prover, reviewer. `/manager` with sign-in,
Overview and Activity. Pause, stop, the daily cap and the approval lock are here from the start, because agents run from
here on. *Shown:* one real Listzero problem found, fixed on a branch, proven, reviewed, and visible from start to finish.

**M2, the full loop (built).** Seven leads and the librarian. Board, Problems, Evidence, Approvals and budget pages. Live check
after a deploy, including whether the deploy happened at all.

**M3, everyone.** Specialists and skills. Coordinator chat with memory, daily summary, Timeline and forecast, Agents and
skills page.

**M4, finish.** Design polish, phone, How it works, and a security review of `/manager` and the runner by Prove. Every
guardrail shown blocking a forbidden action. `docs/agency/` explains running, pausing, extending and debugging.

## 15. Risks

| Risk | What I do about it |
| --- | --- |
| Agents produce a pile of small changes nobody asked for | Function before polish, a problem needs a reproduction, a skeptic can close it, and work stops at 5 waiting approvals |
| It costs more than expected | Caps in three places; M1 measures before the roster grows |
| An agent is tricked by text it reads | Those agents can't write or run anything; nothing ships without the owner |
| The owner's session is stolen | Second factor, 12-hour limit, passkey again before a release |
| "Proven" but wrong | The test must fail before and pass after, a separate agent repeats it, CI runs again, and the owner has the evidence |
| The dashboard's use of free limits hurts Listzero | A separate database, a cap on streaming, light requests |
| The SDK changes quickly | Pinned version, upgraded on purpose |
| The Bash sandbox may need a weaker mode inside a container | Tested in M1: the full mode works in Docker once Docker's own system call filter is off for this container. |

## 16. What I can't promise

- The cost figures are estimates until M1 has run.
- Forecast dates come from past durations. They mean little for the first week or two.
- I can build and test the runner anywhere, but M1's live demonstration needs the owner's machine and an API key.
- With no real user feedback yet, "user research" will be desk research, and it will be labelled that way.

## 17. Questions for the owner

Each has a recommended answer. "All recommended" plus the answer to question 1 is enough to start.

1. **Which account opens `/manager`?** The email of the Listzero account to use. It goes in Vercel's settings, never in
   this repository.
2. **Where does the runner live?** Recommended: Sherry-PC in Docker for M1, then a small server if it proves useful.
3. **How is it paid?** Recommended: an API key in its own Claude Console workspace, with automatic top-up off. Which Claude
   plan is in use decides whether monthly credit covers it.
4. **How much at most?** Recommended: $5 a day and $100 a month.
5. **Where is the state kept?** Recommended: a second, free Neon project, for up to about 13 hours a day.
6. **What needs approval?** Recommended: every merge to `main`, with a separate approval for migrations, sign-in code,
   security headers, new packages, and anything touching the agents' own rules. Branches and pull requests don't.
7. **What may be public?** Recommended: code and prompts public; problems, evidence, chat and costs private; security fixes
   unpublished until approved.
8. **Which address?** Recommended: stay on `listzero.vercel.app/manager`. Decide now if the site will move to another
   domain, because passkeys belong to one address.
