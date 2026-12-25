// @vitest-environment node
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { user } from "./schema";
import { browser, linkFor, testApp } from "./testing";

vi.setConfig({ testTimeout: 60_000 });

const PASSWORD = "correct horse battery 42";
type T = Awaited<ReturnType<typeof testApp>>;

const signUp = (t: T, email: string, username: string, name = username, password = PASSWORD) => {
  const b = browser(t.app);
  return b.post("/api/auth/sign-up/email", { email, username, name, password, callbackURL: "/verify-email" }).then((r) => ({ b, r }));
};

async function person(t: T, name: string) {
  const email = `${name}@listzero.test`;
  const { b } = await signUp(t, email, name);
  await b.visit(linkFor(t.outbox, email));
  const session = await b.get("/api/auth/get-session");
  return Object.assign(b, { id: (session.data?.user as { id: string }).id, email });
}

describe("signing up with an address that already has an account", () => {
  it("gives nothing away, and emails its owner a way in", async () => {
    const t = await testApp();
    await person(t, "sam");
    const before = t.outbox.length;
    const fresh = await signUp(t, "new@listzero.test", "fresh");
    const again = await signUp(t, "sam@listzero.test", "sam2");
    expect(again.r.status).toBe(fresh.r.status);
    expect(Object.keys(again.r.data ?? {}).sort()).toEqual(Object.keys(fresh.r.data ?? {}).sort());
    const mail = t.outbox.slice(before).find((m) => m.to === "sam@listzero.test");
    expect(mail?.subject).toBe("You already have a Listzero account");
    await t.close();
  });

  it("an address someone else signed up with and never confirmed can be taken back by its owner", async () => {
    const t = await testApp();
    // Someone signs up with an address that isn't theirs. They can't confirm it.
    await signUp(t, "owner@listzero.test", "squatter", "Squatter", "the squatter's password 1");
    // Its owner signs up later.
    const { b } = await signUp(t, "owner@listzero.test", "owner");
    const link = linkFor(t.outbox, "owner@listzero.test");
    const landed = await b.visit(link);
    const token = new URL(landed.location ?? "", "http://x").searchParams.get("token");
    expect((await b.post("/api/auth/reset-password", { newPassword: PASSWORD, token })).status).toBe(200);
    // Opening the emailed link proved the address: no second confirmation.
    expect((await b.post("/api/auth/sign-in/email", { email: "owner@listzero.test", password: PASSWORD })).status).toBe(200);
    const other = browser(t.app);
    expect((await other.post("/api/auth/sign-in/email", { email: "owner@listzero.test", password: "the squatter's password 1" })).status).toBe(401);
    await t.close();
  });
});

describe("names", () => {
  it("are kept short, whatever a request sends: they go in emails and to everyone in a shared list", async () => {
    const t = await testApp();
    await signUp(t, "long@listzero.test", "long", "N".repeat(5000));
    const [row] = await t.db.select().from(user).where(eq(user.email, "long@listzero.test"));
    expect(row?.name.length).toBeLessThanOrEqual(80);
    const sam = await person(t, "sam");
    await sam.post("/api/auth/update-user", { name: `Sam\n\n${"x".repeat(5000)}` });
    const [after] = await t.db.select().from(user).where(eq(user.id, sam.id));
    expect(after?.name.length).toBeLessThanOrEqual(80);
    expect(after?.name).not.toContain("\n");
    await t.close();
  });
});
