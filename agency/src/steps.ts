/**
 * What each kind of work is given, and what happens with its answer. Plain code: it decides who comes next, leaves out
 * the steps a piece of work doesn't need, and calls in someone above when work is stuck.
 */
import { careFor } from "../config/care";
import { DEPARTMENTS } from "../config/departments";
import type { Limits } from "../config/limits";
import { FINISHED, shorten, type Problem, type Store, type Task } from "../db/store";
import type { TaskKind, TaskState } from "../db/schema";
import type { Answer, Kind } from "./answers";
import type { Rules } from "./guard";
import { prompts } from "./prompts";
import type { ReleaseNote } from "./release";
import { TRY_SCRIPT, type Agent } from "./roster";
import type { Workspace } from "./workspace";

/** Whose work each kind is. A rescue goes to whoever is above the stuck work. */
const WORKER: Record<Exclude<TaskKind, "rescue">, string> = {
  hunt: "prover",
  watch: "head-of-operations",
  define: "head-of-product",
  design: "head-of-design",
  plan: "chief-architect",
  build: "builder",
  review: "reviewer",
  prove: "prover",
  ship: "release-manager",
  learn: "librarian",
};
const COORDINATOR = "coordinator";

export const problemName = (id: number) => `P${String(id).padStart(3, "0")}`;
export const lower = (area: string) => area.charAt(0).toLowerCase() + area.slice(1);
const first = (text: string) => text.split("\n")[0]!;
const isOver = (task: Task) => (FINISHED as readonly string[]).includes(task.state);

interface NewTask {
  title: string;
  brief?: Record<string, unknown>;
  problemId?: number | null;
  parentId?: number;
  commit?: string | null;
  /** Set from the start: a task that is "ready" even for a moment may be picked up. */
  state?: TaskState;
  note?: string;
  agentId?: string;
}

