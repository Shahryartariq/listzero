/**
 * Shared lists on this device: the lists a signed-in person is in, their tasks, and what has not
 * reached the server yet. They live apart from the person's own tasks (the store), so nothing here
 * ever shows up in Today, Inbox, Upcoming, Focus or Done.
 *
 * A copy is kept per account (`listzero:shared:<id>`), so shared lists open offline and changes made
 * offline are sent later. The runner (SharedRunner, loaded only where accounts exist) does the
 * talking to the server; this module holds the state and the pure parts of sync.
 */
import { useSyncExternalStore } from "react";
import { useAccountConfig } from "../account/config";
import { readTask, safeStorage } from "../lib/backup";
import type { ListColor, Task, TaskList } from "../lib/types";

export type Role = "owner" | "edit" | "view";

export interface Person {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface SharedList {
  id: string;
  name: string;
  color: ListColor;
  role: Role;
  access: "restricted" | "link";
  linkRole: "edit" | "view";
  link: string | null;
  people: Person[];
  invited: { email: string; role: "edit" | "view" }[];
}

/** A list someone wants to share with this person, waiting for their yes or no. */
export interface SharedInvite {
  listId: string;
  name: string;
  color: ListColor;
  role: "edit" | "view";
  /** Who invites them. */
  from: string;
}

export interface Space {
  userId: string;
  lists: SharedList[];
  invites: SharedInvite[];
  tasks: Task[];
  /** The last change number seen, list by list. */
  cursors: Record<string, number>;
  /** Each task as the server last sent it, by `${listId}:${taskId}`: what local changes are measured against. */
  known: Record<string, Task>;
}

export interface SharedChange {
  listId: string;
  id: string;
  data: Task | null;
  fields?: string[];
}

export interface SharedReply {
  lists: SharedList[];
  /** Left out by a server from before invites were asked about. */
  invites?: SharedInvite[];
  items: Record<string, { cursor: number; changes: { id: string; data: Task | null }[]; more: boolean; reset: boolean }>;
  /** Lists that could not be synced this time, with why, while the others were. */
  failed?: Record<string, string>;
}

const PREFIX = "listzero:shared:";
export const spaceKey = (userId: string) => `${PREFIX}${userId}`;
const keyOf = (listId: string, id: string) => `${listId}:${id}`;

/** The fields a person can change, in the order they are compared. */
const FIELDS = [
  "title", "notes", "due", "time", "priority", "estimate", "steps", "repeat", "repeatDay", "doing", "doingBy", "completedAt", "order", "createdAt",
] as const;

// ---------------------------------------------------------------- state

let space: Space | null = null;
const listeners = new Set<() => void>();
/** The copy on the device as this tab last wrote or read it: anything else there came from another tab. */
let onDevice: string | null = null;
/** Full storage: what this tab holds is newer than the copy on the device. */
let unsaved = false;

export function readSpace(): Space | null {
  return space;
}

/**
 * The state with what another tab wrote since. Tabs share one copy on the device, so every change
 * starts from it: a tab that built on its own older state would write over the other tab's changes.
 */
export function freshSpace(): Space | null {
  if (!space || unsaved) return space;
  let raw: string | null = null;
  try {
    raw = safeStorage()?.getItem(spaceKey(space.userId)) ?? null;
  } catch {
    /* unreadable: this tab's own state is what there is */
  }
  if (raw === null || raw === onDevice) return space;
  onDevice = raw;
  space = loadSpace(space.userId);
  for (const listener of listeners) listener();
  return space;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (space && e.key === spaceKey(space.userId)) freshSpace();
  });
}

/** Puts a new state in place, keeps it on the device, and tells the screen. */
export function setSpace(next: Space | null) {
  if (next?.userId !== space?.userId) checked = false;
  space = next;
  if (next) {
    try {
      const text = JSON.stringify(next);
      const storage = safeStorage();
      if (!storage) throw new Error("nowhere to keep it");
      storage.setItem(spaceKey(next.userId), text);
      onDevice = text;
      unsaved = false;
    } catch {
      /* Full storage: it still works for this visit, and the server has everything already sent. */
      unsaved = true;
    }
  }
  for (const listener of listeners) listener();
}

/** True when the browser had no room for the last change to a shared list: it is only in this tab. */
export function useSpaceUnsaved(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => unsaved,
    () => false,
  );
}

export function useSpace(): Space | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => space,
    () => null,
  );
}

// Until the app knows who is signed in, "no shared lists" can't be told apart from "not loaded yet".
let settled = false;

/** Called once it is known who is signed in (or that nobody is). */
export function settleSpace() {
  if (settled) return;
  settled = true;
  for (const listener of listeners) listener();
}

/** True while it isn't known yet whether this person has shared lists: pages wait instead of saying no. */
export function useSpaceLoading(): boolean {
  const config = useAccountConfig();
  const known = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => settled,
  );
  if (config === null) return true;
  return config.accounts === true && !known;
}

/** Whether the server has been asked about this account's shared lists since the page opened, with an answer or not. */
let checked = false;

