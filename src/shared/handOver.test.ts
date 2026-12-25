import { describe, expect, it } from "vitest";
import type { Task } from "../lib/types";
import { handOver } from "./handOver";
import { applyReply, pendingChanges, type SharedList, type Space } from "./space";

const L = "11111111-1111-4111-8111-111111111111";
const list: SharedList = { id: L, name: "Office", color: "blue", role: "owner", access: "restricted", linkRole: "edit", link: null, people: [], invited: [] };
const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, notes: "", listId: "mine", due: null, time: null, priority: 0, estimate: null, steps: [], repeat: null,
  color: null, doing: false, createdAt: 1, completedAt: null, ...extra,
});
const space: Space = { userId: "me", lists: [list], invites: [], tasks: [], cursors: {}, known: {} };

describe("moving an own list to Shared while it is being used", () => {
  const sent = [task("same"), task("edited"), task("deleted")];
  const now = [task("same"), task("edited", { title: "Better name" }), task("added")];

  it("sends what was added, changed and deleted since the request left, and nothing twice", () => {
    expect(pendingChanges(handOver(space, L, sent, now))).toEqual([
      { listId: L, id: "edited", data: task("edited", { listId: L, title: "Better name" }), fields: ["title"] },
      { listId: L, id: "added", data: task("added", { listId: L }) },
      { listId: L, id: "deleted", data: null },
    ]);
    expect(pendingChanges(handOver(space, L, sent, sent))).toEqual([]);
  });

  it("keeps all of it when a sync from before the move answers first", () => {
    const after = handOver(space, L, sent, now);
    const next = applyReply(after, { ...space, lists: [] }, { lists: [], items: {} });
    expect(pendingChanges(next)).toEqual(pendingChanges(after));
  });

  it("sends the tasks that did not fit in the request", () => {
    expect(pendingChanges(handOver(space, L, [task("a")], [task("a"), task("b")])).map((c) => c.id)).toEqual(["b"]);
  });

  it("shows every task at once, without waiting for a sync", () => {
    expect(handOver(space, L, sent, now).tasks).toEqual(now.map((t) => ({ ...t, listId: L })));
  });

  it("goes by what happened here when a sync brought the new list first", () => {
    // The server marks who is on a task, so its copies are not quite the ones that were sent.
    const server = sent.map((t) => ({ ...t, listId: L, doingBy: "me" }));
    const synced: Space = { ...space, tasks: server, cursors: { [L]: 3 }, known: Object.fromEntries(server.map((t) => [`${L}:${t.id}`, t])) };
    const after = handOver(synced, L, sent, now);
    expect(after.tasks.map((t) => t.id)).toEqual(["same", "edited", "added"]);
    expect(pendingChanges(after)).toEqual([
      { listId: L, id: "edited", data: { ...server[1], title: "Better name" }, fields: ["title"] },
      { listId: L, id: "added", data: task("added", { listId: L }) },
      { listId: L, id: "deleted", data: null },
    ]);
  });
});
