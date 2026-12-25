import { describe, expect, it, vi } from "vitest";
import type { Task } from "../lib/types";
import { emptyData } from "../lib/types";
import type { Store } from "../state/store-context";
import { sharedStore, stampHere, takeBack } from "./sharedStore";
import { applyReply, doneByLabel, freshSpace, nameOf, onItLabel, pendingChanges, readSpace, setSpace, sharedWith, spaceKey, type SharedList, type Space } from "./space";

const L = "11111111-1111-4111-8111-111111111111";
const list: SharedList = { id: L, name: "Office", color: "blue", role: "edit", access: "restricted", linkRole: "edit", link: null, people: [], invited: [] };
const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, notes: "", listId: L, due: null, time: null, priority: 0, estimate: null, steps: [], repeat: null,
  color: null, doing: false, createdAt: 1, completedAt: null, ...extra,
});
const space = (tasks: Task[], known: Task[]): Space => ({
  userId: "me", lists: [list], invites: [], tasks, cursors: { [L]: 3 }, known: Object.fromEntries(known.map((t) => [`${L}:${t.id}`, t])),
});

describe("shared lists on the device", () => {
  it("sends new tasks whole, changed ones with the fields that changed, and deletions", () => {
    const s = space([task("new"), task("a", { title: "Renamed", priority: 1 }), task("same")], [task("a"), task("same"), task("gone")]);
    expect(pendingChanges(s)).toEqual([
      { listId: L, id: "new", data: task("new") },
      { listId: L, id: "a", data: task("a", { title: "Renamed", priority: 1 }), fields: ["title", "priority"] },
      { listId: L, id: "gone", data: null },
    ]);
  });

  it("sends nothing from a list it can only view", () => {
    const s = { ...space([task("a", { title: "Mine" })], [task("a")]), lists: [{ ...list, role: "view" as const }] };
    expect(pendingChanges(s)).toEqual([]);
    expect(pendingChanges({ ...s, known: {} })).toEqual([]);
    expect(pendingChanges({ ...s, tasks: [] })).toEqual([]);
  });

  it("puts back the server's tasks when the list became view-only while edits here waited", () => {
    const viewer = { ...list, role: "view" as const };
    // Edited "a", added "new" and deleted "b" here, then the owner made this person a viewer.
    const now = space([task("a", { title: "Edited here" }), task("new")], [task("a"), task("b")]);
    const next = applyReply(now, now, { lists: [viewer], items: { [L]: { cursor: 3, more: false, reset: false, changes: [] } } });
    expect(next.tasks.map((t) => [t.id, t.title])).toEqual([
      ["a", "Task a"],
      ["b", "Task b"],
    ]);
    expect(pendingChanges(next)).toEqual([]);
  });

  it("an invite answered here is not brought back by a sync that left before the answer", () => {
    const M = "22222222-2222-4222-8222-222222222222";
    const invite = (listId: string) => ({ listId, name: "Trip", color: "blue" as const, role: "edit" as const, from: "Sam" });
    const joined = { ...list, id: M };
    const base = { ...space([], []), invites: [invite(M)] };
    const reply = { lists: [list], items: {}, invites: [invite(M), invite("new")] };
    // Declined meanwhile; then accepted meanwhile; then not answered.
    expect(applyReply({ ...base, invites: [] }, base, reply).invites.map((i) => i.listId)).toEqual(["new"]);
    const accepted = applyReply({ ...base, invites: [], lists: [list, joined] }, base, reply);
    expect([accepted.invites.map((i) => i.listId), accepted.lists.map((l) => l.id)]).toEqual([["new"], [L, M]]);
    expect(applyReply(base, base, reply).invites.map((i) => i.listId)).toEqual([M, "new"]);
    // Cancelled by the owner: gone here too.
    expect(applyReply(base, base, { lists: [list], items: {}, invites: [] }).invites).toEqual([]);
  });

  it("takes in what others changed, and keeps fields edited here while the request was away", () => {
    const base = space([task("a")], [task("a")]);
    const now = space([task("a", { title: "Typed meanwhile" })], [task("a")]);
    const next = applyReply(now, base, {
      lists: [list],
      items: { [L]: { cursor: 5, more: false, reset: false, changes: [{ id: "a", data: task("a", { completedAt: 9, doneBy: "him" }) }, { id: "b", data: task("b") }] } },
    });
    expect(next.cursors[L]).toBe(5);
    expect(next.tasks.find((t) => t.id === "a")).toMatchObject({ title: "Typed meanwhile", completedAt: 9, doneBy: "him" });
    expect(next.tasks.map((t) => t.id)).toEqual(["a", "b"]);
    // The typed title goes out next time, as a change to the title only.
    expect(pendingChanges(next)).toEqual([expect.objectContaining({ id: "a", fields: ["title"] })]);
  });

  it("drops a list, and its tasks, when the person is no longer in it", () => {
    const now = space([task("a")], [task("a")]);
    const next = applyReply(now, now, { lists: [], items: {} });
    expect(next.tasks).toEqual([]);
    expect(next.known).toEqual({});
    expect(next.lists).toEqual([]);
  });

  it("shows who is on a task and who finished it straight away", () => {
    const started = stampHere(task("a", { doing: true }), task("a"), "me");
    expect(started.doingBy).toBe("me");
    // Editing a task someone else is on leaves it theirs; taking it over makes it yours.
    const theirs = task("a", { doing: true, doingBy: "abdullah" });
    expect(stampHere({ ...theirs, notes: "Key" }, theirs, "me").doingBy).toBe("abdullah");
    expect(stampHere({ ...theirs, doingBy: "me" }, theirs, "me").doingBy).toBe("me");
    // Back to To do: nobody is on it. Ticked off: done by whoever ticked it; reopened: by nobody.
    expect(stampHere({ ...theirs, doing: false }, theirs, "me").doingBy).toBeUndefined();
    const done = stampHere({ ...theirs, doing: false, completedAt: 5 }, theirs, "me");
    expect(done).toMatchObject({ doneBy: "me" });
    expect(done.doingBy).toBeUndefined();
    expect(stampHere({ ...done, completedAt: null }, done, "me").doneBy).toBeUndefined();
  });

  it("names people by their first name, and you as you", () => {
    const s = { ...space([], []), lists: [{ ...list, people: [{ id: "a1", name: "Abdullah Khan", email: "a@x.test", role: "edit" as const }] }] };
    expect(onItLabel(nameOf(s, "a1"))).toBe("Abdullah is on it");
    expect(onItLabel(nameOf(s, "me"))).toBe("You are on it");
    expect(doneByLabel(nameOf(s, "me"))).toBe("Done by you");
    expect(nameOf(s, "gone")).toBe("Someone");
    const unnamed = { ...s, lists: [{ ...list, people: [{ id: "b1", name: "", email: "ali.raza@x.test", role: "view" as const }] }] };
    expect(nameOf(unnamed, "b1")).toBe("Ali");
  });
});

