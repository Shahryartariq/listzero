/** Made-up work, so the dashboard has something to show on your own machine and in its tests. Never used by the runner. */
import { randomUUID } from "node:crypto";
import { DEPARTMENTS } from "../config/departments";
import { LIMITS } from "../config/limits";
import { run } from "../db/schema";
import { createStore, type Db } from "../db/store";
import { readRoster } from "./roster";

/** The smallest real PNG: one yellow dot. */
const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8dN7rPwAH1ALk1dxJkQAAAABJRU5ErkJggg==", "base64");

export async function addSample(db: Db) {
  const store = createStore(db);
  await store.roster(
    DEPARTMENTS.map(({ id, name, purpose }, position) => ({ id, name, purpose, position })),
    readRoster().map(({ id, name, role, departmentId, model, skills }) => ({ id, name, role, departmentId, model, skills })),
  );
  await store.setRunner({ status: "running", reason: "", dailyLimitUsd: LIMITS.dailyUsd, monthlyLimitUsd: LIMITS.monthlyUsd, agentLimitUsd: LIMITS.agentUsd, taskLimitUsd: LIMITS.taskUsd, canRelease: true });
  await store.event({ kind: "runner", text: "The runner started." });

  // One that is over and live, and one that was closed.
  const old = await store.addProblem({
    title: "Deleting a list hides the tasks that were in it",
    severity: "medium",
    place: "Lists",
    steps: ["Put a task in a list", "Delete the list"],
    expected: "The task is in Inbox",
    actual: "The task is nowhere until the page is opened again",
    status: "fixed",
  });
  const done = await store.addTask({ kind: "build", title: "Tasks of a deleted list move to Inbox at once", brief: { criteria: ["The task shows in Inbox"] }, state: "done", departmentId: "build", agentId: "builder", problemId: old.id, commit: "0f1e2d3c4b5a", note: "It is live, and the site works." });
  await store.addEvidence({ taskId: done.id, kind: "live", title: "Looked at the live site after the change", passed: true, body: "Today (/today) answered 200 in 84 ms" });
  await store.event({ kind: "you", text: `You approved "${done.title}".`, taskId: done.id, problemId: old.id });
  const taste = await store.addProblem({ title: "The Done page could be nicer", severity: "low", place: "Done", steps: ["Open Done"], expected: "It looks nice", actual: "It looks plain", status: "closed" });
  await store.addTask({ kind: "define", title: "Decide about P002", brief: {}, state: "done", departmentId: "define", agentId: "head-of-product", problemId: taste.id, note: "It works as it should, so this is a matter of taste." });
  await store.addLesson("Set the browser's clock before opening the page, or Today shows the real date.", "prove", done.id);
  for (const [days, costUsd] of [[1, 3.1], [2, 4.4], [3, 2.2], [5, 1.3], [6, 4.9]] as const)
    await db.insert(run).values({ id: randomUUID(), taskId: done.id, agentId: days % 2 ? "builder" : "reviewer", model: "claude-sonnet-5-6", skills: [], startedAt: new Date(Date.now() - days * 86_400_000), endedAt: new Date(), result: "done", costUsd });

  const problem = await store.addProblem({
    title: "A task that repeats on the 31st skips short months",
    severity: "high",
    place: "Repeating tasks",
    steps: ["Add \"pay rent every 31st\"", "Finish it on 31 January"],
    expected: "The next one is on 28 February",
    actual: "The next one is on 31 March",
    status: "proven",
  });
  await store.event({ kind: "found", text: `Found P003: ${problem.title}`, problemId: problem.id, agentId: "prover" });
  await store.event({ kind: "handoff", text: "The Prover handed P003 to the Head of Product.", problemId: problem.id, fromDepartment: "prove", toDepartment: "define" });
  const row = { brief: {}, problemId: problem.id };
  await store.addTask({ ...row, kind: "define", title: "Decide about P003", state: "done", departmentId: "define", agentId: "head-of-product", note: "People who pay rent on the 31st would miss a month." });
  await store.addTask({ ...row, kind: "design", title: "Design: Tasks on the 31st", state: "skipped", departmentId: "design", agentId: "head-of-design", note: "Not needed for this fix." });
  await store.addTask({ ...row, kind: "plan", title: "Plan: Tasks on the 31st", state: "done", departmentId: "plan", agentId: "chief-architect", note: "Count from the day the person chose, not from the last one." });
  const build = await store.addTask({
    kind: "build",
    title: "Tasks on the 31st repeat on the last day of shorter months",
    brief: {
      criteria: ["The 31st becomes the last day of a shorter month", "Other repeats stay as they are"], userFacing: true,
      release: {
        title: "Repeat tasks on the 31st on the last day of shorter months",
        changes: "A task for every 31st now also shows up in months with 30 days or fewer.",
        risk: "Repeats that were already moved to a wrong month stay there until they are finished once.",
        undo: "Undo the merge. Dates that were already worked out stay as they are.",
      },
    },
    state: "needs me",
    departmentId: "build",
    agentId: "builder",
    problemId: problem.id,
    branch: "agency/p003-t6",
    commit: "a1b2c3d4e5f6",
    note: "Tasks on the 31st now repeat on the last day of shorter months. Put it on the live site?",
  });
  await store.startRun({ id: randomUUID(), taskId: build.id, agentId: "builder", model: "claude-sonnet-5-6", skills: ["listzero-change"], endedAt: new Date(), result: "done", inputTokens: 40_000, cacheReadTokens: 900_000, outputTokens: 14_000, costUsd: 0.84 });
  await store.event({ kind: "action", text: "The Builder: Running tests", detail: "npx vitest run src/lib/dates.test.ts", taskId: build.id, agentId: "builder" });
  await store.event({ kind: "refused", text: "The Builder was refused: git push is not allowed. The runner keeps the branch, commits and never touches main.", detail: "git push", taskId: build.id, agentId: "builder" });
  await store.addEvidence({ taskId: build.id, kind: "test", title: "The new test fails on the old code", passed: true, body: "1 failed" });
  await store.addEvidence({ taskId: build.id, kind: "test", title: "The same test passes with the fix", passed: true, body: "1 passed" });
  await store.addEvidence({ taskId: build.id, kind: "diff", title: "The change", body: "From a1b2c3d\n+<script>alert(1)</script>" });
  await store.addEvidence({ taskId: build.id, kind: "screenshot", title: "next date is 28 February", image: PICTURE, mime: "image/png" });
  await store.addApproval(build.id, build.commit!, `Put "${build.title}" on the live site?`, []);
  await store.event({ kind: "needs you", text: `"${build.title}" is fixed and proven. It waits for your yes.`, taskId: build.id, problemId: problem.id });
  await store.addTask({ kind: "hunt", title: "Look for problems in search", brief: { area: "Search" }, state: "working", departmentId: "prove", agentId: "prover", note: "Trying it in a real browser." });
  return { store, problem, build };
}