/** True until then: a list or an invite that isn't here may simply not have arrived yet. */
export function useSpaceUnchecked(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => space !== null && !checked,
    () => false,
  );
}

const emptySpace = (userId: string): Space => ({ userId, lists: [], invites: [], tasks: [], cursors: {}, known: {} });

/** This account's copy from the device, checked, or an empty one. */
export function loadSpace(userId: string): Space {
  try {
    const raw = safeStorage()?.getItem(spaceKey(userId));
    if (!raw) return emptySpace(userId);
    const v = JSON.parse(raw) as Partial<Space>;
    const tasks = Array.isArray(v.tasks) ? v.tasks.map((t) => readTask(t, null)).filter((t): t is Task => t !== null) : [];
    const known: Record<string, Task> = {};
    for (const [key, t] of Object.entries(v.known ?? {})) {
      const task = readTask(t, null);
      if (task) known[key] = task;
    }
    return {
      userId,
      lists: Array.isArray(v.lists) ? (v.lists as SharedList[]) : [],
      invites: Array.isArray(v.invites) ? v.invites : [],
      tasks,
      cursors: typeof v.cursors === "object" && v.cursors ? (v.cursors as Record<string, number>) : {},
      known,
    };
  } catch {
    return emptySpace(userId);
  }
}

/** Forgets an account's copy (signing out), unless it holds changes the server hasn't had. */
export function forgetSpace(userId: string) {
  const copy = loadSpace(userId);
  if (pendingChanges(copy).length > 0) return;
  try {
    safeStorage()?.removeItem(spaceKey(userId));
  } catch {
    /* nothing to do */
  }
}

// ---------------------------------------------------------------- sync, the pure parts

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What this device changed since the server last sent each task: new, changed (with which fields) or deleted. */
export function pendingChanges(s: Space): SharedChange[] {
  const changes: SharedChange[] = [];
  const here = new Set<string>();
  // The server ignores anything sent to a list someone can only view, so nothing is sent from one.
  const viewOnly = new Set(s.lists.filter((l) => l.role === "view").map((l) => l.id));
  for (const task of s.tasks) {
    const listId = task.listId;
    if (!listId || viewOnly.has(listId)) continue;
    const key = keyOf(listId, task.id);
    here.add(key);
    const before = s.known[key];
    if (!before) {
      changes.push({ listId, id: task.id, data: task });
      continue;
    }
    const fields = FIELDS.filter((f) => !same(task[f], before[f]));
    if (fields.length > 0) changes.push({ listId, id: task.id, data: task, fields });
  }
  for (const key of Object.keys(s.known)) {
    if (here.has(key)) continue;
    const [listId = "", id = ""] = key.split(":");
    if (s.lists.some((l) => l.id === listId) && !viewOnly.has(listId)) changes.push({ listId, id, data: null });
  }
  return changes;
}

/**
 * Takes in the server's reply. `base` is the state the request was built from and `sent` the changes
 * it carried. What was changed here and not sent (while the request was away, or left for the next
 * one because this one was full) stays, field by field, and goes out with the next sync.
 */
export function applyReply(now: Space, base: Space, reply: SharedReply, sent: SharedChange[] = pendingChanges(base)): Space {
  // A list made or joined here since the request left isn't in the reply yet. It isn't gone.
  const before = new Set([...base.lists, ...reply.lists].map((l) => l.id));
  const lists = [...reply.lists, ...now.lists.filter((l) => !before.has(l.id))];
  const inList = new Set(lists.map((l) => l.id));
  // Answered here since the request left: the reply doesn't know yet, and must not bring the invite back.
  const waiting = new Set(now.invites.map((i) => i.listId));
  const answered = new Set(base.invites.map((i) => i.listId).filter((id) => !waiting.has(id)));
  const invites = (reply.invites ?? []).filter((i) => !answered.has(i.listId) && !inList.has(i.listId));
  // By list and id, so a long reply doesn't look through every task for each change.
  const byKey = new Map<string, Task>();
  for (const t of now.tasks) if (t.listId && inList.has(t.listId)) byKey.set(keyOf(t.listId, t.id), t);
  const known = Object.fromEntries(Object.entries(now.known).filter(([key]) => inList.has(key.split(":")[0] ?? "")));
  const cursors: Record<string, number> = {};
  for (const list of lists) cursors[list.id] = now.cursors[list.id] ?? 0;

  const baseTasks = new Map(base.tasks.map((t) => [keyOf(t.listId ?? "", t.id), t]));
  const told = new Set(sent.map((c) => keyOf(c.listId, c.id)));
  for (const [listId, page] of Object.entries(reply.items)) {
    if (!inList.has(listId)) continue;
    cursors[listId] = page.cursor;
    for (const change of page.changes) {
      const key = keyOf(listId, change.id);
      const local = byKey.get(key);
      if (change.data === null) {
        delete known[key];
        // Edited here since the request left: it comes back, with the next sync.
        if (same(local, baseTasks.get(key))) byKey.delete(key);
        continue;
      }
      const server: Task = { ...change.data, listId };
      // What the server has had from here: this task as it was sent, or as it was last received.
      const had = told.has(key) ? baseTasks.get(key) : now.known[key];
      known[key] = server;
      // Deleted here, and the server doesn't know yet: it stays deleted.
      if (!local && (now.known[key] || baseTasks.has(key))) continue;
      if (local && !same(local, had)) {
        // Keep the fields changed here that it hasn't had; take the rest from the server.
        const mine = FIELDS.filter((f) => !same(local[f], had?.[f]));
        byKey.set(key, { ...server, ...Object.fromEntries(mine.map((f) => [f, local[f]])) } as Task);
      } else {
        byKey.set(key, server);
      }
    }
  }
  let tasks = [...byKey.values()];
  // A list this person can only view (made view-only while edits here waited) shows what the server
  // has: edits made here can't be sent, and kept they would wait forever.
  const viewOnly = new Set(lists.filter((l) => l.role === "view").map((l) => l.id));
  if (viewOnly.size > 0) {
    const listOf = (key: string) => key.slice(0, key.indexOf(":"));
    const kept = tasks
      .filter((t) => !t.listId || !viewOnly.has(t.listId) || known[keyOf(t.listId, t.id)])
      .map((t) => (t.listId && viewOnly.has(t.listId) ? known[keyOf(t.listId, t.id)]! : t));
    const here = new Set(kept.map((t) => keyOf(t.listId ?? "", t.id)));
    const missing = Object.entries(known)
      .filter(([key]) => viewOnly.has(listOf(key)) && !here.has(key))
      .map(([, t]) => t);
    tasks = [...kept, ...missing];
  }
  return { ...now, lists, invites, tasks, known, cursors };
}

