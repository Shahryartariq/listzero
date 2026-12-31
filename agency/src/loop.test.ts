// @vitest-environment node
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { LIMITS, type Limits } from "../config/limits";
import { periodStarts } from "../config/time";
import * as t from "../db/schema";
import type { Db, Store } from "../db/store";
import { createLoop } from "./loop";
import { readRoster } from "./roster";
import type { Job, Outcome } from "./session";
import { testStore } from "./testing";
import type { Check, Workspace } from "./workspace";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const found = { title: "Tasks at midnight vanish", severity: "high" as const, place: "Today", steps: ["Add a task"], expected: "It stays", actual: "It goes", secret: false };

let db: Db;
let store: Store;
let clock: Date;
let jobs: Job[];
let check: Check;
let answers: Record<string, unknown>;
let pictures: number;
let session: (job: Job) => Promise<Outcome> | undefined;

const workspace: Workspace = {
  refresh: async () => "base",
  open: async (name) => `/work/${name}`,
  has: () => true,
  folder: (name) => `/work/${name}`,
  close: async () => {},
  proveFix: async () => check,
  diff: async () => "the diff",
  proof: async () => Array.from({ length: pictures }, () => ({ title: "it works", mime: "image/png", bytes: PNG })),
};

const makeLoop = (limits: Partial<Limits> = {}) =>
  createLoop({
    store,
    workspace,
    limits: { ...LIMITS, ...limits },
    agents: readRoster(),
    now: () => clock,
    start: async (job) => {
      jobs.push(job);
      job.onUsage(job.agent.model, { input: 0, cacheRead: 0, cacheWrite: 0, cacheWriteHour: 0, output: 1_000 });
      return (await session(job)) ?? { ok: true, answer: answers[job.kind] };
    },
  });
type Loop = ReturnType<typeof makeLoop>;

const round = async (loop: Loop, times = 1) => {
  for (let i = 0; i < times; i++) {
    await loop.tick();
    await loop.settle();
  }
};
const tell = (values: typeof t.command.$inferInsert) => db.insert(t.command).values(values);
const tasks = () => db.select().from(t.task).orderBy(t.task.id);
const only = async (kind: t.TaskKind) => (await tasks()).filter((x) => x.kind === kind);
const events = async (kind: string) => (await db.select().from(t.event).where(eq(t.event.kind, kind)).orderBy(t.event.id)).map((e) => e.text);

beforeEach(async () => {
  clock = new Date("2027-01-01T10:00:00Z");
  ({ db, store } = await testStore(() => clock));
  jobs = [];
  pictures = 1;
  session = () => undefined;
  check = { passed: true, why: "", evidence: [{ kind: "test", title: "Fails before", passed: true, body: "x" }], commit: "abc", files: ["src/today.ts"] };
  answers = {
    hunt: { problem: found, tried: ["Adding"] },
    triage: { fix: true, why: "People lose tasks.", title: "Tasks at midnight stay in Today", criteria: ["A task at 00:00 shows"], severity: "high", userFacing: true, secret: false },
    build: { summary: "Midnight now counts as today.", testFiles: ["src/today.test.ts"] },
    review: { approved: true, summary: "Sound.", findings: [] },
    prove: { proven: true, summary: "The task stays.", checks: [{ what: "Midnight", passed: true }] },
  };
});

