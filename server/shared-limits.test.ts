// @vitest-environment node
import { and, eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { changeMember, invite, leave, MAX_PEOPLE, MAX_SHARED_LISTS } from "./shared";
import { sharedInvite, sharedList, sharedMember, user } from "./schema";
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

const newList = async (b: Awaited<ReturnType<typeof person>>, name = "Office") =>
  (await b.post("/api/shared/create", { name, color: "blue" })).data?.listId as string;

/** People already in a list, written straight to the database: signing up nine takes too long. */
async function fill(t: T, listId: string, count: number) {
  const rows = await t.db
    .insert(user)
    .values(Array.from({ length: count }, (_, i) => ({ name: `P${i}`, email: `p${i}@listzero.test`, emailVerified: true })))
    .returning({ id: user.id });
  await t.db.insert(sharedMember).values(rows.map((r) => ({ listId, userId: r.id, role: "edit" })));
}

describe("limits of a shared list", () => {
  it("hold when two people are added at the same moment", async () => {
    const t = await testApp();
    const sherry = await person(t, "sherry");
    const listId = await newList(sherry);
    await fill(t, listId, MAX_PEOPLE - 2); // One place left.
    // Straight to the functions, so the three really overlap.
    const results = await Promise.allSettled(["one", "two", "three"].map((n) => invite(t.db, sherry.id, { listId, email: `${n}@listzero.test` })));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected", "rejected"]);
    expect(await t.db.select().from(sharedInvite).where(eq(sharedInvite.listId, listId))).toHaveLength(1);
    await t.close();
  });

  it("still let the owner change the role of someone already waiting in a full list", async () => {
    const t = await testApp();
    const sherry = await person(t, "sherry");
    const listId = await newList(sherry);
    await sherry.post("/api/shared/invite", { listId, email: "late@listzero.test", role: "edit" });
    await fill(t, listId, MAX_PEOPLE - 2);
    const reply = await sherry.post("/api/shared/invite", { listId, email: "late@listzero.test", role: "view" });
    expect(reply.status).toBe(200);
    const [row] = await t.db.select().from(sharedInvite).where(eq(sharedInvite.listId, listId));
    expect(row?.role).toBe("view");
    await t.close();
  });

  it("someone invited has their place in a full list, by the invite or by the link", async () => {
    const t = await testApp();
    const sherry = await person(t, "sherry");
    const ali = await person(t, "ali");
    const zara = await person(t, "zara");
    const listId = await newList(sherry);
    await sherry.post("/api/shared/update", { listId, access: "link" });
    for (const p of [ali, zara]) await sherry.post("/api/shared/invite", { listId, email: p.email });
    await fill(t, listId, MAX_PEOPLE - 3);
    const [list] = await t.db.select().from(sharedList).where(eq(sharedList.id, listId));
    const late = await person(t, "late");
    expect((await late.post("/api/shared/join", { token: list!.linkToken })).status).toBe(409);
    expect((await ali.post("/api/shared/accept", { listId })).status).toBe(200);
    expect((await zara.post("/api/shared/join", { token: list!.linkToken })).status).toBe(200);
    expect(await t.db.select().from(sharedMember).where(eq(sharedMember.listId, listId))).toHaveLength(MAX_PEOPLE);
    await t.close();
  });

  it("nobody gets into more lists than one person may have: the invite waits until there is room", async () => {
    const t = await testApp();
    const sherry = await person(t, "sherry");
    const busy = await person(t, "busy");
    const lists = await t.db
      .insert(sharedList)
      .values(Array.from({ length: MAX_SHARED_LISTS }, (_, i) => ({ name: `L${i}`, color: "blue", linkToken: `token-of-the-list-${i}` })))
      .returning({ id: sharedList.id });
    await t.db.insert(sharedMember).values(lists.map((l) => ({ listId: l.id, userId: busy.id, role: "edit" })));
    const listId = await newList(sherry);
    // The same answer as for anyone else.
    expect((await sherry.post("/api/shared/invite", { listId, email: busy.email })).data?.status).toBe("sent");
    const inIt = () => t.db.select().from(sharedMember).where(and(eq(sharedMember.listId, listId), eq(sharedMember.userId, busy.id)));
    expect((await busy.post("/api/shared/accept", { listId })).status).toBe(409);
    expect(await inIt()).toHaveLength(0);
    await busy.post("/api/shared/leave", { listId: lists[0]!.id });
    expect((await busy.post("/api/shared/accept", { listId })).status).toBe(200);
    expect(await inIt()).toHaveLength(1);
    await t.close();
  });

  it("a list always has exactly one owner, even when it is handed on while that person leaves", async () => {
    const t = await testApp();
    const sherry = await person(t, "sherry");
    const ali = await person(t, "ali");
    const zara = await person(t, "zara");
    const listId = await newList(sherry);
    for (const p of [ali, zara]) {
      await sherry.post("/api/shared/invite", { listId, email: p.email });
      await p.post("/api/shared/accept", { listId });
    }
    await Promise.allSettled([
      changeMember(t.db, sherry.id, { listId, userId: ali.id, role: "owner" }),
      changeMember(t.db, sherry.id, { listId, userId: zara.id, role: "owner" }),
      leave(t.db, ali.id, { listId }),
      leave(t.db, zara.id, { listId }),
    ]);
    const owners = await t.db.select().from(sharedMember).where(and(eq(sharedMember.listId, listId), eq(sharedMember.role, "owner")));
    expect(owners).toHaveLength(1);
    await t.close();
  });
});
