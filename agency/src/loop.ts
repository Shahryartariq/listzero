/**
 * The loop: find a problem, write a task, fix it, prove it, ask the owner. Plain code decides what happens next, and
 * an agent is started only when there is something to think about. It never stops unless the owner or a budget says so.
 */
import { randomUUID } from "node:crypto";
import { careFor } from "../config/care";
import { DEPARTMENTS } from "../config/departments";
import type { Limits } from "../config/limits";
import { costOf } from "../config/models";
import { periodStarts } from "../config/time";
import { shorten, type Command, type Store, type Task } from "../db/store";
import type { TaskKind } from "../db/schema";
import { ANSWERS, type Answer, type Kind } from "./answers";
import { AREAS, prompts } from "./prompts";
import type { Rules } from "./guard";
import { TRY_SCRIPT, type Agent } from "./roster";
import type { Outcome, StartSession } from "./session";
import type { Workspace } from "./workspace";

/** Whose work each kind is. */
const WORKER: Record<TaskKind, string> = { hunt: "prover", triage: "coordinator", build: "builder", review: "reviewer", prove: "prover" };
/** Nearest to finished goes first. */
const ORDER: TaskKind[] = ["prove", "review", "build", "triage", "hunt"];
/** Less money than this isn't worth starting an agent for. */
const SMALLEST_RUN = 0.1;
const TURNS: Partial<Record<TaskKind, number>> = { triage: 4, review: 25 };