describe("the loop", () => {
  it("takes a problem from found to proven, then waits for the owner", async () => {
    const loop = makeLoop();
    await loop.open();
    await round(loop, 5);

    expect(jobs.map((j) => j.agent.id)).toEqual(["prover", "coordinator", "builder", "reviewer", "prover"]);
    const [build] = await only("build");
    expect(build).toMatchObject({ state: "needs me", commit: "abc", branch: "agency/p001-t3" });
    expect(await store.problem(1)).toMatchObject({ status: "proven" });
    expect(await db.select().from(t.approval)).toMatchObject([{ status: "pending", commit: "abc", taskId: build!.id }]);
    expect((await db.select().from(t.evidence).where(eq(t.evidence.taskId, build!.id))).map((e) => e.kind).sort()).toEqual(["check", "review", "screenshot", "test"]);
    expect(await events("handoff")).toHaveLength(4);

    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    await round(loop);
    expect(await store.task(build!.id)).toMatchObject({ state: "done" });
  });

  it("gives the reviewer and the Prover nothing they could change the app with", async () => {
    const loop = makeLoop();
    await loop.open();
    await round(loop, 5);
    expect(jobs.map((j) => [j.kind, j.rules.writes])).toEqual([["hunt", "proof"], ["triage", "nothing"], ["build", "code"], ["review", "nothing"], ["prove", "proof"]]);
    expect(new Set(jobs.map((j) => j.rules.folder)).size).toBe(5);
  });

  it("sends a refused fix back with the reasons, and asks the owner after three tries", async () => {
    answers.review = { approved: false, summary: "It loses the note.", findings: [{ file: "src/today.ts", line: 4, text: "Drops note" }] };
    const loop = makeLoop();
    await loop.open();
    await round(loop, 5);
    expect(jobs.at(-1)!.prompt).toContain("It loses the note.");
    await round(loop, 6);
    expect((await only("build"))[0]).toMatchObject({ state: "needs me", attempt: 3 });
    expect((await store.children(3)).every((p) => p.state === "done")).toBe(true);
    expect(await db.select().from(t.approval)).toEqual([]);

    await tell({ kind: "dismiss", taskId: 3 });
    await loop.tick();
    expect((await only("build"))[0]).toMatchObject({ state: "failed" });
    await loop.settle();
  });

  it("doesn't take an agent's word: the runner's own check decides", async () => {
    check = { ...check, passed: false, why: "The new test passes without the fix, so it doesn't show the problem.", commit: undefined };
    const loop = makeLoop();
    await loop.open();
    await round(loop, 3);
    expect((await only("build"))[0]).toMatchObject({ state: "ready", attempt: 2 });
    expect(await only("review")).toEqual([]);
  });

  it("doesn't believe a visible fix without a picture", async () => {
    const loop = makeLoop();
    await loop.open();
    await round(loop, 4);
    pictures = 0;
    await round(loop);
    expect(await db.select().from(t.approval)).toEqual([]);
    expect((await only("prove"))[0]).toMatchObject({ state: "ready", attempt: 2 });
  });

  it("waits after a search that found nothing, so a quiet day is cheap", async () => {
    answers.hunt = { problem: null, tried: ["Everything"] };
    const loop = makeLoop();
    await loop.open();
    await round(loop, 4);
    expect(jobs).toHaveLength(1);
    clock = new Date(clock.getTime() + 6.1 * 3_600_000);
    await round(loop);
    expect(jobs).toHaveLength(2);
    expect(jobs[1]!.prompt).not.toBe(jobs[0]!.prompt);
  });

  it("says why it changes sign-in code or the database", async () => {
    check.files = ["server/auth.ts", "drizzle/0009_x.sql", "src/a.ts"];
    const loop = makeLoop();
    await loop.open();
    await round(loop, 5);
    expect((await db.select().from(t.approval))[0]!.reasons).toEqual(["Changes the database", "Changes sign-in or access"]);
  });
});

describe("the owner's controls", () => {
  const untilStopped = (job: Job) => new Promise<Outcome>((done) => job.signal.addEventListener("abort", () => done({ ok: false, why: "stopped" })));

  it("pause interrupts what is running, starts nothing, and survives a restart", async () => {
    session = untilStopped;
    const loop = makeLoop();
    await loop.open();
    await loop.tick();
    expect(loop.running.size).toBe(1);
    await tell({ kind: "pause" });
    await loop.tick();
    expect(loop.running.size).toBe(0);
    expect((await tasks())[0]).toMatchObject({ state: "ready", attempt: 1 });

    const again = makeLoop();
    await again.open();
    await again.tick();
    expect(again.running.size).toBe(0);
    expect(await store.runner()).toMatchObject({ status: "paused", reason: "You paused it." });

    session = () => undefined;
    await tell({ kind: "resume" });
    await round(again);
    expect((await tasks())[0]).toMatchObject({ state: "done" });
  });

  it("stop ends everything and the runner itself", async () => {
    session = untilStopped;
    const loop = makeLoop();
    await loop.open();
    await loop.tick();
    await tell({ kind: "stop" });
    expect(await loop.tick()).toBe(false);
    expect(loop.running.size).toBe(0);
    expect(await store.runner()).toMatchObject({ status: "stopped" });
  });

  it("an approval counts only for the commit the owner saw", async () => {
    const loop = makeLoop();
    await loop.open();
    await round(loop, 5);
    await tell({ kind: "approve", approvalId: 1, commit: "older" });
    await loop.tick();
    expect((await only("build"))[0]).toMatchObject({ state: "needs me" });
    await store.setTask(3, { commit: "newer" });
    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    await loop.tick();
    expect((await only("build"))[0]).toMatchObject({ state: "needs me" });
    expect((await store.approval(1))!.status).toBe("pending");
    await loop.settle();
  });
});

