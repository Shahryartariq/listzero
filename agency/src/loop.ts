/**
 * The loop: find a problem, decide, fix it, prove it, ask the owner, put it live, learn. Plain code decides what happens
 * next (steps.ts), and an agent is started only when there is something to think about. It never stops unless the owner or
 * a budget says so.
 */
import { randomUUID } from "node:crypto";
import { DEPARTMENTS } from "../config/departments";
import type { Limits } from "../config/limits";
import { costOf } from "../config/models";
import { periodStarts } from "../config/time";
import { type Command, type Store, type Task } from "../db/store";
import type { TaskKind } from "../db/schema";
import { ANSWERS } from "./answers";
import type { Hub } from "./hub";
import { AREAS } from "./prompts";
import { createReleases } from "./release";
import type { Agent } from "./roster";
import type { Outcome, StartSession } from "./session";
import type { Site } from "./site";
import { createSteps, lower } from "./steps";
import { createWatch } from "./watch";
import type { Workspace } from "./workspace";

/** Nearest to finished goes first. */
const ORDER: TaskKind[] = ["ship", "prove", "review", "rescue", "build", "plan", "design", "define", "learn", "watch", "hunt"];
/** Less money than this isn't worth starting an agent for. */
const SMALLEST_RUN = 0.1;
const TURNS: Partial<Record<TaskKind, number>> = { define: 20, design: 20, plan: 30, review: 25, rescue: 20, watch: 4, ship: 4, learn: 4 };

class Stopped extends Error {
  constructor(readonly by: "owner" | "silence" | "budget") {
    super(`stopped by ${by}`);
  }
}

interface Running {
  task: Task;
  abort: AbortController;
  /** Last sign of life, and what it may still spend. */
  seen: number;
  maxUsd: number;
  spentUsd: number;
  finished: Promise<void>;
}