describe("changes that have not gone out yet", () => {
  const reply = (...changes: { id: string; data: Task | null }[]) => ({ lists: [list], items: { [L]: { cursor: 5, more: false, reset: false, changes } } });

  it("a task left for the next request keeps its own fields and takes the rest", () => {
    const now = space([task("a", { title: "Mine" }), task("b", { title: "Mine" })], [task("a"), task("b")]);
    // Only "a" fitted in the request; meanwhile someone else wrote notes on "b".
    const sent = pendingChanges(now).filter((c) => c.id === "a");
    const next = applyReply(now, now, reply({ id: "a", data: task("a", { title: "Mine" }) }, { id: "b", data: task("b", { notes: "Theirs" }) }), sent);
    expect(next.tasks.find((t) => t.id === "b")).toMatchObject({ title: "Mine", notes: "Theirs" });
    expect(pendingChanges(next)).toEqual([expect.objectContaining({ id: "b", fields: ["title"] })]);
  });

  it("a task deleted here while the request was away does not come back", () => {
    const base = space([task("a")], [task("a")]);
    const now = { ...base, tasks: [] };
    const next = applyReply(now, base, reply({ id: "a", data: task("a", { notes: "Theirs" }) }));
    expect(next.tasks).toEqual([]);
    expect(pendingChanges(next)).toEqual([{ listId: L, id: "a", data: null }]);
  });
});

describe("a list this device learned about while a sync was on its way", () => {
  const N = "22222222-2222-4222-8222-222222222222";
  const made: SharedList = { ...list, id: N, name: "Just made" };

  it("stays, with its tasks, though the reply doesn't mention it", () => {
    const base = space([task("a")], [task("a")]);
    const now = { ...base, lists: [list, made], tasks: [...base.tasks, task("fresh", { listId: N })] };
    const next = applyReply(now, base, { lists: [list], items: { [L]: { cursor: 4, more: false, reset: false, changes: [] } } });
    expect(next.lists.map((l) => l.id)).toEqual([L, N]);
    expect(pendingChanges(next)).toEqual([expect.objectContaining({ listId: N, id: "fresh" })]);
    // A list that was there before and is gone from the reply has really gone.
    const after = applyReply(next, next, { lists: [list], items: {} });
    expect(after.lists.map((l) => l.id)).toEqual([L]);
    expect(after.tasks.map((t) => t.id)).toEqual(["a"]);
  });
});

describe("a large reply", () => {
  it("is taken in without looking through every task for each change", () => {
    const many = Array.from({ length: 5000 }, (_, i) => task(`t${i}`));
    const base = space(many, many);
    let looks = 0;
    // Every time a task's id is read counts as one look.
    const counted = many.map((t) => Object.defineProperty({ ...t }, "id", { enumerable: true, get: () => (looks++, t.id) }));
    const changes = many.slice(3000).map((t) => ({ id: t.id, data: { ...t, title: "Changed" } }));
    const next = applyReply({ ...base, tasks: counted }, base, { lists: [list], items: { [L]: { cursor: 9, more: false, reset: false, changes } } });
    expect(next.tasks.filter((t) => t.title === "Changed")).toHaveLength(2000);
    expect(next.tasks.map((t) => t.id)).toEqual(many.map((t) => t.id));
    expect(looks).toBeLessThan(200_000);
  });
});