export const problemName = (id: number) => `P${String(id).padStart(3, "0")}`;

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
  start: StartSession;
  agents: Agent[];
  limits: Limits;
  timeZone?: string;
  now?: () => Date;
}) {
  const { store, workspace, start, limits } = options;
  const now = options.now ?? (() => new Date());
  const agents = new Map(options.agents.map((a) => [a.id, a]));
  const running = new Map<number, Running>();
  const timeZone = options.timeZone ?? "UTC";
  let pausedByOwner = false;
  let stopped = false;
  let said = "";

  const agentFor = (kind: TaskKind): Agent => {
    const agent = agents.get(WORKER[kind]);
    if (!agent) throw new Error(`There is no ${WORKER[kind]} in .claude/agents`);
    return agent;
  };
  const folderOf = (task: Task) => `t${task.id}`;

  async function handOff(task: Task, to: string | null, text: string, from = agentFor(task.kind).departmentId) {
    await store.event({ kind: "handoff", text, taskId: task.id, problemId: task.problemId, agentId: task.agentId, fromDepartment: from, toDepartment: to });
  }

  async function newTask(kind: TaskKind, row: { title: string; brief?: Record<string, unknown>; problemId?: number; parentId?: number; commit?: string; waiting?: boolean }): Promise<Task> {
    const agent = agentFor(kind);
    return store.addTask({
      kind,
      title: row.title,
      brief: row.brief ?? {},
      state: row.waiting ? "waiting" : "ready",
      departmentId: agent.departmentId,
      agentId: agent.id,
      problemId: row.problemId,
      parentId: row.parentId,
      commit: row.commit,
      note: row.waiting ? "Waiting for the review." : "Ready to start.",
    });
  }

  /** Puts a question in front of the owner, with the reason nothing more happens without them. */
  async function askOwner(task: Task, text: string) {
    await store.setTask(task.id, { state: "needs me", note: text });
    await store.event({ kind: "needs you", text, taskId: task.id, problemId: task.problemId, agentId: task.agentId });
  }

  /** A failed try goes back with its reasons, and after the last try to the owner. */
  async function sendBack(task: Task, why: string) {
    await store.outdateApprovals(task.id);
    if (task.attempt >= limits.attempts) {
      await askOwner(await store.task(task.id), `"${task.title}" didn't work out after ${task.attempt} tries. ${shorten(why.split("\n")[0]!, 200)}`);
      await store.setTask(task.id, { feedback: why });
      return;
    }
    await store.setTask(task.id, { state: "ready", attempt: task.attempt + 1, feedback: shorten(why, 6_000), note: "Sent back. It is tried again." });
    await store.event({ kind: "sent back", text: `Sent back: ${why.split("\n")[0]!}`, detail: why, taskId: task.id, problemId: task.problemId, agentId: task.agentId });
  }

  // What each kind of work does with its answer

  const finish: { [K in Kind]: (task: Task, answer: Answer<K>, signal: AbortSignal) => Promise<void> } = {
    async hunt(task, { problem, tried }) {
      await saveProof(task);
      await store.setTask(task.id, { state: "done", brief: { ...task.brief, tried, found: !!problem }, note: problem ? `Found: ${problem.title}` : "Nothing wrong here." });
      if (!problem) {
        await store.event({ kind: "done", text: `Looked at ${lower(String(task.brief.area))} and found nothing wrong.`, detail: tried.join("\n"), taskId: task.id, agentId: task.agentId });
        return;
      }
      const saved = await store.addProblem(problem);
      await store.setTask(task.id, { problemId: saved.id });
      await store.event({ kind: "found", text: `Found ${problemName(saved.id)}: ${problem.title}`, taskId: task.id, problemId: saved.id, agentId: task.agentId });
      const triage = await newTask("triage", { title: `Decide about ${problemName(saved.id)}`, brief: { tried }, problemId: saved.id });
      await handOff(task, triage.departmentId, `The Prover handed ${problemName(saved.id)} to the Coordinator.`);
    },

    async triage(task, answer) {
      await store.setTask(task.id, { state: "done", note: answer.why });
      const id = task.problemId!;
      const before = await store.problem(id);
      if (!answer.fix) {
        await store.setProblem(id, { status: "closed", severity: answer.severity });
        await store.event({ kind: "done", text: `Closed ${problemName(id)}: ${answer.why}`, taskId: task.id, problemId: id, agentId: task.agentId });
        return;
      }
      if (!answer.criteria.length) throw new Error("The task has no criteria.");
      // Either of them calling it private is enough.
      await store.setProblem(id, { status: "fixing", severity: answer.severity, secret: before.secret || answer.secret });
      const build = await newTask("build", { title: answer.title, brief: { criteria: answer.criteria, userFacing: answer.userFacing }, problemId: id });
      await handOff(build, build.departmentId, `The Coordinator gave the Builder a task: ${answer.title}`, null);
    },

    async build(task, answer, signal) {
      await store.setTask(task.id, { note: "The runner is checking the work." });
      const check = await workspace.proveFix(folderOf(task), task.baseCommit!, task.title, answer.testFiles, signal);
      for (const e of check.evidence) await store.addEvidence({ ...e, taskId: task.id });
      if (!check.passed || !check.commit) return sendBack(task, check.why);
      await store.outdateApprovals(task.id);
      await store.setTask(task.id, {
        state: "in review",
        commit: check.commit,
        feedback: null,
        note: answer.summary,
        brief: { ...task.brief, summary: answer.summary, reasons: careFor(check.files ?? []) },
      });
      await store.event({ kind: "proven", text: "The new test fails without the change and passes with it. Types, lint and all unit tests pass.", taskId: task.id, problemId: task.problemId, agentId: task.agentId });
      const row = { problemId: task.problemId!, parentId: task.id, commit: check.commit };
      const review = await newTask("review", { ...row, title: `Review: ${task.title}` });
      const prove = await newTask("prove", { ...row, title: `Test: ${task.title}`, waiting: true });
      await store.dependsOn(prove.id, review.id);
      await handOff(task, prove.departmentId, "The Builder handed the change to the reviewer, then the Prover.");
    },

    async review(task, answer) {
      const build = await store.task(task.parentId!);
      const findings = answer.findings.map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${f.text}`).join("\n");
      await store.addEvidence({ taskId: build.id, kind: "review", title: "Review by someone who didn't write it", passed: answer.approved, commit: task.commit, body: [answer.summary, findings].filter(Boolean).join("\n\n") });
      // Before this review counts as done, or the test that waits for it could start.
      if (!answer.approved) await skipTest(build.id);
      await store.setTask(task.id, { state: "done", note: answer.summary });
      if (answer.approved) {
        await store.event({ kind: "done", text: `The reviewer agreed: ${answer.summary}`, taskId: build.id, problemId: task.problemId, agentId: task.agentId });
        return;
      }
      await sendBack(build, `The reviewer sent it back: ${answer.summary}\n${findings}`);
    },

    async prove(task, answer) {
      const build = await store.task(task.parentId!);
      const pictures = await saveProof(task, build.id);
      const checks = answer.checks.map((c) => `${c.passed ? "Passed" : "Failed"}: ${c.what}`).join("\n");
      const seen = pictures > 0 || !build.brief.userFacing;
      if (answer.proven && !seen) throw new Error("It says the fix works, but there is no picture of it.");
      const passed = answer.proven && answer.checks.every((c) => c.passed);
      await store.addEvidence({ taskId: build.id, kind: "check", title: "Tried in a real browser", passed, commit: task.commit, body: `${answer.summary}\n\n${checks}` });
      await store.setTask(task.id, { state: "done", note: answer.summary });
      if (!passed) return sendBack(build, `The Prover couldn't confirm it: ${answer.summary}\n${checks}`);
      await store.setProblem(build.problemId!, { status: "proven" });
      await store.event({ kind: "proven", text: `The Prover tried it in a browser: ${answer.summary}`, taskId: build.id, problemId: task.problemId, agentId: task.agentId });
      const reasons = (build.brief.reasons as string[] | undefined) ?? [];
      await store.addApproval(build.id, build.commit!, `Approve "${build.title}"?`, reasons);
      await askOwner(build, `"${build.title}" is fixed and proven. It waits for your yes.`);
      await handOff(task, null, "The Prover handed the finished fix to you.");
    },
  };

  const lower = (area: string) => area.charAt(0).toLowerCase() + area.slice(1);

  /** The review said no, so there is nothing to test yet. */
  async function skipTest(buildId: number) {
    for (const child of await store.children(buildId))
      if (child.kind === "prove" && child.state === "waiting") await store.setTask(child.id, { state: "done", note: "Not needed: the review sent it back." });
  }

  async function saveProof(task: Task, forTask = task.id): Promise<number> {
    let pictures = 0;
    for (const file of await workspace.proof(folderOf(task))) {
      const picture = file.mime === "image/png";
      if (picture) pictures++;
      await store.addEvidence({ taskId: forTask, kind: picture ? "screenshot" : "check", title: file.title, commit: task.commit, mime: file.mime, ...(picture ? { image: file.bytes } : { body: file.bytes.toString("utf8") }) });
    }
    return pictures;
  }

  /** Makes the folder an agent works in and the words it is given. */
  async function prepare(task: Task, signal: AbortSignal): Promise<{ prompt: string; rules: Omit<Rules, "tools"> }> {
    const name = folderOf(task);
    if (task.kind === "hunt") {
      const folder = await workspace.open(name, await workspace.refresh(signal), { build: true, signal });
      return { prompt: prompts.hunt(String(task.brief.area), await store.problemTitles()), rules: { folder, writes: "proof", reads: [TRY_SCRIPT] } };
    }
    const problem = await store.problem(task.problemId!);
    if (task.kind === "triage") return { prompt: prompts.triage(problem, (task.brief.tried as string[] | undefined) ?? []), rules: { folder: workspace.folder(name), writes: "nothing" } };
    if (task.kind === "build") {
      // A second attempt goes on from the first one's files.
      if (!task.baseCommit || !workspace.has(name)) {
        const base = await workspace.refresh(signal);
        const branch = `agency/${problemName(problem.id).toLowerCase()}-t${task.id}`;
        await workspace.open(name, base, { branch, signal });
        await store.setTask(task.id, { baseCommit: base, branch });
      }
      return { prompt: prompts.build(task, problem), rules: { folder: workspace.folder(name), writes: "code" } };
    }
    const build = await store.task(task.parentId!);
    if (build.agentId === task.agentId) throw new Error("Whoever wrote a change can't check it.");
    const folder = await workspace.open(name, task.commit!, { build: task.kind === "prove", signal });
    return task.kind === "review"
      ? { prompt: prompts.review(build, problem, await workspace.diff(name, build.baseCommit!)), rules: { folder, writes: "nothing" } }
      : { prompt: prompts.prove(build, problem), rules: { folder, writes: "proof", reads: [TRY_SCRIPT] } };
  }

  async function work(run: Running) {
    const { task, abort } = run;
    const { signal } = abort;
    const agent = agentFor(task.kind);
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
      const { prompt, rules } = await prepare(task, signal);
      signal.throwIfAborted();
      const fresh = await store.task(task.id);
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
      await (finish[task.kind] as (t: Task, a: unknown, s: AbortSignal) => Promise<void>)(fresh, answer.data, signal);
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
    if (task.kind === "build") return sendBack(await store.task(task.id), why);
    if (task.attempt < limits.attempts) {
      await store.setTask(task.id, { state: "ready", attempt: task.attempt + 1, note: "It didn't finish. It is tried again." });
      await store.event({ kind: "sent back", text: `${task.title} didn't finish: ${why.split("\n")[0]!}`, detail: why, taskId: task.id, problemId: task.problemId, agentId: task.agentId });
      return;
    }
    if (task.kind === "hunt") {
      await store.setTask(task.id, { state: "failed", note: shorten(why.split("\n")[0]!, 300) });
      await store.event({ kind: "failed", text: `A search failed ${task.attempt} times: ${why.split("\n")[0]!}`, detail: why, taskId: task.id, agentId: task.agentId });
      return;
    }
    await askOwner(task, `"${task.title}" didn't finish after ${task.attempt} tries. ${shorten(why.split("\n")[0]!, 200)}`);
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
        await store.outdateApprovals(task.id);
        await store.setTask(task.id, { state: "failed", note: "You closed it." });
        if (task.problemId) await store.setProblem(task.problemId, { status: "closed" });
        await workspace.close(folderOf(task)).catch(() => {});
        return you(`You closed "${task.title}".`, task.id);
      }
      case "approve":
      case "reject": {
        const approval = command.approvalId ? await store.approval(command.approvalId) : undefined;
        const task = approval && (await store.task(approval.taskId));
        // The answer is for the commit the owner saw. If anything moved since, it doesn't count.
        if (!approval || !task || approval.status !== "pending" || command.commit !== approval.commit || task.commit !== approval.commit)
          return you("That answer was for an older version, so nothing was done.", task?.id);
        if (command.kind === "approve") {
          await store.decide(approval.id, "approved");
          await store.setTask(task.id, { state: "done", note: "You approved it." });
          return you(`You approved "${task.title}".`, task.id);
        }
        await store.decide(approval.id, "rejected");
        await store.setTask(task.id, { state: "failed", note: command.reason ? `You said no: ${command.reason}` : "You said no." });
        await store.setProblem(task.problemId!, { status: "closed" });
        await workspace.close(folderOf(task)).catch(() => {});
        return you(`You said no to "${task.title}".${command.reason ? ` ${command.reason}` : ""}`, task.id);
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
    for (const task of ready) {
      if (running.size >= limits.agents) break;
      if (running.has(task.id)) continue;
      if (money.nearly) return `${money.which} is nearly used, so nothing new is started.`;
      const taskLeft = limits.taskUsd - (await store.spentOnTask(task.parentId ?? task.id));
      if (taskLeft < SMALLEST_RUN) {
        const whole = task.parentId ? await store.task(task.parentId) : task;
        if (task.parentId) await store.setTask(task.id, { state: "failed", note: "The task's budget is used." });
        await askOwner(whole, `"${whole.title}" has used its $${limits.taskUsd}. It isn't finished.`);
        continue;
      }
      const maxUsd = Math.min(limits.runUsd, taskLeft, money.free);
      if (maxUsd < SMALLEST_RUN) break;
      money.free -= maxUsd;
      const run: Running = { task, abort: new AbortController(), seen: now().getTime(), maxUsd, spentUsd: 0, finished: Promise.resolve() };
      running.set(task.id, run);
      run.finished = work(run)
        .catch((e: unknown) => console.error("A task broke:", e))
        .finally(() => running.delete(task.id));
    }
    return "";
  }

  /** After a search that found nothing, the next waits. So does one after three failed ones. */
  async function quietUntil(): Promise<Date | null> {
    const [last] = await store.lastHunts();
    if (!last || last.brief.found === true) return null;
    const until = new Date(last.updatedAt.getTime() + limits.quietHours * 3_600_000);
    return until > now() ? until : null;
  }

  async function say(status: "running" | "paused" | "stopped", reason: string) {
    await store.setRunner({ status, reason, pausedByOwner, dailyLimitUsd: limits.dailyUsd, monthlyLimitUsd: limits.monthlyUsd, timeZone });
    const line = `${status}: ${reason}`;
    if (line !== said && status === "paused" && !pausedByOwner) await store.event({ kind: "needs you", text: reason });
    said = line;
  }

  return {
    running,

    /** Before the first tick. */
    async open() {
      await store.roster(
        DEPARTMENTS.map((d, position) => ({ ...d, position })),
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
    settle: () => Promise.all([...running.values()].map((r) => r.finished)),
    halt,
  };
}
