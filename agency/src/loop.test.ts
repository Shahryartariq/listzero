// @vitest-environment node
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { LIMITS, type Limits } from "../config/limits";
import { periodStarts } from "../config/time";
import * as t from "../db/schema";
import type { Db, Store } from "../db/store";
import type { Checks, Hub, Pull } from "./hub";
import { createLoop } from "./loop";
import { readRoster } from "./roster";
import type { Job, Outcome } from "./session";
import type { Look } from "./site";
import { testStore } from "./testing";
import type { Check, Parcel, Workspace } from "./workspace";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const found = { title: "Tasks at midnight vanish", severity: "high" as const, place: "Today", steps: ["Add a task"], expected: "It stays", actual: "It goes", secret: false };

let db: Db;
let store: Store;
let clock: Date;
let jobs: Job[];
let check: Check;
let answers: Record<string, unknown>;
let pictures: number;
let seen: Look;
let checks: Checks;
let pull: Pull;
let calls: string[];
let session: (job: Job) => Promise<Outcome> | undefined;

const PARCEL: Parcel = { tree: "t", parent: "base", message: "m", author: { name: "B", email: "b@agency.invalid", date: "2027-01-01T00:00:00Z" }, files: [] };
/** GitHub, as far as the runner knows it. `calls` keeps what was changed there. */
const hub: Hub = {
  canRelease: true,
  send: async (branch) => (calls.push(`send ${branch}`), "head"),
  open: async (_branch, title, body) => (calls.push(`open ${title} | ${body.split("\n")[0]}`), 7),
  pull: async () => pull,
  same: async () => true,
  merge: async (number, head) => (calls.push(`merge ${number} ${head}`), "merged"),
  close: async (number) => void calls.push(`close ${number}`),
  checks: async () => checks,
  log: async () => "expected 2 to be 3",
  deployed: async () => "success",
  includes: async (commit, earlier) => commit === earlier,
  main: async () => ({ commit: "main", at: new Date("2027-01-01T00:00:00Z") }),
};
const workspace: Workspace = {
  parcel: async () => PARCEL,
  refresh: async () => "base",
  open: async (name) => `/work/${name}`,
  has: () => true,
  folder: (name) => `/work/${name}`,
  close: async () => {},
  proveFix: async () => check,
  diff: async () => "the diff",
  proof: async () => Array.from({ length: pictures }, () => ({ title: "it works", mime: "image/png", bytes: PNG })),
};

const makeLoop = (limits: Partial<Limits> = {}, token = true) =>
  createLoop({
    store,
    workspace,
    hub: { ...hub, canRelease: token },
    site: { address: "https://site.test", look: async () => seen },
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
  calls = [];
  seen = { commit: "main", troubles: [], seen: ["Today answered 200"] };
  checks = { waiting: [], failed: [] };
  pull = { number: 7, state: "open", head: "head", mergeable: true, mergeCommit: null };
  check = { passed: true, why: "", evidence: [{ kind: "test", title: "Fails before", passed: true, body: "x" }], commit: "abc", files: ["src/today.ts"] };
  answers = {
    hunt: { problem: found, tried: ["Adding"] },
    define: { fix: true, why: "People lose tasks.", title: "Tasks at midnight stay in Today", criteria: ["A task at 00:00 shows"], severity: "high", userFacing: true, secret: false, look: false, tricky: false },
    design: { notes: ["Use the small button"], criteria: ["The button says Undo"] },
    plan: { approach: "Compare days, not times.", files: ["src/today.ts"], tests: ["00:00 is today"], careful: [] },
    build: { summary: "Midnight now counts as today.", testFiles: ["src/today.test.ts"] },
    review: { approved: true, summary: "Sound.", findings: [] },
    prove: { proven: true, summary: "The task stays.", checks: [{ what: "Midnight", passed: true }] },
    ship: { title: "Keep midnight tasks in Today", changes: "They stay.", risk: "Little.", undo: "Undo the merge." },
    rescue: { again: true, advice: "Change dayOf, not isToday.", why: "The wrong function was changed." },
    learn: { lessons: [{ text: "Compare days with dayOf.", department: "build" }], drop: [] },
    watch: { problem: null, why: "A download failed." },
  };
});

