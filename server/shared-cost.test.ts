// @vitest-environment node
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "./auth";
import { createList, syncShared } from "./shared";
import * as schema from "./schema";
import { user } from "./schema";
import { SITE, testApp } from "./testing";

vi.setConfig({ testTimeout: 60_000 });

const task = (id: string, title = `Task ${id}`) => ({ id, title });

/** Someone with `lists` shared lists of `tasks` tasks each, and a database that writes down every query. */
async function setup(lists: number, tasks: number) {
  const t = await testApp();
  const [me] = await t.db.insert(user).values({ name: "Sam", email: "sam@a.test", emailVerified: true }).returning({ id: user.id });
  const ids: string[] = [];
  for (let i = 0; i < lists; i++) {
    ids.push(await createList(t.db, me!.id, { name: `L${i}`, color: "blue", tasks: Array.from({ length: tasks }, (_, n) => task(`t${n}`)) }));
  }
  const queries: string[] = [];
  const db = drizzle((t.db as unknown as { $client: never }).$client, {
    schema,
    logger: { logQuery: (query) => queries.push(query) },
  }) as unknown as Database;
  const sync = async (cursors: Record<string, number>, changes: Parameters<typeof syncShared>[2]["changes"] = []) => {
    queries.length = 0;
    const reply = await syncShared(db, me!.id, { cursors, changes }, SITE);
    return { reply, queries: [...queries], cursors: Object.fromEntries(Object.entries(reply.items).map(([id, i]) => [id, i.cursor])) };
  };
  return { t, ids, sync };
}

describe("what a sync of shared lists costs", () => {
  it("asking when nothing changed takes a few queries and no lock, however many lists there are", async () => {
    const { t, ids, sync } = await setup(20, 3);
    const first = await sync({});
    expect(Object.values(first.reply.items).every((i) => i.changes.length === 3)).toBe(true);
    const again = await sync(first.cursors);
    expect(Object.keys(again.reply.items).sort()).toEqual([...ids].sort());
    expect(Object.values(again.reply.items).every((i) => i.changes.length === 0 && !i.more && !i.reset)).toBe(true);
    expect(again.queries.length).toBeLessThanOrEqual(4);
    expect(again.queries.filter((q) => /for update/i.test(q))).toEqual([]);
    await t.close();
  });

  it("many changes are written together, and each still gets its own number", async () => {
    const { t, ids, sync } = await setup(1, 0);
    const listId = ids[0]!;
    const changes = Array.from({ length: 1000 }, (_, n) => ({ listId, id: `n${n}`, data: { ...task(`n${n}`) } as never }));
    const { reply, queries } = await sync({}, changes);
    expect(queries.length).toBeLessThanOrEqual(12);
    expect(reply.items[listId]?.cursor).toBe(1000);
    expect(new Set(reply.items[listId]?.changes.map((c) => c.id)).size).toBe(1000);
    // Someone who has seen half of them gets the other half.
    const rest = await sync({ [listId]: 500 });
    expect(rest.reply.items[listId]?.changes).toHaveLength(500);
    await t.close();
  });
});