export function createLoop(options: {
  store: Store;
  workspace: Workspace;
  hub: Hub;
  site: Site;
  start: StartSession;
  agents: Agent[];
  limits: Limits;
  timeZone?: string;
  now?: () => Date;
}) {
  const { store, workspace, hub, site, start, limits } = options;
  const now = options.now ?? (() => new Date());
  const running = new Map<number, Running>();
  const timeZone = options.timeZone ?? "UTC";
  let pausedByOwner = false;
  let stopped = false;
  let said = "";

  const steps = createSteps({ store, workspace, agents: options.agents, limits, canRelease: hub.canRelease });
  const { agent: agentCalled, askOwner, folderOf, newTask } = steps;
  const mayGo = () => !pausedByOwner && !stopped;
  const releases = createReleases({
    store,
    hub,
    site,
    workspace,
    limits,
    now,
    mayGo,
    again: steps.again,
    async finished(task) {
      await workspace.close(folderOf(task)).catch(() => {});
      await steps.learnFrom(task);
    },
  });
  const watch = createWatch({ store, hub, site, limits, now, steps });

  async function work(run: Running) {
    const { task, abort } = run;
    const { signal } = abort;
    const agent = agentCalled(task.agentId);
    const runId = randomUUID();
    const used = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
    let result: "done" | "failed" | "stopped" = "failed";
    // Kept in order, so the log reads the way things happened.
    let saving: Promise<unknown> = Promise.resolve();
    const save = (step: () => Promise<unknown>) => {
      saving = saving.then(step).catch((e: unknown) => console.error("Couldn't save progress:", e instanceof Error ? e.message : e));
    };

    await store.setTask(task.id, { state: "working", startedAt: now(), note: "Getting ready." });
    await store.startRun({ id: runId, taskId: task.id, agentId: agent.id, model: agent.model, skills: agent.skills });
    await store.event({
      kind: "started",
      text: `The ${agent.name} started: ${task.title}.${agent.skills.length ? ` Using: ${agent.skills.join(", ")}.` : ""}`,
      taskId: task.id,
      problemId: task.problemId,
      agentId: agent.id,
    });

    try {
      const { prompt, rules } = await steps.prepare(task, signal);
      const fresh = await store.task(task.id);
      signal.throwIfAborted();
      const outcome: Outcome = await start({
        kind: task.kind,
        agent,
        prompt,
        rules: { ...rules, tools: agent.tools },
        maxUsd: run.maxUsd,
        turns: TURNS[task.kind] ?? limits.turns,
        signal,
        onAction({ text, detail, refused }) {
          run.seen = now().getTime();
          save(async () => {
            if (signal.aborted) return;
            if (!refused) await store.setTask(task.id, { note: `${text}.` });
            await store.event(
              refused
                ? { kind: "refused", text: `The ${agent.name} was refused: ${refused}`, detail, taskId: task.id, agentId: agent.id }
                : { kind: "action", text: `The ${agent.name}: ${text}`, detail, taskId: task.id, agentId: agent.id },
            );
          });
        },
        onUsage(model, usage) {
          run.seen = now().getTime();
          run.spentUsd += costOf(model, usage);
          used.inputTokens += usage.input;
          used.cacheReadTokens += usage.cacheRead;
          used.cacheWriteTokens += usage.cacheWrite + usage.cacheWriteHour;
          used.outputTokens += usage.output;
          const costUsd = run.spentUsd;
          const soFar = { ...used };
          save(() => store.setRun(runId, { ...soFar, costUsd }));
        },
      });
      await saving;
      // The SDK's own total also counts what isn't shown message by message.
      if (outcome.costUsd !== undefined) run.spentUsd = Math.max(run.spentUsd, outcome.costUsd);
      signal.throwIfAborted();
      if (!outcome.ok) throw new Error(outcome.why);
      const answer = ANSWERS[task.kind].safeParse(outcome.answer);
      if (!answer.success) throw new Error("It didn't hand in a complete answer.");
      await steps.finish(fresh, answer.data, signal);
      result = "done";
    } catch (error) {
      await saving;
      await interrupted(task, signal.aborted ? signal.reason : error);
      if (signal.aborted) result = "stopped";
    } finally {
      await store.setRun(runId, { ...used, costUsd: run.spentUsd, endedAt: now(), result });
      // Only a fix that may be tried again keeps its folder.
      if (task.kind !== "build") await workspace.close(folderOf(task)).catch(() => {});
    }
  }

  async function interrupted(task: Task, reason: unknown) {
    if (reason instanceof Stopped && reason.by !== "silence") {
      await store.setTask(task.id, { state: "ready", note: reason.by === "owner" ? "Stopped part way. It starts again when the runner goes on." : "Paused: the budget is used." });
      return;
    }
    const why = reason instanceof Stopped ? `No news for ${limits.silentMinutes} minutes, so it was stopped.` : reason instanceof Error ? reason.message : String(reason);
    if (task.kind === "build") return steps.sendBack(await store.task(task.id), why);
    if (task.attempt < limits.attempts + ((task.brief.helped as string[] | undefined)?.length ?? 0)) {
      await store.setTask(task.id, { state: "ready", attempt: task.attempt + 1, note: "It didn't finish. It is tried again." });
      await store.event({ kind: "sent back", text: `${task.title} didn't finish: ${why.split("\n")[0]!}`, detail: why, taskId: task.id, problemId: task.problemId, agentId: task.agentId });
      return;
    }
    await steps.stuck(await store.task(task.id), why);
  }

  // The owner

  async function obey(command: Command) {
    // Marked first: a command that fails half-way isn't carried out twice.
    await store.handled(command);
    const you = (text: string, taskId?: number) => store.event({ kind: "you", text, taskId });
    switch (command.kind) {
      case "pause":
        pausedByOwner = true;
        await you("You paused everything.");
        return halt("owner");
      case "resume":
        pausedByOwner = false;
        return you("You resumed the work.");
      case "stop":
        stopped = true;
        await you("You stopped the runner. Start it again on its machine.");
        return halt("owner");
      case "dismiss": {
        const task = command.taskId ? await store.task(command.taskId) : undefined;
        if (task?.state !== "needs me") return;
        await steps.drop(task, "You closed it.");
        await you(`You closed "${task.title}".`, task.id);
        return steps.learnFrom(task);
      }
      case "change":
      case "approve":
      case "reject": {
        const approval = command.approvalId ? await store.approval(command.approvalId) : undefined;
        const task = approval && (await store.task(approval.taskId));
        // The answer is for the commit the owner saw. If anything moved since, it doesn't count.
        if (!approval || !task || approval.status !== "pending" || command.commit !== approval.commit || task.commit !== approval.commit)
          return you("That answer was for an older version, so nothing was done.", task?.id);
        if (command.kind === "approve") {
          // The dashboard sends these only when the owner ticked every one of them.
          if (approval.reasons.length && !command.reason) return you("That yes left out what needs a closer look, so nothing was done.", task.id);
          await store.decide(approval.id, "approved");
          await you(`You approved "${task.title}".${command.reason ? ` You also agreed to: ${command.reason}.` : ""}`, task.id);
          if (hub.canRelease) {
            await store.addRelease(task.id, approval.commit);
            return store.setTask(task.id, { state: "in review", note: "Approved. It goes live next." });
          }
          await store.setTask(task.id, { state: "done", note: "You approved it." });
          return steps.learnFrom(task);
        }
        await store.decide(approval.id, "rejected");
        const why = command.reason ? ` ${command.reason}` : "";
        if (command.kind === "change") {
          await you(`You want "${task.title}" done differently.${why}`, task.id);
          return steps.again(task, `The owner wants it different:${why}`, false, command.reason ?? undefined);
        }
        await steps.drop(task, why ? `You said no:${why}` : "You said no.");
        await you(`You said no to "${task.title}".${why}`, task.id);
        return steps.learnFrom(task);
      }
    }
  }

  async function halt(by: "owner" | "budget") {
    const all = [...running.values()];
    for (const run of all) run.abort.abort(new Stopped(by));
    await Promise.all(all.map((r) => r.finished));
  }

  // Money

  async function budget() {
    const { day, month } = periodStarts(now(), timeZone);
    const [today, thisMonth] = await Promise.all([store.spent(day), store.spent(month)]);
    const left = Math.min(limits.dailyUsd - today, limits.monthlyUsd - thisMonth);
    const promised = [...running.values()].reduce((sum, r) => sum + Math.max(0, r.maxUsd - r.spentUsd), 0);
    const which = limits.dailyUsd - today <= limits.monthlyUsd - thisMonth ? `Today's $${limits.dailyUsd}` : `This month's $${limits.monthlyUsd}`;
    return {
      free: left - promised,
      used: left <= 0.02,
      nearly: today >= limits.dailyUsd * 0.8 || thisMonth >= limits.monthlyUsd * 0.8,
      which,
      agents: await store.spentByAgents(day),
    };
  }

  // What happens next

  async function plan(money: Awaited<ReturnType<typeof budget>>): Promise<string> {
    await store.releaseWaiting();
    const open = await store.openTasks();
    const waiting = open.filter((t) => t.state === "needs me").length;
    const ready = open.filter((t) => t.state === "ready").sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.id - b.id);
    if (!ready.length && !running.size) {
      if (waiting >= limits.waitingForOwner) return `${waiting} things wait for you, so nothing new is started.`;
      if (money.nearly) return `${money.which} is nearly used, so nothing new is started.`;
      const quiet = await quietUntil();
      if (quiet) return `The last search found nothing. The next one is at ${quiet.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" })}.`;
      const area = AREAS[(await store.huntCount()) % AREAS.length]!;
      ready.push(await newTask("hunt", { title: `Look for problems in ${lower(area)}`, brief: { area } }));
    }
    const resting = new Set<string>();
    for (const task of ready) {
      if (running.size >= limits.agents) break;
      if (running.has(task.id)) continue;
      if (money.nearly) return `${money.which} is nearly used, so nothing new is started.`;
      const agent = agentCalled(task.agentId);
      const agentLeft = limits.agentUsd - (money.agents.get(agent.id) ?? 0) - promisedTo(agent.id);
      if (agentLeft < SMALLEST_RUN) {
        resting.add(agent.name);
        continue;
      }
      const taskLeft = limits.taskUsd - (await store.spentOnWork(task));
      if (taskLeft < SMALLEST_RUN) {
        await overspent(task);
        continue;
      }
      const maxUsd = Math.min(limits.runUsd, taskLeft, agentLeft, money.free);
      if (maxUsd < SMALLEST_RUN) break;
      money.free -= maxUsd;
      const run: Running = { task, abort: new AbortController(), seen: now().getTime(), maxUsd, spentUsd: 0, finished: Promise.resolve() };
      running.set(task.id, run);
      run.finished = work(run)
        .catch((e: unknown) => console.error("A task broke:", e))
        .finally(() => running.delete(task.id));
    }
    return resting.size && !running.size ? `The ${[...resting].join(" and the ")} used today's $${limits.agentUsd} for one agent. The rest waits until tomorrow.` : "";
  }

  /** What running agents of this name may still spend, so two at once can't both use the last of it. */
  const promisedTo = (agentId: string) => [...running.values()].filter((r) => r.task.agentId === agentId).reduce((sum, r) => sum + Math.max(0, r.maxUsd - r.spentUsd), 0);

  async function overspent(task: Task) {
    // Writing a release note or a lesson is not worth a question: the work itself is finished.
    if (task.kind === "ship" || task.kind === "learn") return steps.stuck(task, "The money for this piece of work is used.");
    const whole = task.parentId ? await store.task(task.parentId) : task;
    if (task.parentId) await store.setTask(task.id, { state: "failed", note: "The task's budget is used." });
    await askOwner(whole, `"${whole.title}" has used its $${limits.taskUsd}. It isn't finished.`);
  }

  /** After a search that found nothing, the next waits. So does one after three failed ones. */
  async function quietUntil(): Promise<Date | null> {
    const last = await store.last("hunt");
    if (!last || last.brief.found === true) return null;
    const until = new Date(last.updatedAt.getTime() + limits.quietHours * 3_600_000);
    return until > now() ? until : null;
  }

  async function say(status: "running" | "paused" | "stopped", reason: string) {
    await store.setRunner({ status, reason, pausedByOwner, dailyLimitUsd: limits.dailyUsd, monthlyLimitUsd: limits.monthlyUsd, agentLimitUsd: limits.agentUsd, taskLimitUsd: limits.taskUsd, canRelease: hub.canRelease, timeZone });
    const line = `${status}: ${reason}`;
    if (line !== said && status === "paused" && !pausedByOwner) await store.event({ kind: "needs you", text: reason });
    said = line;
  }

  return {
    running,

    /** Before the first tick. */
    async open() {
      await store.roster(
        DEPARTMENTS.map(({ id, name, purpose }, position) => ({ id, name, purpose, position })),
        options.agents.map(({ id, name, role, departmentId, model, skills }) => ({ id, name, role, departmentId, model, skills })),
      );
      const before = await store.runner();
      pausedByOwner = before?.pausedByOwner === true && before.status !== "stopped";
      const cut = await store.recover();
      await store.event({ kind: "runner", text: `The runner started.${cut ? ` ${cut} interrupted ${cut === 1 ? "task goes" : "tasks go"} on.` : ""}` });
    },

    /** One look at the world. Called every two seconds. Returns false once the owner stopped it. */
    async tick(): Promise<boolean> {
      for (const command of await store.newCommands()) await obey(command);
      if (stopped) {
        await say("stopped", "You stopped it.");
        return false;
      }
      for (const run of running.values())
        if (now().getTime() - run.seen > limits.silentMinutes * 60_000) run.abort.abort(new Stopped("silence"));
      if (pausedByOwner) {
        await say("paused", "You paused it.");
        return true;
      }
      // These use no agent, so they cost nothing and go on when the budget is used.
      releases.nudge();
      watch.nudge();
      const money = await budget();
      if (money.used) {
        await halt("budget");
        await say("paused", `${money.which} is used. It goes on when the next ${money.which.startsWith("Today") ? "day" : "month"} starts.`);
        return true;
      }
      await say("running", await plan(money));
      return true;
    },

    /** Waits for what is running, for tests and for a tidy end. */
    settle: () => Promise.all([...[...running.values()].map((r) => r.finished), releases.settle(), watch.settle()]),
    halt,
  };
}