it("says how many others a list is shared with", () => {
  expect([0, 1, 2].map(sharedWith)).toEqual(["Shared with nobody yet", "Shared with 1 person", "Shared with 2 people"]);
});

describe("two tabs", () => {
  const personal = { data: emptyData(), notify: () => undefined, notifyUndo: () => undefined, dayOf: () => "2026-12-24" } as unknown as Store;

  it("a change starts from what the other tab wrote, so neither loses the other's", () => {
    setSpace(space([task("a")], [task("a")]));
    localStorage.setItem(spaceKey("me"), JSON.stringify(space([task("a"), task("other")], [task("a")])));
    sharedStore(personal, list).updateTask("a", { title: "This tab" });
    expect(readSpace()!.tasks.map((t) => t.title).sort()).toEqual(["Task other", "This tab"]);
    expect(JSON.parse(localStorage.getItem(spaceKey("me"))!).tasks).toHaveLength(2);
  });

  it("the other tab's changes show without waiting for a change here", () => {
    setSpace(space([task("a")], [task("a")]));
    localStorage.setItem(spaceKey("me"), JSON.stringify(space([], [task("a")])));
    window.dispatchEvent(new StorageEvent("storage", { key: spaceKey("me") }));
    expect(readSpace()!.tasks).toEqual([]);
  });

  it("with no room on the device, this tab keeps what it holds", () => {
    setSpace(space([task("a")], [task("a")]));
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    sharedStore(personal, list).updateTask("a", { title: "Only here" });
    full.mockRestore();
    expect(freshSpace()!.tasks[0]!.title).toBe("Only here");
  });
});

describe("Undo in a shared list", () => {
  /** The list as a store, with the last Undo it offered. */
  const open = (tasks: Task[]) => {
    setSpace(space(tasks, tasks));
    let undo: () => void = () => undefined;
    const personal = {
      data: emptyData(),
      notify: () => undefined,
      notifyUndo: (_: string, onUndo: () => void) => (undo = onUndo),
      dayOf: () => "2026-12-24",
    } as unknown as Store;
    return { store: sharedStore(personal, list), undo: () => undo() };
  };
  /** Another person's changes arrive with the next sync. */
  const arrive = (...changes: { id: string; data: Task | null }[]) => {
    const now = readSpace()!;
    setSpace(applyReply(now, now, { lists: [list], items: { [L]: { cursor: 9, more: false, reset: false, changes } } }));
  };
  const shown = () => readSpace()!.tasks;

  it("takes back a tick and leaves what others did since", () => {
    const { store, undo } = open([task("a"), task("b"), task("c")]);
    store.toggleTask("a");
    arrive({ id: "new", data: task("new") }, { id: "b", data: task("b", { notes: "From Ada" }) }, { id: "c", data: null });
    undo();
    expect(shown().map((t) => [t.id, t.completedAt, t.notes])).toEqual([
      ["a", null, ""],
      ["b", null, "From Ada"],
      ["new", null, ""],
    ]);
    expect(pendingChanges(readSpace()!)).toEqual([]);
  });

  it("brings back a deleted task, and only that one", () => {
    const { store, undo } = open([task("a"), task("b")]);
    store.deleteTask("a");
    arrive({ id: "a", data: null }, { id: "b", data: null });
    undo();
    expect(shown().map((t) => t.id)).toEqual(["a"]);
    // The server has deleted it already, so it goes back as a whole task.
    expect(pendingChanges(readSpace()!)).toEqual([{ listId: L, id: "a", data: expect.objectContaining({ id: "a" }) }]);
  });

  it("puts a repeating task back on its day and removes its finished copy", () => {
    const { store, undo } = open([task("a", { due: "2026-12-24", repeat: "daily" })]);
    store.toggleTask("a");
    expect(shown()).toHaveLength(2);
    arrive({ id: "new", data: task("new") });
    undo();
    expect(shown().map((t) => [t.id, t.due])).toEqual([
      ["a", "2026-12-24"],
      ["new", null],
    ]);
  });

  it("keeps a field someone changed again after the action", () => {
    const before = [task("a", { due: "2026-12-24" })];
    const after = [task("a", { due: "2026-12-25" })];
    const now = [task("a", { due: "2026-12-31", title: "Renamed" })];
    expect(takeBack(now, before, after)).toEqual(now);
    expect(takeBack([task("a", { due: "2026-12-25", title: "Renamed" })], before, after)).toEqual([task("a", { due: "2026-12-24", title: "Renamed" })]);
  });
});