export function createSteps(options: { store: Store; workspace: Workspace; agents: Agent[]; limits: Limits; canRelease: boolean }) {
  const { store, workspace, limits } = options;
  const agents = new Map(options.agents.map((a) => [a.id, a]));
  const folderOf = (task: Pick<Task, "id">) => `t${task.id}`;

  function agent(id: string): Agent {
    const found = agents.get(id);
    if (!found) throw new Error(`There is no ${id} in .claude/agents`);
    return found;
  }
  const of = (task: Task) => ({ taskId: task.id, problemId: task.problemId, agentId: task.agentId });

  async function handOff(task: Task, to: string | null, text: string, from = agent(task.agentId).departmentId) {
    await store.event({ kind: "handoff", text, ...of(task), fromDepartment: from, toDepartment: to });
  }

  async function newTask(kind: TaskKind, row: NewTask): Promise<Task> {
    const { id, departmentId } = agent(row.agentId ?? (kind === "rescue" ? COORDINATOR : WORKER[kind]));
    return store.addTask({
      kind,
      title: row.title,
      brief: row.brief ?? {},
      state: row.state ?? "ready",
      departmentId,
      agentId: id,
      problemId: row.problemId,
      parentId: row.parentId,
      commit: row.commit,
      note: row.note ?? "Ready to start.",
    });
  }

  /** Puts a question in front of the owner, with the reason nothing more happens without them. */
  async function askOwner(task: Task, text: string) {
    await store.setTask(task.id, { state: "needs me", note: text });
    await store.event({ kind: "needs you", text, ...of(task) });
  }

  /** A failed try goes back with its reasons, and after the last try to someone above. */
  async function sendBack(task: Task, why: string) {
    await store.outdateApprovals(task.id);
    if (task.attempt >= limits.attempts + helped(task).length) return stuck(task, why);
    await store.setTask(task.id, { state: "ready", attempt: task.attempt + 1, feedback: shorten(why, 6_000), note: "Sent back. It is tried again." });
    await store.event({ kind: "sent back", text: `Sent back: ${first(why)}`, detail: why, ...of(task) });
  }

  /** Who already looked at why this is stuck. */
  const helped = (task: Task) => (task.brief.helped as string[] | undefined) ?? [];

  /** First the lead of the department, then the Coordinator, then the owner. Each only once, and never the one who is stuck. */
  async function stuck(task: Task, why: string) {
    const feedback = shorten(why, 6_000);
    if (["hunt", "watch", "learn"].includes(task.kind)) {
      // Not worth anyone's time: the next one comes by itself.
      await store.setTask(task.id, { state: "failed", note: shorten(first(why), 300) });
      return store.event({ kind: "failed", text: `${task.title} failed ${task.attempt} times: ${first(why)}`, detail: why, ...of(task) });
    }
    if (task.kind === "ship") {
      const build = await store.task(task.parentId!);
      await store.setTask(task.id, { state: "failed", note: "It didn't get written, so the Builder's own words are used." });
      return present(build, { title: build.title, changes: String(build.brief.summary), risk: "Nobody wrote down what could go wrong. Read the change.", undo: "Undo the merge on GitHub." });
    }
    if (task.kind === "rescue") {
      await store.setTask(task.id, { state: "failed", note: "It didn't finish." });
      return stuck(await store.task(task.parentId!), why);
    }
    const lead = DEPARTMENTS.find((d) => d.id === task.departmentId)?.lead;
    const next = [lead, COORDINATOR].find((id) => id && id !== task.agentId && !helped(task).includes(id));
    if (!next) {
      await store.setTask(task.id, { feedback });
      return askOwner(task, `"${task.title}" didn't work out after ${task.attempt} tries. ${shorten(first(why), 200)}`);
    }
    const helper = agent(next);
    await store.setTask(task.id, { state: "blocked", feedback, brief: { ...task.brief, helped: [...helped(task), next] }, note: `The ${helper.name} is finding out why it got stuck.` });
    const rescue = await newTask("rescue", { title: `Help with: ${task.title}`, problemId: task.problemId, parentId: task.id, agentId: next });
    await store.event({ kind: "sent back", text: `Stuck after ${task.attempt} tries: ${first(why)}`, detail: why, ...of(task) });
    await handOff(task, rescue.departmentId, `The ${helper.name} was called in.`);
  }

  /** Design and Plan only when the work needs them. What is left out is written down, so it shows as left out. */
  async function onward(task: Task, brief: Record<string, unknown>) {
    const title = String(brief.title);
    const route: { kind: "design" | "plan" | "build"; needed: boolean; title: string }[] = [
      { kind: "design", needed: brief.look === true, title: `Design: ${title}` },
      { kind: "plan", needed: brief.tricky === true, title: `Plan: ${title}` },
      { kind: "build", needed: true, title },
    ];
    for (const step of route.slice(route.findIndex((r) => r.kind === task.kind) + 1)) {
      const row = { title: step.title, brief, problemId: task.problemId };
      if (!step.needed) {
        await newTask(step.kind, { ...row, state: "skipped", note: "Not needed for this fix." });
        continue;
      }
      const next = await newTask(step.kind, row);
      return handOff({ ...next, agentId: task.agentId }, next.departmentId, `The ${agent(task.agentId).name} gave the ${agent(next.agentId).name} a task: ${title}`);
    }
  }

  /** Everything is checked. The owner decides, about this commit and no other. */
  async function present(build: Task, note: ReleaseNote) {
    await store.setTask(build.id, { brief: { ...build.brief, release: note } });
    const reasons = (build.brief.reasons as string[] | undefined) ?? [];
    await store.addApproval(build.id, build.commit!, options.canRelease ? `Put "${build.title}" on the live site?` : `Approve "${build.title}"?`, reasons);
    await askOwner(build, options.canRelease ? `"${build.title}" is fixed and proven. Put it on the live site?` : `"${build.title}" is fixed and proven. It waits for your yes.`);
  }

  async function addProblem(task: Task, found: Answer<"hunt">["problem"] & object, tried: string[]) {
    const saved = await store.addProblem(found);
    await store.setTask(task.id, { problemId: saved.id });
    const now = { ...task, problemId: saved.id };
    await store.event({ kind: "found", text: `Found ${problemName(saved.id)}: ${found.title}`, ...of(now) });
    const define = await newTask("define", { title: `Decide about ${problemName(saved.id)}`, brief: { tried }, problemId: saved.id });
    await handOff(now, define.departmentId, `The ${agent(task.agentId).name} handed ${problemName(saved.id)} to the Head of Product.`);
  }

  const finish: { [K in Kind]: (task: Task, answer: Answer<K>, signal: AbortSignal) => Promise<void> } = {
    async hunt(task, { problem, tried }) {
      await saveProof(task);
      await store.setTask(task.id, { state: "done", brief: { ...task.brief, tried, found: !!problem }, note: problem ? `Found: ${problem.title}` : "Nothing wrong here." });
      if (problem) return addProblem(task, problem, tried);
      await store.event({ kind: "done", text: `Looked at ${lower(String(task.brief.area))} and found nothing wrong.`, detail: tried.join("\n"), ...of(task) });
    },

    async watch(task, { problem, why }) {
      await store.setTask(task.id, { state: "done", note: why });
      await store.event({ kind: "done", text: `The Head of Operations looked at the failed checks: ${why}`, ...of(task) });
      if (problem) await addProblem(task, problem, []);
    },

    async define(task, answer) {
      const id = task.problemId!;
      const before = await store.problem(id);
      if (answer.fix && !answer.criteria.length) throw new Error("The task has no criteria.");
      await store.setTask(task.id, { state: "done", note: answer.why });
      if (!answer.fix) {
        await store.setProblem(id, { status: "closed", severity: answer.severity });
        return store.event({ kind: "done", text: `Closed ${problemName(id)}: ${answer.why}`, ...of(task) });
      }
      // Either of them calling it private is enough.
      await store.setProblem(id, { status: "fixing", severity: answer.severity, secret: before.secret || answer.secret });
      const { title, criteria, userFacing, look, tricky } = answer;
      await onward(task, { title, criteria, userFacing, look, tricky });
    },

    async design(task, answer) {
      await store.setTask(task.id, { state: "done", note: answer.notes[0]! });
      await onward(task, { ...task.brief, helped: [], design: answer.notes, criteria: [...(task.brief.criteria as string[]), ...answer.criteria] });
    },

    async plan(task, answer) {
      await store.setTask(task.id, { state: "done", note: shorten(first(answer.approach), 300) });
      await onward(task, { ...task.brief, helped: [], plan: answer });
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
      await store.event({ kind: "proven", text: "The new test fails without the change and passes with it. Types, lint and all unit tests pass.", ...of(task) });
      const row = { problemId: task.problemId, parentId: task.id, commit: check.commit };
      const review = await newTask("review", { ...row, title: `Review: ${task.title}` });
      const prove = await newTask("prove", { ...row, title: `Test: ${task.title}`, state: "waiting", note: "Waiting for the review." });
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
      if (isOver(build)) return;
      if (answer.approved) return store.event({ kind: "done", text: `The reviewer agreed: ${answer.summary}`, ...of(task), taskId: build.id });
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
      if (isOver(build)) return;
      if (!passed) return sendBack(build, `The Prover couldn't confirm it: ${answer.summary}\n${checks}`);
      await store.setProblem(build.problemId!, { status: "proven" });
      await store.event({ kind: "proven", text: `The Prover tried it in a browser: ${answer.summary}`, ...of(task), taskId: build.id });
      await store.setTask(build.id, { note: "Proven. The release note is being written." });
      const ship = await newTask("ship", { title: `Prepare the release: ${build.title}`, problemId: build.problemId, parentId: build.id, commit: build.commit });
      await handOff(task, ship.departmentId, "The Prover handed the finished fix to the Release Manager.");
    },

    async ship(task, answer) {
      await store.setTask(task.id, { state: "done", note: answer.changes });
      const build = await store.task(task.parentId!);
      if (isOver(build)) return;
      await present(build, answer);
      await handOff(task, null, "The Release Manager put it in front of you.");
    },

    async rescue(task, answer) {
      const parent = await store.task(task.parentId!);
      const { name } = agent(task.agentId);
      await store.setTask(task.id, { state: "done", note: answer.why });
      if (parent.state !== "blocked") return;
      await store.event({ kind: "rescue", text: `The ${name} found why: ${answer.why}`, detail: answer.advice, ...of(task), taskId: parent.id });
      if (!answer.again) return stuck(parent, `${answer.why}\n${parent.feedback ?? ""}`);
      await store.setTask(parent.id, {
        state: "ready",
        attempt: parent.attempt + 1,
        note: `The ${name} helped. It is tried again.`,
        feedback: shorten(`The ${name} says: ${answer.advice}\n\nWhat went wrong before:\n${parent.feedback ?? "It didn't finish."}`, 6_000),
      });
    },

    async learn(task, { lessons, drop }) {
      const known = (await store.lessons(null, 40)).map((l) => l.id);
      await store.dropLessons(drop.filter((id) => known.includes(id)));
      for (const { text, department } of lessons) await store.addLesson(text, department, task.id);
      await store.setTask(task.id, { state: "done", note: lessons[0]?.text ?? "Nothing new to learn." });
      for (const { text } of lessons) await store.event({ kind: "learned", text: `Learned: ${text}`, ...of(task) });
    },
  };

  /** The review said no, so there is nothing to test yet. */
  async function skipTest(buildId: number) {
    for (const child of await store.children(buildId))
      if (child.kind === "prove" && child.state === "waiting") await store.setTask(child.id, { state: "skipped", note: "Not needed: the review sent it back." });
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

  const lessonsFor = async (departmentId: string) => (await store.lessons(departmentId)).map((l) => l.text);

  /** Makes the folder an agent works in and the words it is given. */
  async function prepare(task: Task, signal: AbortSignal): Promise<{ prompt: string; rules: Omit<Rules, "tools"> }> {
    const name = folderOf(task);
    const looks = (folder = workspace.folder(name)) => ({ folder, writes: "nothing" as const });
    const openMain = async (build = false) => workspace.open(name, await workspace.refresh(signal), { build, signal });
    switch (task.kind) {
      case "hunt":
        return { prompt: prompts.hunt(String(task.brief.area), await store.problemTitles(), await lessonsFor("prove")), rules: { folder: await openMain(true), writes: "proof", reads: [TRY_SCRIPT] } };
      case "watch":
        return { prompt: prompts.watch(String(task.brief.facts)), rules: looks() };
    }
    const problem: Problem = await store.problem(task.problemId!);
    switch (task.kind) {
      case "define":
        return { prompt: prompts.define(problem, (task.brief.tried as string[] | undefined) ?? [], await lessonsFor("define")), rules: looks(await openMain()) };
      case "design":
      case "plan":
        return { prompt: prompts[task.kind](task, problem, await lessonsFor(task.kind)), rules: looks(await openMain()) };
      case "learn":
        return { prompt: prompts.learn(problem, (await store.story(problem.id)).map((e) => e.text), await store.lessons(null, 40)), rules: looks() };
      case "build": {
        // A second attempt goes on from the first one's files.
        if (!task.baseCommit || !workspace.has(name)) {
          const base = await workspace.refresh(signal);
          const branch = `agency/${problemName(problem.id).toLowerCase()}-t${task.id}`;
          await workspace.open(name, base, { branch, signal });
          await store.setTask(task.id, { baseCommit: base, branch });
        }
        return { prompt: prompts.build(task, problem, await lessonsFor("build")), rules: { folder: workspace.folder(name), writes: "code" } };
      }
    }
    const parent = await store.task(task.parentId!);
    if (task.kind === "rescue") {
      // The Builder's folder, as it was left. Nobody works in it meanwhile.
      const left = parent.kind === "build" && workspace.has(folderOf(parent));
      const diff = left ? await workspace.diff(folderOf(parent), parent.baseCommit!) : "";
      const folder = left ? workspace.folder(folderOf(parent)) : agent(task.agentId).tools.length ? await openMain() : undefined;
      return { prompt: prompts.rescue(parent, problem, diff), rules: looks(folder) };
    }
    if (task.kind === "ship") return { prompt: prompts.ship(parent, problem, await workspace.diff(folderOf(parent), parent.baseCommit!)), rules: looks() };
    if (parent.agentId === task.agentId) throw new Error("Whoever wrote a change can't check it.");
    const folder = await workspace.open(name, task.commit!, { build: task.kind === "prove", signal });
    return task.kind === "review"
      ? { prompt: prompts.review(parent, problem, await workspace.diff(name, parent.baseCommit!)), rules: looks(folder) }
      : { prompt: prompts.prove(parent, problem, await lessonsFor("prove")), rules: { folder, writes: "proof", reads: [TRY_SCRIPT] } };
  }

  return {
    agent,
    folderOf,
    newTask,
    prepare,
    askOwner,
    sendBack,
    stuck,
    finish: (task: Task, answer: unknown, signal: AbortSignal) => (finish[task.kind] as (t: Task, a: unknown, s: AbortSignal) => Promise<void>)(task, answer, signal),

    /** A finished change goes back to the Builder with full tries, because the owner or GitHub wants it different. */
    async again(task: Task, why: string, fresh: boolean, wish?: string) {
      let feedback = why;
      if (fresh) {
        // The next try starts from today's code, with the earlier change to copy from.
        feedback += `\n\nThe earlier change, to do again on the new code:\n${await workspace.diff(folderOf(task), task.baseCommit!)}`;
        await workspace.close(folderOf(task));
      }
      const criteria = (task.brief.criteria as string[] | undefined) ?? [];
      await store.outdateApprovals(task.id);
      await store.setTask(task.id, {
        state: "ready",
        attempt: 1,
        commit: null,
        feedback: shorten(feedback, 20_000),
        note: "Sent back. It is done again.",
        brief: { ...task.brief, helped: [], ...(wish ? { criteria: [...criteria, `The owner asked: ${wish}`] } : {}) },
        ...(fresh ? { baseCommit: null } : {}),
      });
      await store.setProblem(task.problemId!, { status: "fixing" });
      await store.event({ kind: "sent back", text: `Sent back: ${first(why)}`, detail: why, ...of(task) });
    },

    /** Ends a piece of work and everything that belongs to it. */
    async drop(task: Task, note: string) {
      const all = task.problemId ? (await store.tasksFor(task.problemId)).filter((x) => !isOver(x)) : [task];
      for (const x of all) {
        await store.outdateApprovals(x.id);
        await store.setTask(x.id, { state: "failed", note: x.id === task.id ? note : "The work it belongs to was closed." });
        await workspace.close(folderOf(x)).catch(() => {});
      }
      if (task.problemId) await store.setProblem(task.problemId, { status: "closed" });
    },

    /** Only work that went wrong somewhere, or that the owner had something to say about, teaches anything. */
    async learnFrom(task: Task) {
      if (!task.problemId) return;
      const story = await store.story(task.problemId);
      if (!story.some((e) => e.kind === "sent back" || e.kind === "rescue" || (e.kind === "you" && !e.text.startsWith("You approved")))) return;
      await newTask("learn", { title: `Learn from ${problemName(task.problemId)}`, problemId: task.problemId });
    },
  };
}