/** A shared list, shaped like one of the person's own lists, for the screens that show lists. */
export const asTaskList = (list: SharedList): TaskList => ({ id: list.id, name: list.name, color: list.color, createdAt: 0 });

/** How many others are in a list, in words. */
export const sharedWith = (others: number) =>
  others <= 0 ? "Shared with nobody yet" : `Shared with ${others} ${others === 1 ? "person" : "people"}`;

/** "Abdullah is on it", "You are on it". */
export const onItLabel = (name: string) => `${name} ${name === "You" ? "are" : "is"} on it`;

/** "Done by Abdullah", "Done by you". */
export const doneByLabel = (name: string) => `Done by ${name === "You" ? "you" : name}`;

/** Someone's first name, for "Abdullah is on it". */
export function nameOf(s: Space | null, userId: string | undefined): string {
  if (!s || !userId) return "Someone";
  if (userId === s.userId) return "You";
  for (const list of s.lists) {
    const person = list.people.find((p) => p.id === userId);
    if (!person) continue;
    // "abdullah khan" → "Abdullah"; no name → the start of the email address.
    const first = (person.name.trim() || person.email.split(/[@._+-]/)[0] || "").split(/\s+/)[0] ?? "";
    return first ? first[0]!.toUpperCase() + first.slice(1) : "Someone";
  }
  return "Someone";
}

// ---------------------------------------------------------------- talking to the server

/** "ok" after a sync that worked; "offline" or "error" when the last one didn't (changes wait here). */
export type SharedStatus = "ok" | "offline" | "error";
let status: SharedStatus = "ok";
const statusListeners = new Set<() => void>();

/** Lists the server could not sync while it could the others, with why. */
let failed: Record<string, string> = {};

export function setSharedStatus(next: SharedStatus, lists: Record<string, string> = {}) {
  if (!checked) {
    checked = true;
    for (const listener of listeners) listener();
  }
  if (next === status && same(lists, failed)) return;
  status = next;
  failed = lists;
  for (const listener of statusListeners) listener();
}

export function useSharedStatus(): SharedStatus {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    () => status,
  );
}

/** Why this list alone could not be synced, or null. */
export function useListProblem(listId: string): string | null {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    () => failed[listId] ?? null,
  );
}

let runner: (() => Promise<void>) | null = null;
let timer: number | undefined;

export const registerSharedRunner = (next: (() => Promise<void>) | null) => {
  runner = next;
};

/** Sends what is waiting now, and resolves when that sync has ended (well or not). */
export const syncSharedNow = async (): Promise<void> => {
  await runner?.();
};

/** Asks for a sync soon. Changes made in quick succession go out together. */
export function requestSharedSync(delay = 600) {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void runner?.(), delay);
}

/** A shared-list request that failed: `status` is the server's answer, 0 when it couldn't be reached. */
export class SharedCallError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

/** Calls one of the /api/shared actions, takes in the lists it sends back, and syncs. */
export async function callShared<T = Record<string, unknown>>(action: string, body: Record<string, unknown>): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/shared/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
  } catch {
    throw new SharedCallError("You're offline. Try again when you're connected.");
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new SharedCallError(typeof data.message === "string" ? data.message : "That didn't work. Try again.", response.status);
  }
  const current = freshSpace();
  if (current && Array.isArray(data.lists)) {
    setSpace({
      ...current,
      lists: data.lists as SharedList[],
      invites: Array.isArray(data.invites) ? (data.invites as SharedInvite[]) : current.invites,
    });
  }
  requestSharedSync(0);
  return data as T;
}
