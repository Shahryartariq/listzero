/** Made-up work, so the dashboard has something to show on your own machine and in its tests. Never used by the runner. */
import { randomUUID } from "node:crypto";
import { DEPARTMENTS } from "../config/departments";
import { LIMITS } from "../config/limits";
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
  await store.setRunner({ status: "running", reason: "", dailyLimitUsd: LIMITS.dailyUsd, monthlyLimitUsd: LIMITS.monthlyUsd });
  await store.event({ kind: "runner", text: "The runner started." });

  const problem = await store.addProblem({
    title: "A task that repeats on the 31st skips short months",
    severity: "high",
    place: "Repeating tasks",
    steps: ["Add \"pay rent every 31st\"", "Finish it on 31 January"],
    expected: "The next one is on 28 February",
    actual: "The next one is on 31 March",
    status: "proven",
  });
  await store.event({ kind: "found", text: `Found P001: ${problem.title}`, problemId: problem.id, agentId: "prover" });
  await store.event({ kind: "handoff", text: "The Prover handed P001 to the Coordinator.", problemId: problem.id, fromDepartment: "prove" });
  const build = await store.addTask({
    kind: "build",
    title: "Tasks on the 31st repeat on the last day of shorter months",
    brief: { criteria: ["The 31st becomes the last day of a shorter month", "Other repeats stay as they are"], userFacing: true },
    state: "needs me",
    departmentId: "build",
    agentId: "builder",
    problemId: problem.id,
    branch: "agency/p001-t1",
    commit: "a1b2c3d4e5f6",
    note: "Tasks on the 31st now repeat on the last day of shorter months. It is proven and waits for your yes.",
  });
  await store.startRun({ id: randomUUID(), taskId: build.id, agentId: "builder", model: "claude-sonnet-5-6", skills: ["listzero-change"], endedAt: new Date(), result: "done", inputTokens: 40_000, cacheReadTokens: 900_000, outputTokens: 14_000, costUsd: 0.84 });
  await store.event({ kind: "action", text: "The Builder: Running tests", detail: "npx vitest run src/lib/dates.test.ts", taskId: build.id, agentId: "builder" });
  await store.event({ kind: "refused", text: "The Builder was refused: git push is not allowed. The runner keeps the branch, commits and never touches main.", detail: "git push", taskId: build.id, agentId: "builder" });
  await store.addEvidence({ taskId: build.id, kind: "test", title: "The new test fails on the old code", passed: true, body: "1 failed" });
  await store.addEvidence({ taskId: build.id, kind: "test", title: "The same test passes with the fix", passed: true, body: "1 passed" });
  await store.addEvidence({ taskId: build.id, kind: "diff", title: "The change", body: "From a1b2c3d\n+<script>alert(1)</script>" });
  await store.addEvidence({ taskId: build.id, kind: "screenshot", title: "next date is 28 February", image: PICTURE, mime: "image/png" });
  await store.addApproval(build.id, build.commit!, `Approve "${build.title}"?`, []);
  await store.event({ kind: "needs you", text: `"${build.title}" is fixed and proven. It waits for your yes.`, taskId: build.id, problemId: problem.id });
  await store.addTask({ kind: "hunt", title: "Look for problems in search", brief: { area: "Search" }, state: "working", departmentId: "prove", agentId: "prover", note: "Trying it in a real browser." });
  return { store, problem, build };
}