describe("limits", () => {
  it("never lets a run spend more than is left, and pauses when the day's money is used", async () => {
    session = async (job) => {
      job.onUsage("claude-opus-5-6", { input: 0, cacheRead: 0, cacheWrite: 0, cacheWriteHour: 0, output: 45_000 });
      return undefined as never;
    };
    const loop = makeLoop({ dailyUsd: 1, runUsd: 1.5 });
    await loop.open();
    await loop.tick();
    expect(jobs).toHaveLength(0);
    await loop.settle();
    expect(jobs[0]!.maxUsd).toBeLessThanOrEqual(1);
    await round(loop, 3);
    expect(jobs).toHaveLength(1);
    expect((await store.runner())!.reason).toBe("Today's $1 is nearly used, so nothing new is started.");

    await store.setRun((await db.select().from(t.run))[0]!.id, { costUsd: 1 });
    await round(loop);
    expect(await store.runner()).toMatchObject({ status: "paused", pausedByOwner: false });
    expect(await events("needs you")).toHaveLength(1);

    clock = new Date("2027-01-02T00:00:01Z");
    await round(loop);
    expect((await store.runner())!.status).toBe("running");
  });

  it("asks the owner when one task has used its share", async () => {
    const loop = makeLoop({ taskUsd: 0.05 });
    await loop.open();
    await round(loop, 6);
    expect((await tasks()).some((x) => x.state === "needs me" && /has used its/.test(x.note))).toBe(true);
  });

  it("runs no more agents at once than allowed", async () => {
    const loop = makeLoop({ agents: 2 });
    await loop.open();
    for (let i = 0; i < 4; i++) await store.addTask({ kind: "hunt", title: "x", brief: { area: "Today" }, state: "ready", agentId: "prover" });
    let most = 0;
    session = async () => {
      most = Math.max(most, loop.running.size);
      return undefined as never;
    };
    await round(loop, 2);
    expect(most).toBe(2);
  });

  it("stops an agent that has been silent for 30 minutes, and tries again", async () => {
    session = (job) => new Promise<Outcome>((done) => job.signal.addEventListener("abort", () => done({ ok: false, why: "stopped" })));
    const loop = makeLoop();
    await loop.open();
    await loop.tick();
    while (!jobs.length) await new Promise((r) => setTimeout(r, 5));
    clock = new Date(clock.getTime() + 31 * 60_000);
    session = () => undefined;
    await loop.tick();
    await loop.settle();
    expect((await tasks())[0]).toMatchObject({ attempt: 2 });
  });

  it("starts nothing new while five things wait for the owner", async () => {
    const loop = makeLoop();
    await loop.open();
    for (let i = 0; i < 5; i++) await store.addTask({ kind: "build", title: "x", brief: {}, state: "needs me", agentId: "builder" });
    await round(loop, 2);
    expect(jobs).toEqual([]);
    expect((await store.runner())!.reason).toBe("5 things wait for you, so nothing new is started.");
  });
});

it("knows when the owner's day and month begin", () => {
  const { day, month } = periodStarts(new Date("2026-12-31T22:00:00Z"), "Asia/Karachi");
  expect(day.toISOString()).toBe("2026-12-31T19:00:00.000Z");
  expect(month.toISOString()).toBe("2026-12-31T19:00:00.000Z");
});
