// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { pushSubscription, session } from "./schema";
import { browser, linkFor, testApp, testPush } from "./testing";

vi.setConfig({ testTimeout: 30_000 });

const PASSWORD = "correct horse battery 42";
const SECRET = "a-clock-secret-that-is-long-enough-1234";
const KEYS = { VAPID_PUBLIC_KEY: `B${"A".repeat(86)}`, VAPID_PRIVATE_KEY: "A".repeat(43), CRON_SECRET: SECRET };
const ZONE = "Asia/Karachi";
const FCM = "https://fcm.googleapis.com/fcm/send/device-1";
const DEVICE = { endpoint: FCM, keys: { p256dh: "BPublicKeyOfTheBrowser_123", auth: "authSecret_45" }, timeZone: ZONE, before: 0 };

/** A task's day and time, `minutes` from now, as a clock in ZONE shows it. */
function localIn(minutes: number): { due: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(Date.now() + minutes * 60_000));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { due: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

const task = (id: string, title: string, extra: Record<string, unknown>) => ({ kind: "task", id, data: { id, title, ...extra } });

async function setup() {
  const push = testPush();
  const t = await testApp(KEYS, { push: push.send });
  const sam = browser(t.app);
  await sam.post("/api/auth/sign-up/email", { email: "sam@a.test", username: "sam", name: "Sam", password: PASSWORD, callbackURL: "/verify-email" });
  await sam.visit(linkFor(t.outbox, "sam@a.test"));
  const clock = (secret = SECRET) =>
    t.app(new Request("http://localhost:4173/api/reminders/run", { method: "POST", headers: { authorization: `Bearer ${secret}` } }));
  return { t, push, sam, clock };
}

describe("reminders to a closed app", () => {
  it("are offered with the public key, and only to a browser's own push service", async () => {
    const { t, sam } = await setup();
    expect((await sam.get("/api/config")).data?.push).toBe(KEYS.VAPID_PUBLIC_KEY);
    expect((await sam.post("/api/push/subscribe", DEVICE)).status).toBe(200);
    expect((await sam.post("/api/push/subscribe", { ...DEVICE, endpoint: "https://evil.test/collect" })).status).toBe(400);
    expect((await sam.post("/api/push/subscribe", { ...DEVICE, timeZone: "Mars/Olympus" })).status).toBe(400);
    expect((await sam.post("/api/push/subscribe", { ...DEVICE, before: 7 })).status).toBe(400);
    expect((await browser(t.app).post("/api/push/subscribe", DEVICE)).status).toBe(401);
    expect((await sam.post("/api/push/subscribe", DEVICE, { origin: "https://evil.test" })).status).toBe(403);
    await t.close();
  });

  it("go out once, at the task's time where the device is, and only through the clock with its secret", async () => {
    const { t, push, sam, clock } = await setup();
    await sam.post("/api/push/subscribe", DEVICE);
    await sam.post("/api/sync", {
      cursor: 0,
      changes: [
        task("now", "Call the dentist", localIn(-1)),
        task("late", "Too late", localIn(-20)),
        task("later", "Not yet", localIn(30)),
        task("done", "Finished", { ...localIn(-1), completedAt: Date.now() }),
        task("untimed", "No time", { due: localIn(0).due }),
      ],
    });

    expect((await clock("wrong-secret-wrong-secret-wrong-secret")).status).toBe(404);
    expect((await t.app(new Request("http://localhost:4173/api/reminders/run"))).status).toBe(404);

    const run = await clock();
    expect(await run.json()).toEqual({ sent: 1, gone: 0, failed: 0 });
    expect(push.sent).toHaveLength(1);
    const { message, target } = push.sent[0]!;
    expect(target.endpoint).toBe(FCM);
    expect(message.title).toBe("Call the dentist");
    expect(message.body).toMatch(/^At \d{1,2}(:\d{2})? (am|pm)$/);
    expect(message.tag).toBe(`task:now:${localIn(-1).due}T${localIn(-1).time}`);
    expect(message.url).toBe("/today?task=now");

    // Once only.
    expect(await (await clock()).json()).toEqual({ sent: 0, gone: 0, failed: 0 });

    // Minutes before: a task in ten minutes is due for a device that wants 15 minutes' warning.
    await sam.post("/api/push/subscribe", { ...DEVICE, before: 15 });
    await sam.post("/api/sync", { cursor: 5, changes: [task("soon", "Leave for the train", localIn(10))] });
    expect(await (await clock()).json()).toEqual({ sent: 1, gone: 0, failed: 0 });
    expect(push.sent[1]?.message.body).toMatch(/^In 15 minutes, at /);
    await t.close();
  });

  it("forget a device the browser has dropped, and stop when the device asks", async () => {
    const { t, push, sam, clock } = await setup();
    await sam.post("/api/push/subscribe", DEVICE);
    push.gone.add(FCM);
    await sam.post("/api/sync", { cursor: 0, changes: [task("a", "One", localIn(-1))] });
    expect(await (await clock()).json()).toEqual({ sent: 0, gone: 1, failed: 0 });
    expect(await t.db.select().from(pushSubscription).where(eq(pushSubscription.endpoint, FCM))).toHaveLength(0);

    push.gone.clear();
    await sam.post("/api/push/subscribe", DEVICE);
    await sam.post("/api/push/unsubscribe", { endpoint: FCM });
    await sam.post("/api/sync", { cursor: 1, changes: [task("b", "Two", localIn(-1))] });
    expect(await (await clock()).json()).toEqual({ sent: 0, gone: 0, failed: 0 });
    await t.close();
  });

  it("stop when the device's session ends anywhere: signed out of all devices, or expired", async () => {
    const { t, push, sam, clock } = await setup();
    // The phone turns reminders on; later the laptop signs every other device out.
    const phone = browser(t.app);
    await phone.post("/api/auth/sign-in/username", { username: "sam", password: PASSWORD });
    expect((await phone.post("/api/push/subscribe", DEVICE)).status).toBe(200);
    expect((await sam.post("/api/auth/revoke-other-sessions", {})).status).toBe(200);
    await sam.post("/api/sync", { cursor: 0, changes: [task("a", "Private task", localIn(-1))] });
    expect(await (await clock()).json()).toEqual({ sent: 0, gone: 0, failed: 0 });
    expect(await t.db.select().from(pushSubscription).where(eq(pushSubscription.endpoint, FCM))).toHaveLength(0);

    // Subscribed again from a live session, then that session runs out.
    expect((await sam.post("/api/push/subscribe", DEVICE)).status).toBe(200);
    await sam.post("/api/sync", { cursor: 1, changes: [task("b", "Also private", localIn(-1))] });
    await t.db.update(session).set({ expiresAt: new Date(Date.now() - 60_000) });
    expect(await (await clock()).json()).toEqual({ sent: 0, gone: 0, failed: 0 });
    expect(push.sent).toHaveLength(0);
    await t.close();
  });
});

describe("reminders on several devices", () => {
  const LAPTOP = { ...DEVICE, endpoint: "https://fcm.googleapis.com/fcm/send/laptop" };

  it("each device gets its own, at its own number of minutes before", async () => {
    const { t, push, sam, clock } = await setup();
    // The phone wants 15 minutes' warning; the laptop is told at the time itself.
    await sam.post("/api/push/subscribe", { ...DEVICE, before: 15 });
    await sam.post("/api/push/subscribe", LAPTOP);
    await sam.post("/api/sync", { cursor: 0, changes: [task("train", "Leave for the train", localIn(10))] });
    expect(await (await clock()).json()).toEqual({ sent: 1, gone: 0, failed: 0 });
    expect(push.sent.map((s) => s.target.endpoint)).toEqual([FCM]);

    // Ten minutes later it is the laptop's turn, and the phone is not told again.
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ["Date"] });
    try {
      expect(await (await clock()).json()).toEqual({ sent: 1, gone: 0, failed: 0 });
    } finally {
      vi.useRealTimers();
    }
    expect(push.sent.map((s) => s.target.endpoint)).toEqual([FCM, LAPTOP.endpoint]);
    await t.close();
  });

  it("one that could not be sent is tried again a minute later, and only that one", async () => {
    let broken = true;
    const got: string[] = [];
    const t = await testApp(KEYS, {
      push: async (target) => {
        if (broken && target.endpoint === FCM) throw new Error("the push service is busy");
        got.push(target.endpoint);
        return "sent";
      },
    });
    const sam = browser(t.app);
    await sam.post("/api/auth/sign-up/email", { email: "sam@a.test", username: "sam", name: "Sam", password: PASSWORD, callbackURL: "/verify-email" });
    await sam.visit(linkFor(t.outbox, "sam@a.test"));
    const clock = () => t.app(new Request("http://localhost:4173/api/reminders/run", { method: "POST", headers: { authorization: `Bearer ${SECRET}` } }));
    await sam.post("/api/push/subscribe", DEVICE);
    await sam.post("/api/push/subscribe", LAPTOP);
    await sam.post("/api/sync", { cursor: 0, changes: [task("a", "One", localIn(-1))] });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await (await clock()).json()).toEqual({ sent: 1, gone: 0, failed: 1 });
    quiet.mockRestore();
    broken = false;
    expect(await (await clock()).json()).toEqual({ sent: 1, gone: 0, failed: 0 });
    expect(got).toEqual([LAPTOP.endpoint, FCM]);
    expect(await (await clock()).json()).toEqual({ sent: 0, gone: 0, failed: 0 });
    await t.close();
  });
});