describe("the loop", () => {
  const untilAsked = async (loop: Loop) => {
    for (let i = 0; i < 20 && !(await db.select().from(t.approval)).some((a) => a.status === "pending"); i++) await round(loop);
  };
  /** GitHub is asked every 20 seconds. */
  const later = async (loop: Loop, times = 1, seconds = 21) => {
    for (let i = 0; i < times; i++) {
      clock = new Date(clock.getTime() + seconds * 1000);
      await round(loop);
    }
  };

  it("takes a problem from found to live, and leaves out the steps it doesn't need", async () => {
    const loop = makeLoop();
    await loop.open();
    await untilAsked(loop);

    expect(jobs.map((j) => j.agent.id)).toEqual(["prover", "head-of-product", "builder", "reviewer", "prover", "release-manager"]);
    expect([...(await only("design")), ...(await only("plan"))].map((x) => x.state)).toEqual(["skipped", "skipped"]);
    const [build] = await only("build");
    expect(build).toMatchObject({ state: "needs me", commit: "abc", branch: "agency/p001-t5" });
    expect(await store.problem(1)).toMatchObject({ status: "proven" });
    expect(await db.select().from(t.approval)).toMatchObject([{ status: "pending", commit: "abc", taskId: build!.id }]);
    expect((await db.select().from(t.evidence).where(eq(t.evidence.taskId, build!.id))).map((e) => e.kind).sort()).toEqual(["check", "review", "screenshot", "test"]);
    expect(await events("handoff")).toHaveLength(5);
    // Nothing reaches GitHub before the owner's yes.
    await later(loop, 3);
    expect(calls).toEqual([]);

    answers.hunt = { problem: null, tried: [] };
    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    await later(loop);
    expect(calls).toEqual(["send agency/p001-t5", "open Keep midnight tasks in Today | They stay."]);
    checks = { waiting: ["Browser tests"], failed: [] };
    await later(loop, 2);
    expect(calls).toHaveLength(2);
    checks = { waiting: [], failed: [] };
    await later(loop);
    expect(calls.at(-1)).toBe("merge 7 head");
    // The site still shows the old version.
    await later(loop);
    expect(await store.task(build!.id)).toMatchObject({ state: "in review" });
    seen.commit = "merged";
    await later(loop);
    expect(await store.task(build!.id)).toMatchObject({ state: "done", note: "It is live, and the site works." });
    expect(await store.problem(1)).toMatchObject({ status: "fixed" });
    expect((await db.select().from(t.evidence)).at(-1)).toMatchObject({ kind: "live", passed: true });
    // It went smoothly, so there is nothing to learn and nothing is spent on it.
    expect(await only("learn")).toEqual([]);
  });

  it("asks Design and Plan when the work needs them, and tells the Builder what they decided", async () => {
    answers.define = { ...(answers.define as object), look: true, tricky: true };
    const loop = makeLoop();
    await loop.open();
    await round(loop, 5);
    expect(jobs.map((j) => j.kind)).toEqual(["hunt", "define", "design", "plan", "build"]);
    expect(jobs[3]!.prompt).toContain("Use the small button");
    for (const words of ["Use the small button", "The button says Undo", "Compare days, not times."]) expect(jobs[4]!.prompt).toContain(words);
  });

  it("without a GitHub token only records the yes", async () => {
    const loop = makeLoop({}, false);
    await loop.open();
    await untilAsked(loop);
    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    await later(loop, 2);
    expect(calls).toEqual([]);
    expect((await only("build"))[0]).toMatchObject({ state: "done" });
  });

  it("keeps what was found out of the pull request when it is a weakness", async () => {
    answers.hunt = { problem: { ...found, secret: true }, tried: [] };
    const loop = makeLoop();
    await loop.open();
    await untilAsked(loop);
    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    await later(loop);
    expect(calls[1]).toBe("open Keep midnight tasks in Today | Approved by the owner.");
  });

  it("does it again when GitHub's checks fail, and asks again for the new version", async () => {
    const loop = makeLoop();
    await loop.open();
    await untilAsked(loop);
    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    answers.hunt = { problem: null, tried: [] };
    checks = { waiting: [], failed: [{ id: 1, name: "Browser tests", about: "1 failed" }] };
    await later(loop, 2);
    expect(calls.at(-1)).toBe("close 7");
    expect((await only("build"))[0]).toMatchObject({ attempt: 1 });
    await untilAsked(loop);
    const redo = jobs.filter((j) => j.kind === "build").at(-1)!;
    expect(redo.prompt).toContain("expected 2 to be 3");
    expect((await db.select().from(t.approval)).map((a) => a.status)).toEqual(["approved", "pending"]);
    expect(calls.some((c) => c.startsWith("merge"))).toBe(false);
  });

  it("does not merge while paused", async () => {
    const loop = makeLoop();
    await loop.open();
    await untilAsked(loop);
    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    await later(loop);
    await tell({ kind: "pause" });
    await later(loop, 3);
    expect(calls.some((c) => c.startsWith("merge"))).toBe(false);
    await tell({ kind: "resume" });
    await later(loop);
    expect(calls.at(-1)).toBe("merge 7 head");
  });

  it("tells the owner when the host never put the merge live, and finishes by itself once it is", async () => {
    const loop = makeLoop();
    await loop.open();
    await untilAsked(loop);
    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    await later(loop, 2);
    await later(loop, 1, 16 * 60);
    expect((await only("build"))[0]).toMatchObject({ state: "needs me", note: expect.stringContaining("still the old one") });
    seen.commit = "merged";
    await later(loop);
    expect((await only("build"))[0]).toMatchObject({ state: "done" });
  });

  it("says so when the site breaks after a release, but not for one hiccup", async () => {
    const loop = makeLoop();
    await loop.open();
    await untilAsked(loop);
    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    await later(loop, 2);
    seen = { commit: "merged", troubles: ["Today answers 500 instead of opening."], seen: [] };
    await later(loop, 2);
    expect((await only("build"))[0]).toMatchObject({ state: "in review" });
    await later(loop);
    expect((await only("build"))[0]).toMatchObject({ state: "needs me", note: expect.stringContaining("Instant Rollback") });
  });

  it("starts over when the owner wants it different, and the wish becomes something to check", async () => {
    const loop = makeLoop();
    await loop.open();
    await untilAsked(loop);
    await tell({ kind: "change", approvalId: 1, commit: "abc", reason: "Keep the old order" });
    await round(loop);
    expect(jobs.at(-1)).toMatchObject({ kind: "build", prompt: expect.stringContaining("The owner asked: Keep the old order") });
    await untilAsked(loop);
    expect((await db.select().from(t.approval)).map((a) => a.status)).toEqual(["rejected", "pending"]);
  });

  it("learns from a no, and tells the next one", async () => {
    const loop = makeLoop();
    await loop.open();
    await untilAsked(loop);
    await tell({ kind: "reject", approvalId: 1, commit: "abc", reason: "I like it as it is" });
    await round(loop, 1);
    expect(jobs.at(-1)).toMatchObject({ kind: "learn", prompt: expect.stringContaining("I like it as it is") });
    expect(await store.problem(1)).toMatchObject({ status: "closed" });
    await round(loop, 3);
    expect(jobs.filter((j) => j.kind === "build").at(-1)!.prompt).toContain("Compare days with dayOf.");
  });

  it("gives the reviewer and the Prover nothing they could change the app with", async () => {
    const loop = makeLoop();
    await loop.open();
    await round(loop, 5);
    expect(jobs.map((j) => [j.kind, j.rules.writes])).toEqual([["hunt", "proof"], ["define", "nothing"], ["build", "code"], ["review", "nothing"], ["prove", "proof"]]);
    expect(new Set(jobs.map((j) => j.rules.folder)).size).toBe(5);
  });

  it("sends a refused fix back with the reasons, then asks the lead, the Coordinator and the owner", async () => {
    answers.review = { approved: false, summary: "It loses the note.", findings: [{ file: "src/today.ts", line: 4, text: "Drops note" }] };
    const loop = makeLoop({ agentUsd: 5 });
    await loop.open();
    await round(loop, 5);
    expect(jobs.at(-1)!.prompt).toContain("It loses the note.");
    for (let i = 0; i < 20 && (await only("build"))[0]!.state !== "needs me"; i++) await round(loop);
    expect(jobs.map((j) => j.agent.id).slice(2)).toEqual([..."123"].flatMap(() => ["builder", "reviewer"]).concat("head-of-engineering", "builder", "reviewer", "coordinator", "builder", "reviewer"));
    expect(jobs.filter((j) => j.kind === "build").at(-1)!.prompt).toContain("Change dayOf, not isToday.");
    const [build] = await only("build");
    expect(build).toMatchObject({ state: "needs me", attempt: 5 });
    expect(await db.select().from(t.approval)).toEqual([]);
    expect((await only("prove")).every((p) => p.state === "skipped")).toBe(true);

    await tell({ kind: "dismiss", taskId: build!.id });
    await loop.tick();
    expect((await only("build"))[0]).toMatchObject({ state: "failed" });
    await loop.settle();
  });

  it("goes straight on to the next one up when a lead says another try won't help", async () => {
    answers.review = { approved: false, summary: "No.", findings: [] };
    answers.rescue = { again: false, advice: "", why: "The two criteria contradict each other." };
    const loop = makeLoop();
    await loop.open();
    for (let i = 0; i < 20 && (await only("build"))[0]?.state !== "needs me"; i++) await round(loop);
    expect((await only("rescue")).map((r) => r.agentId)).toEqual(["head-of-engineering", "coordinator"]);
    expect((await only("build"))[0]).toMatchObject({ attempt: 3, note: expect.stringContaining("contradict") });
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

  it("says why it changes sign-in code or the database, and takes no yes that leaves that out", async () => {
    check.files = ["server/auth.ts", "drizzle/0009_x.sql", "src/a.ts"];
    const loop = makeLoop();
    await loop.open();
    await untilAsked(loop);
    expect((await db.select().from(t.approval))[0]!.reasons).toEqual(["Changes the database", "Changes sign-in or access"]);
    await tell({ kind: "approve", approvalId: 1, commit: "abc" });
    await later(loop, 2);
    expect(calls).toEqual([]);
    await tell({ kind: "approve", approvalId: 1, commit: "abc", reason: "Changes the database, Changes sign-in or access" });
    await later(loop);
    expect(calls).toHaveLength(2);
  });

  it("puts a broken live site in front of the owner once, and takes it away when it is well", async () => {
    answers.hunt = { problem: null, tried: [] };
    seen.troubles = ["The API doesn't answer."];
    const loop = makeLoop();
    await loop.open();
    await round(loop);
    expect(await only("watch")).toEqual([]);
    await later(loop, 1, 61);
    await later(loop, 1, 3_601);
    expect(await only("watch")).toMatchObject([{ state: "needs me", note: expect.stringContaining("The API doesn't answer.") }]);
    seen.troubles = [];
    await later(loop, 1, 3_601);
    expect(await only("watch")).toMatchObject([{ state: "done" }]);
  });

  it("asks the Head of Operations about a check that failed on main, once for each version", async () => {
    answers.hunt = { problem: null, tried: [] };
    checks = { waiting: [], failed: [{ id: 1, name: "Browser tests", about: "1 failed" }] };
    const loop = makeLoop();
    await loop.open();
    await later(loop, 2, 3_601);
    expect(jobs.filter((j) => j.kind === "watch")).toMatchObject([{ agent: { id: "head-of-operations" }, prompt: expect.stringContaining("expected 2 to be 3") }]);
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
    await round(loop, 6);
    await tell({ kind: "approve", approvalId: 1, commit: "older" });
    await loop.tick();
    expect((await only("build"))[0]).toMatchObject({ state: "needs me" });
    await store.setTask(5, { commit: "newer" });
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

  it("lets one agent rest when its own share of the day is used, and the others go on", async () => {
    const loop = makeLoop({ agentUsd: 0.1 });
    await loop.open();
    await round(loop, 7);
    // The Prover's search used some of it, and what is left isn't enough for another run.
    expect(jobs.map((j) => j.agent.id)).toEqual(["prover", "head-of-product", "builder", "reviewer"]);
    expect((await store.runner())!.reason).toBe("The Prover used today's $0.1 for one agent. The rest waits until tomorrow.");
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
