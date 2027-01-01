// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as t from "../agency/db/schema";
import type { Db } from "../agency/db/store";
import { addSample } from "../agency/src/sample";
import { testStore } from "../agency/src/testing";
import type { Money, ProblemLine, ProofLine, Snapshot, TaskDetail } from "../src/manager/types";
import type { ManagerDb } from "./manager-data";
import { browser, linkFor, SITE, testApp } from "./testing";

const OWNER = "owner@example.com";
const PASSWORD = "correct horse battery staple";
let site: Awaited<ReturnType<typeof testApp>>;
let manager: Db;
/** The made-up fix that waits for the owner, and its approval. */
let fix: number;
let owner: ReturnType<typeof browser>;
let stranger: ReturnType<typeof browser>;

async function signUp(email: string) {
  const b = browser(site.app);
  await b.post("/api/auth/sign-up/email", { name: "Sam", email, password: PASSWORD });
  await b.visit(linkFor(site.outbox, email));
  await b.post("/api/auth/sign-in/email", { email, password: PASSWORD });
  return b;
}
const sessions = (method: string, email = OWNER) =>
  site.db.execute(sql`update session set sign_in_method = ${method}, created_at = now() where user_id = (select id from "user" where email = ${email})`);

beforeAll(async () => {
  const files = mkdtempSync(join(tmpdir(), "manager-"));
  mkdirSync(join(files, "assets"));
  for (const [name, text] of Object.entries({ "login.html": "sign in here", "manager.html": "the private page", "assets/login-1.js": "login", "assets/manager-1.js": "private code", "secret.txt": "no" })) writeFileSync(join(files, name), text);
  ({ db: manager } = await testStore());
  fix = (await addSample(manager)).build.id;
  // From here on with the rights the live site has, and no more.
  await manager.execute(sql`set role agency_web`);
  site = await testApp({ MANAGER_DATABASE_URL: "pglite://manager", MANAGER_OWNER_EMAIL: OWNER }, { manager: { db: manager as unknown as ManagerDb, files, streamMs: 50 } });
  owner = await signUp(OWNER);
  stranger = await signUp("someone@example.com");
});
afterAll(() => site.close());

const PRIVATE = ["/manager", "/manager/board", "/manager/problems", "/manager/evidence", "/manager/approvals", "/manager/budget", "/manager/activity"];
const API = ["state", "stream", "events", "task?id=1", "evidence?id=1", "problems", "proof", "money"];

describe("who may open Mission Control", () => {
  it("sends a visitor to sign in, for every page, and gives them no data and none of its code", async () => {
    const visitor = browser(site.app);
    for (const path of PRIVATE) {
      const response = await visitor.get(path);
      expect(response.status, path).toBe(302);
      expect(response.location).toBe("/manager/login");
    }
    for (const name of API) expect((await visitor.get(`/api/manager/${name}`)).status, name).toBe(401);
    expect((await visitor.post("/api/manager/command", { kind: "pause" })).status).toBe(401);
    expect((await visitor.get("/manager/assets/manager-1.js")).status).toBe(404);
    expect((await visitor.get("/manager/login")).status).toBe(200);
    expect((await visitor.get("/manager/assets/login-1.js")).status).toBe(200);
  });

  it("doesn't exist for any other account, however it signed in", async () => {
    await sessions("passkey", "someone@example.com");
    for (const path of PRIVATE) expect((await stranger.get(path)).status).toBe(404);
    for (const name of API) expect((await stranger.get(`/api/manager/${name}`)).status, name).toBe(404);
    expect((await stranger.post("/api/manager/command", { kind: "pause" })).status).toBe(404);
  });

  it("asks the owner for a second factor: a password or Google alone isn't enough", async () => {
    for (const method of ["password", "google", "other"]) {
      await sessions(method);
      expect((await owner.get("/manager")).status, method).toBe(302);
      for (const name of API) expect((await owner.get(`/api/manager/${name}`)).status, `${method} ${name}`).toBe(401);
    }
    for (const method of ["passkey", "two-factor"]) {
      await sessions(method);
      expect((await owner.get("/manager")).text, method).toBe("the private page");
    }
  });

  it("asks again after 12 hours", async () => {
    await sessions("passkey");
    await site.db.execute(sql`update session set created_at = now() - interval '13 hours' where user_id = (select id from "user" where email = ${OWNER})`);
    expect((await owner.get("/manager")).status).toBe(302);
    expect((await owner.get("/api/manager/state")).status).toBe(401);
    await sessions("passkey");
  });

  it("doesn't exist at all where it isn't set up", async () => {
    const plain = await testApp();
    const visitor = browser(plain.app);
    for (const path of ["/manager", "/manager/login", "/api/manager/state"]) expect((await visitor.get(path)).status, path).toBe(404);
    plain.close();
  });

  it("is never indexed or kept by anything in between", async () => {
    for (const path of ["/manager", "/manager/login", "/api/manager/state"]) {
      const { headers } = await owner.get(path);
      expect(headers.get("x-robots-tag"), path).toContain("noindex");
    }
    expect((await owner.get("/api/manager/state")).headers.get("cache-control")).toBe("no-store");
  });

  it("gives out only its own built files", async () => {
    for (const path of ["/manager/secret.txt", "/manager/manager.html", "/manager/assets/..%2fmanager.html", "/manager/assets/%2e%2e/secret.txt", "/manager/x"]) expect((await owner.get(path)).status, path).toBe(404);
  });
});

describe("a stolen ordinary session", () => {
  it("can't add or remove a second factor once the owner has one", async () => {
    await sessions("password");
    expect((await owner.post("/api/auth/two-factor/enable", { password: PASSWORD })).status).toBe(200);
    await site.db.execute(sql`update "user" set two_factor_enabled = true where email = ${OWNER}`);
    for (const path of ["two-factor/disable", "two-factor/enable", "two-factor/generate-backup-codes", "passkey/delete-passkey", "passkey/verify-registration"])
      expect((await owner.post(`/api/auth/${path}`, { password: PASSWORD, id: "x" })).data, path).toMatchObject({ code: "SECOND_FACTOR_NEEDED" });
    expect((await owner.get("/api/auth/passkey/generate-register-options")).status).toBe(403);
    await sessions("two-factor");
    expect((await owner.get("/api/auth/passkey/generate-register-options")).status).toBe(200);
  });

  it("leaves everyone else's account as it was", async () => {
    await sessions("password", "someone@example.com");
    expect((await stranger.get("/api/auth/passkey/generate-register-options")).status).toBe(200);
  });
});

describe("what the page gets", () => {
  it("shows departments, tasks, money and what needs the owner", async () => {
    const { data } = (await owner.get("/api/manager/state")) as unknown as { data: Snapshot };
    expect(data.departments.map((d) => d.name)).toEqual(["Define", "Design", "Plan", "Build", "Prove", "Ship", "Improve"]);
    expect(data.tasks.filter((x) => !["done", "skipped"].includes(x.state)).map((x) => x.state).sort()).toEqual(["needs me", "working"]);
    expect(data.lessons).toHaveLength(1);
    expect(data.tasks.find((x) => x.approval)!.approval).toMatchObject({ commit: "a1b2c3d4e5f6" });
    expect(data.money).toMatchObject({ today: 0.84, dailyLimit: 5 });
    expect(data.events.some((e) => e.kind === "action")).toBe(false);
  });

  it("gives one task with its proof, and evidence only as a picture or plain text", async () => {
    const { data } = (await owner.get(`/api/manager/task?id=${fix}`)) as unknown as { data: TaskDetail };
    expect(data.problem).toMatchObject({ id: 3, severity: "high" });
    expect(data.release!.risk).toContain("wrong month");
    const diff = await owner.get(`/api/manager/evidence?id=${data.evidence.find((e) => e.kind === "diff")!.id}`);
    expect(diff.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(diff.headers.get("x-content-type-options")).toBe("nosniff");
    const picture = await owner.get(`/api/manager/evidence?id=${data.evidence.find((e) => e.picture)!.id}`);
    expect(picture.headers.get("content-type")).toBe("image/png");
    expect((await owner.get("/api/manager/task?id=99")).status).toBe(404);
  });

  it("lists problems with their fix, proof by kind, and what was spent", async () => {
    const { data: problems } = (await owner.get("/api/manager/problems")) as unknown as { data: ProblemLine[] };
    expect(problems.map((p) => [p.id, p.status, p.fix?.kind])).toEqual([[3, "proven", "build"], [2, "closed", "define"], [1, "fixed", "build"]]);
    const { data: pictures } = (await owner.get("/api/manager/proof?kind=pictures")) as unknown as { data: ProofLine[] };
    expect(pictures).toMatchObject([{ picture: true, taskId: fix }]);
    expect((await owner.get(`/api/manager/proof?before=${pictures[0]!.id}&kind=changes`)).data).toHaveLength(1);
    const { data: money } = (await owner.get("/api/manager/money")) as unknown as { data: Money };
    expect(money.days).toHaveLength(14);
    expect(money.days.at(-1)!.usd).toBeCloseTo(0.84);
    expect(money.work.find((w) => w.problemId === 3)!.usd).toBeCloseTo(0.84);
    expect(money.limits).toMatchObject({ daily: 5, agent: 3 });
  });

  it("streams the same thing live, and stops when the month's hours are used", async () => {
    const live = await owner.get("/api/manager/stream");
    expect(live.headers.get("content-type")).toContain("text/event-stream");
    expect(live.text).toContain('"departments"');
    const [use] = await manager.select().from(t.streamUse);
    expect(use!.seconds).toBeGreaterThan(0);
    await manager.update(t.streamUse).set({ seconds: 41 * 3_600 });
    expect((await owner.get("/api/manager/stream")).status).toBe(429);
  });

  it("gives the log page by page, with each step only when asked", async () => {
    const { data: short } = (await owner.get("/api/manager/events")) as unknown as { data: { kind: string }[] };
    const { data: full } = (await owner.get("/api/manager/events?steps=1")) as unknown as { data: { id: number }[] };
    expect(full.length).toBe(short.length + 1);
    expect((await owner.get(`/api/manager/events?steps=1&before=${full.at(-1)!.id}`)).data).toEqual([]);
  });
});

describe("commands", () => {
  const send = (body: unknown, headers?: Record<string, string>) => owner.post("/api/manager/command", body, headers);
  const saved = () => manager.select().from(t.command).orderBy(t.command.id);

  it("saves what the owner asked for, and nothing it doesn't know", async () => {
    expect((await send({ kind: "pause", taskId: 1, handledAt: "now", reason: "x" })).status).toBe(200);
    expect(await saved()).toMatchObject([{ kind: "pause", taskId: null, reason: null, handledAt: null }]);
    for (const bad of [{ kind: "run", command: "ls" }, { kind: "approve" }, { kind: "approve", approvalId: 1 }, { kind: "approve", approvalId: 1, commit: "x; ls" }, { kind: "dismiss" }, [], null, "pause"]) expect((await send(bad)).status, JSON.stringify(bad)).toBe(400);
    expect(await saved()).toHaveLength(1);
  });

  it("takes a yes only with everything agreed to, and a wish only in words", async () => {
    const yes = { kind: "approve", approvalId: 1, commit: "a1b2c3d4e5f6" };
    await manager.execute(sql`reset role`);
    await manager.update(t.approval).set({ reasons: ["Changes the database"] });
    await manager.execute(sql`set role agency_web`);
    expect((await send(yes)).status).toBe(400);
    expect((await send({ ...yes, approvalId: 99 })).status).toBe(400);
    expect((await send({ ...yes, kind: "change", reason: " " })).status).toBe(400);
    expect((await send({ ...yes, agreed: ["Changes the database"] })).status).toBe(200);
    expect((await saved()).at(-1)).toMatchObject({ kind: "approve", approvalId: 1, reason: "Changes the database" });
  });

  it("wants a passkey or code from the last 15 minutes for a yes, and for nothing else", async () => {
    await site.db.execute(sql`update session set created_at = now() - interval '16 minutes' where user_id = (select id from "user" where email = ${OWNER})`);
    const answer = { approvalId: 1, commit: "a1b2c3d4e5f6", agreed: ["Changes the database"] };
    const refused = await send({ kind: "approve", ...answer });
    expect([refused.status, refused.data]).toMatchObject([403, { code: "CHECK_AGAIN" }]);
    expect((await owner.get("/manager/login?again")).text).toBe("sign in here");
    expect((await send({ kind: "reject", ...answer })).status).toBe(200);
    await sessions("passkey");
  });

  it("refuses one that comes from another site", async () => {
    expect((await send({ kind: "resume" }, { origin: "https://evil.example" })).status).toBe(403);
    const plain = await site.app(new Request(`${SITE}/api/manager/command`, { method: "POST", body: '{"kind":"resume"}' }));
    expect(plain.status).toBe(401);
    expect((await saved()).some((c) => c.kind === "resume")).toBe(false);
  });

  it("stops taking more while the runner is away", async () => {
    for (let i = 0; i < 19; i++) await send({ kind: "resume" });
    expect((await send({ kind: "resume" })).status).toBe(429);
  });
});
