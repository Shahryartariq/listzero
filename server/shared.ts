/**
 * Shared lists: lists that several people see and change together, kept apart from everyone's own
 * tasks (see claude/listzero-shared-lists.md in the project notes).
 *
 * - A list has one owner, and members who can edit or only view. Only the owner changes who is in
 *   it, how it is shared, its name and colour, or deletes it.
 * - Someone invited by email is in the list only once they accept. Until then the invite keeps their place.
 * - Access is "restricted" (people invited by email) or "link" (anyone signed in who opens the link
 *   joins, with the link's role).
 * - Its tasks are stored once. Every change gets the list's next number (`rev`), and each member's
 *   app asks for what changed after the number it last saw, list by list.
 * - Two people changing the same task: each field keeps the latest change. A device sends which
 *   fields it changed, and only those are written over what is stored.
 * - Who pressed Start (`doingBy`) and who ticked a task off (`doneBy`) are set here, never by a device.
 *
 * Every function checks the person's role itself; app.ts only makes sure someone is signed in.
 */
import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { MAX_TASKS, readTask } from "../src/lib/backup";
import { clip } from "../src/lib/text";
import { REPLY_CHARS, upTo } from "../src/lib/batch";
import { LIST_COLORS, type ListColor, type Task } from "../src/lib/types";
import type { Database } from "./auth";
import { rateLimit, sharedInvite, sharedItem, sharedList, sharedMember, user } from "./schema";

export type Role = "owner" | "edit" | "view";
export type Access = "restricted" | "link";

/** Limits for now: plenty for a team's day, small enough to keep every sync quick. */
export const MAX_PEOPLE = 10;
export const MAX_SHARED_LISTS = 50;
export const MAX_NAME = 60;
/**
 * Invite emails one person may cause in an hour. Invites go out from Listzero's own address with a
 * name and a list name the sender chose, so without a limit they could be used to send spam.
 */
export const INVITES_PER_HOUR = 20;
const HOUR = 60 * 60 * 1000;
/** The most tasks one reply carries for one list; the app asks again for the rest. */
export const PAGE = 2000;

export class SharedError extends Error {
  constructor(
    readonly status: number,
    readonly code: "BAD_REQUEST" | "FORBIDDEN" | "NOT_FOUND" | "TOO_MANY_ITEMS" | "LIMIT" | "TOO_MANY_INVITES",
    message: string,
  ) {
    super(message);
  }
}

const bad = (message: string) => new SharedError(400, "BAD_REQUEST", message);
const forbidden = (message = "You can't do that in this list") => new SharedError(403, "FORBIDDEN", message);
const notFound = () => new SharedError(404, "NOT_FOUND", "That list doesn't exist, or you aren't in it");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[\w-]{1,64}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const newToken = () => randomBytes(16).toString("base64url");
const isRole = (v: unknown): v is "edit" | "view" => v === "edit" || v === "view";
const readName = (v: unknown) => {
  const name = typeof v === "string" ? clip(v.replace(/\s+/g, " ").trim(), MAX_NAME).trim() : "";
  if (!name) throw bad("Give the list a name");
  return name;
};
const readColor = (v: unknown): ListColor => (LIST_COLORS.includes(v as ListColor) ? (v as ListColor) : "slate");
const readListId = (v: unknown) => {
  if (typeof v !== "string" || !UUID.test(v)) throw notFound();
  return v;
};

// ---------------------------------------------------------------- what a member sees

export interface Person {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface ListInfo {
  id: string;
  name: string;
  color: ListColor;
  /** Your own role in this list. */
  role: Role;
  access: Access;
  linkRole: "edit" | "view";
  /** Only the owner gets the link (and the people waiting to join). */
  link: string | null;
  people: Person[];
  invited: { email: string; role: "edit" | "view" }[];
}

async function roleOf(db: Database, listId: string, userId: string): Promise<Role | null> {
  const [row] = await db
    .select({ role: sharedMember.role })
    .from(sharedMember)
    .where(and(eq(sharedMember.listId, listId), eq(sharedMember.userId, userId)));
  return (row?.role as Role | undefined) ?? null;
}

async function requireRole(db: Database, listId: string, userId: string, allowed: Role[]): Promise<Role> {
  const role = await roleOf(db, listId, userId);
  if (!role) throw notFound();
  if (!allowed.includes(role)) throw forbidden();
  return role;
}

/** Everything the app shows about the lists a person is in. */
export async function listsFor(db: Database, userId: string, site: string): Promise<ListInfo[]> {
  return (await readLists(db, userId, site)).map((l) => l.info);
}

/** The same, with each list's own change number. */
async function readLists(db: Database, userId: string, site: string): Promise<{ info: ListInfo; rev: number }[]> {
  const mine = await db
    .select({ listId: sharedMember.listId, role: sharedMember.role })
    .from(sharedMember)
    .where(eq(sharedMember.userId, userId));
  if (mine.length === 0) return [];
  const ids = mine.map((m) => m.listId);
  const lists = await db.select().from(sharedList).where(inArray(sharedList.id, ids)).orderBy(asc(sharedList.createdAt));
  const people = await db
    .select({ listId: sharedMember.listId, id: user.id, name: user.name, email: user.email, role: sharedMember.role })
    .from(sharedMember)
    .innerJoin(user, eq(user.id, sharedMember.userId))
    .where(inArray(sharedMember.listId, ids))
    .orderBy(asc(sharedMember.joinedAt));
  const invited = await db.select().from(sharedInvite).where(inArray(sharedInvite.listId, ids)).orderBy(asc(sharedInvite.createdAt));
  return lists.map((list) => {
    const role = mine.find((m) => m.listId === list.id)!.role as Role;
    const info: ListInfo = {
      id: list.id,
      name: list.name,
      color: readColor(list.color),
      role,
      access: list.access === "link" ? "link" : "restricted",
      linkRole: list.linkRole === "view" ? "view" : "edit",
      link: role === "owner" ? `${site}/join/${list.linkToken}` : null,
      people: people.filter((p) => p.listId === list.id).map(({ id, name, email, role: r }) => ({ id, name, email, role: r as Role })),
      invited:
        role === "owner"
          ? invited.filter((i) => i.listId === list.id).map((i) => ({ email: i.email, role: i.role === "view" ? "view" : "edit" }))
          : [],
    };
    return { info, rev: list.rev };
  });
}

/** Who is asking: invites are to an email address, and count only once it is confirmed. */
export interface Me {
  id: string;
  email: string;
  verified: boolean;
}

/** An invite waiting for this person's answer. */
export interface InviteInfo {
  listId: string;
  name: string;
  color: ListColor;
  role: "edit" | "view";
  /** The owner's name: only the owner invites. */
  from: string;
}

const addressOf = (me: Me) => me.email.trim().toLowerCase();

/**
 * The lists this person is invited to and hasn't answered yet. Nothing about a list is in their app
 * until they accept, except this. Until their address is confirmed anyone could claim it, so they
 * see none.
 */
export async function invitesFor(db: Database, me: Me): Promise<InviteInfo[]> {
  if (!me.verified) return [];
  const owner = alias(sharedMember, "owner");
  const already = alias(sharedMember, "already");
  const rows = await db
    .select({ listId: sharedList.id, name: sharedList.name, color: sharedList.color, role: sharedInvite.role, from: user.name })
    .from(sharedInvite)
    .innerJoin(sharedList, eq(sharedList.id, sharedInvite.listId))
    .innerJoin(owner, and(eq(owner.listId, sharedInvite.listId), eq(owner.role, "owner")))
    .innerJoin(user, eq(user.id, owner.userId))
    .leftJoin(already, and(eq(already.listId, sharedInvite.listId), eq(already.userId, me.id)))
    .where(and(eq(sharedInvite.email, addressOf(me)), isNull(already.userId)))
    .orderBy(asc(sharedInvite.createdAt));
  return rows.map((r) => ({ ...r, color: readColor(r.color), role: r.role === "view" ? "view" : "edit" }));
}

const inviteOf = (listId: string, me: Me) => and(eq(sharedInvite.listId, listId), eq(sharedInvite.email, addressOf(me)));

/** The role this person is invited with, or null when no invite waits for them. */
async function invitedRole(db: Database, listId: string, me: Me): Promise<"edit" | "view" | null> {
  if (!me.verified) return null;
  const [row] = await db.select({ role: sharedInvite.role }).from(sharedInvite).where(inviteOf(listId, me));
  return row ? (row.role === "view" ? "view" : "edit") : null;
}

/** Puts someone who said yes in the list, in the place their invite kept if they had one. */
async function enter(tx: Database, listId: string, me: Me, role: "edit" | "view"): Promise<void> {
  if ((await countLists(tx, me.id)) >= MAX_SHARED_LISTS) {
    throw new SharedError(409, "LIMIT", `You can be in at most ${MAX_SHARED_LISTS} shared lists`);
  }
  await tx.insert(sharedMember).values({ listId, userId: me.id, role }).onConflictDoNothing();
  if (me.verified) await tx.delete(sharedInvite).where(inviteOf(listId, me));
}

/** Says yes to an invite: the list joins the person's others. */
export async function acceptInvite(db: Database, me: Me, body: Record<string, unknown>): Promise<void> {
  const listId = readListId(body.listId);
  await inTurn(db, listId, async (tx) => {
    // Already in, for example accepted on another device a moment ago.
    if (await roleOf(tx, listId, me.id)) return;
    const role = await invitedRole(tx, listId, me);
    if (!role) throw new SharedError(404, "NOT_FOUND", "This invite was cancelled");
    await enter(tx, listId, me, role);
  });
}

/** Says no to an invite: it goes away, for the owner too. They can send another. */
export async function declineInvite(db: Database, me: Me, body: Record<string, unknown>): Promise<void> {
  const listId = readListId(body.listId);
  if (me.verified) await db.delete(sharedInvite).where(inviteOf(listId, me));
}

async function countLists(db: Database, userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(sharedMember)
    .where(eq(sharedMember.userId, userId));
  return row?.count ?? 0;
}

async function countPeople(db: Database, listId: string): Promise<number> {
  const [members] = await db.select({ count: sql<number>`count(*)::int` }).from(sharedMember).where(eq(sharedMember.listId, listId));
  const [invites] = await db.select({ count: sql<number>`count(*)::int` }).from(sharedInvite).where(eq(sharedInvite.listId, listId));
  return (members?.count ?? 0) + (invites?.count ?? 0);
}

/**
 * Changes to who is in a list take turns: `work` runs while nobody else is changing this list, so
 * what it checks (the owner, how many people) is still true when it writes.
 */
function inTurn<T>(db: Database, listId: string, work: (tx: Database, list: { name: string }) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const [list] = await tx.select({ name: sharedList.name }).from(sharedList).where(eq(sharedList.id, listId)).for("no key update");
    if (!list) throw notFound();
    return work(tx, list);
  });
}

// ---------------------------------------------------------------- owning and sharing

/** Makes a shared list, owned by the person, optionally starting with tasks (a list being turned into a shared one). */
export async function createList(db: Database, userId: string, body: Record<string, unknown>): Promise<string> {
  const name = readName(body.name);
  const color = readColor(body.color);
  if ((await countLists(db, userId)) >= MAX_SHARED_LISTS) {
    throw new SharedError(409, "LIMIT", `You can be in at most ${MAX_SHARED_LISTS} shared lists`);
  }
  const tasks = Array.isArray(body.tasks) ? body.tasks : [];
  if (tasks.length > MAX_TASKS) throw new SharedError(413, "TOO_MANY_ITEMS", `A list holds at most ${MAX_TASKS} tasks`);
  return db.transaction(async (tx) => {
    const [list] = await tx.insert(sharedList).values({ name, color, linkToken: newToken() }).returning({ id: sharedList.id });
    const listId = list!.id;
    await tx.insert(sharedMember).values({ listId, userId, role: "owner" });
    let rev = 0;
    const rows = tasks
      .map((raw) => readTask(raw, null))
      .filter((t): t is Task => t !== null)
      .map((t) => ({ listId, itemId: t.id, data: stamp({ ...t, listId }, userId, t), rev: ++rev, updatedBy: userId }));
    for (let i = 0; i < rows.length; i += 500) await tx.insert(sharedItem).values(rows.slice(i, i + 500)).onConflictDoNothing();
    await tx.update(sharedList).set({ rev }).where(eq(sharedList.id, listId));
    return listId;
  });
}

/** Name, colour, who can join, the link's role, a new link. Owner only. */
export async function updateList(db: Database, userId: string, body: Record<string, unknown>): Promise<void> {
  const listId = readListId(body.listId);
  await requireRole(db, listId, userId, ["owner"]);
  const patch: Partial<typeof sharedList.$inferInsert> = {};
  if (body.name !== undefined) patch.name = readName(body.name);
  if (body.color !== undefined) patch.color = readColor(body.color);
  if (body.access !== undefined) {
    if (body.access !== "restricted" && body.access !== "link") throw bad("access is restricted or link");
    patch.access = body.access;
  }
  if (body.linkRole !== undefined) {
    if (!isRole(body.linkRole)) throw bad("linkRole is edit or view");
    patch.linkRole = body.linkRole;
  }
  if (body.newLink === true) patch.linkToken = newToken();
  if (Object.keys(patch).length > 0) await db.update(sharedList).set(patch).where(eq(sharedList.id, listId));
}

/**
 * Invites someone by email. The invite waits until they accept or decline it, with an account or
 * without one yet, so this can't be used to put a list in someone's app, or to find out who has an
 * account. For someone already in the list it changes their role. Returns the address to email.
 */
export async function invite(
  db: Database,
  userId: string,
  body: Record<string, unknown>,
): Promise<{ email: string; listName: string } | null> {
  const listId = readListId(body.listId);
  return inTurn(db, listId, async (tx, list) => {
    await requireRole(tx, listId, userId, ["owner"]);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!EMAIL.test(email)) throw bad("That doesn't look like an email address");
    const role = isRole(body.role) ? body.role : "edit";
    const [person] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(sql`lower(${user.email})`, email));

    if (person?.id === userId) throw bad("That's you");
    if (person && (await roleOf(tx, listId, person.id))) {
      await tx.update(sharedMember).set({ role }).where(and(eq(sharedMember.listId, listId), eq(sharedMember.userId, person.id), sql`${sharedMember.role} <> 'owner'`));
      return null;
    }
    const theirInvite = and(eq(sharedInvite.listId, listId), eq(sharedInvite.email, email));
    const [waiting] = await tx.select({ createdAt: sharedInvite.createdAt }).from(sharedInvite).where(theirInvite);
    // Someone already waiting has their place.
    if (!waiting && (await countPeople(tx, listId)) >= MAX_PEOPLE) {
      throw new SharedError(409, "LIMIT", `A shared list holds at most ${MAX_PEOPLE} people`);
    }
    // Asked again for someone still waiting: their role changes, and they get no second email the same day.
    if (waiting && Date.now() - new Date(waiting.createdAt).getTime() < 24 * HOUR) {
      await tx.update(sharedInvite).set({ role }).where(theirInvite);
      return null;
    }
    await takeInviteSlot(tx, userId);
    await tx
      .insert(sharedInvite)
      .values({ listId, email, role })
      .onConflictDoUpdate({ target: [sharedInvite.listId, sharedInvite.email], set: { role, createdAt: sql`now()` } });
    return { email, listName: list.name };
  });
}

/**
 * Counts one invite email against the sender's hourly allowance (kept in the database, since each
 * server instance has its own memory), or refuses it.
 */
async function takeInviteSlot(db: Database, userId: string): Promise<void> {
  const now = Date.now();
  const [row] = await db
    .insert(rateLimit)
    .values({ key: `listzero:invite:${userId}`, count: 1, lastRequest: now })
    .onConflictDoUpdate({
      target: rateLimit.key,
      // A new hour starts the count again; within the hour each invite adds one.
      set: {
        count: sql`case when ${rateLimit.lastRequest} < ${now - HOUR} then 1 else ${rateLimit.count} + 1 end`,
        lastRequest: sql`case when ${rateLimit.lastRequest} < ${now - HOUR} then ${now} else ${rateLimit.lastRequest} end`,
      },
    })
    .returning({ count: rateLimit.count });
  if ((row?.count ?? 0) > INVITES_PER_HOUR) {
    throw new SharedError(429, "TOO_MANY_INVITES", "You've sent a lot of invites. Try again in an hour, or share a link.");
  }
}

/** Changes someone's role, makes them the owner, or takes them (or a waiting invite) out. Owner only. */
export async function changeMember(db: Database, userId: string, body: Record<string, unknown>): Promise<void> {
  const listId = readListId(body.listId);
  await inTurn(db, listId, async (tx) => {
    await requireRole(tx, listId, userId, ["owner"]);
    if (typeof body.email === "string") {
      // A waiting invite.
      await tx.delete(sharedInvite).where(and(eq(sharedInvite.listId, listId), eq(sharedInvite.email, body.email.trim().toLowerCase())));
      return;
    }
    const target = typeof body.userId === "string" && UUID.test(body.userId) ? body.userId : null;
    if (!target || target === userId) throw bad("Choose someone else in the list");
    if (!(await roleOf(tx, listId, target))) throw notFound();
    const member = (id: string) => and(eq(sharedMember.listId, listId), eq(sharedMember.userId, id));
    if (body.remove === true) {
      await tx.delete(sharedMember).where(member(target));
      return;
    }
    if (body.role === "owner") {
      await tx.update(sharedMember).set({ role: "edit" }).where(member(userId));
      await tx.update(sharedMember).set({ role: "owner" }).where(member(target));
      return;
    }
    if (!isRole(body.role)) throw bad("role is owner, edit or view");
    await tx.update(sharedMember).set({ role: body.role }).where(member(target));
  });
}

/** Takes the list out of your sidebar. The owner has to hand it on, or delete it, first. */
export async function leave(db: Database, userId: string, body: Record<string, unknown>): Promise<void> {
  const listId = readListId(body.listId);
  await inTurn(db, listId, async (tx) => {
    const role = await requireRole(tx, listId, userId, ["edit", "view", "owner"]);
    if (role === "owner") throw forbidden("Make someone else the owner first, or delete the list");
    await tx.delete(sharedMember).where(and(eq(sharedMember.listId, listId), eq(sharedMember.userId, userId)));
  });
}

/** Deletes the list and its tasks for everyone. Owner only. */
export async function deleteList(db: Database, userId: string, body: Record<string, unknown>): Promise<void> {
  const listId = readListId(body.listId);
  await requireRole(db, listId, userId, ["owner"]);
  await db.delete(sharedList).where(eq(sharedList.id, listId));
}

/**
 * The lists someone owns go with their account: without an owner, nobody could manage them. Lists
 * they are only in just lose them (that row goes with the account).
 */
export async function deleteOwnedLists(db: Database, userId: string): Promise<number> {
  const owned = await db
    .select({ listId: sharedMember.listId })
    .from(sharedMember)
    .where(and(eq(sharedMember.userId, userId), eq(sharedMember.role, "owner")));
  if (owned.length === 0) return 0;
  await db.delete(sharedList).where(inArray(sharedList.id, owned.map((o) => o.listId)));
  return owned.length;
}

// ---------------------------------------------------------------- joining by link

const TOKEN = /^[\w-]{16,64}$/;

async function listByToken(db: Database, token: unknown) {
  if (typeof token !== "string" || !TOKEN.test(token)) throw notFound();
  const [list] = await db.select().from(sharedList).where(eq(sharedList.linkToken, token));
  if (!list) throw notFound();
  return list;
}

/** What the join page shows before someone joins: the list's name and owner, if the link is on or they are invited. */
export async function peek(db: Database, me: Me, body: Record<string, unknown>) {
  const list = await listByToken(db, body.token);
  const role = await roleOf(db, list.id, me.id);
  const invited = role ? null : await invitedRole(db, list.id, me);
  if (!role && !invited && list.access !== "link") throw notFound();
  const [owner] = await db
    .select({ name: user.name })
    .from(sharedMember)
    .innerJoin(user, eq(user.id, sharedMember.userId))
    .where(and(eq(sharedMember.listId, list.id), eq(sharedMember.role, "owner")));
  return { listId: list.id, name: list.name, owner: owner?.name ?? "", role: role ?? invited ?? (list.linkRole === "view" ? "view" : "edit"), member: role !== null };
}

/**
 * Joins by link. Pressing Join there is the yes an invite asks for, so someone invited comes in with
 * the role the owner chose for them, and isn't asked again. Someone already in keeps their role.
 */
export async function join(db: Database, me: Me, body: Record<string, unknown>): Promise<string> {
  const list = await listByToken(db, body.token);
  return inTurn(db, list.id, async (tx) => {
    if (await roleOf(tx, list.id, me.id)) return list.id;
    const invited = await invitedRole(tx, list.id, me);
    if (!invited) {
      if (list.access !== "link") throw notFound();
      if ((await countPeople(tx, list.id)) >= MAX_PEOPLE) throw new SharedError(409, "LIMIT", `A shared list holds at most ${MAX_PEOPLE} people`);
    }
    await enter(tx, list.id, me, invited ?? (list.linkRole === "view" ? "view" : "edit"));
    return list.id;
  });
}

// ---------------------------------------------------------------- sync

export interface SharedChange {
  listId: string;
  id: string;
  /** The task, or null when it was deleted. */
  data: Task | null;
  /** The fields this device changed. Only these are written over what is stored. Absent: all of them. */
  fields?: string[];
}

export interface SharedSyncRequest {
  /** The last number seen, list by list. A list not mentioned starts from 0. */
  cursors: Record<string, number>;
  changes: SharedChange[];
}

export interface SharedSyncReply {
  lists: ListInfo[];
  /** List by list: the number to send next time, and what changed after the one that was sent. */
  items: Record<string, { cursor: number; changes: { id: string; data: Task | null }[]; more: boolean; reset: boolean }>;
  /** Lists that could not be synced this time, with why. Left out when there are none. */
  failed?: Record<string, string>;
}

const FIELDS = new Set<string>([
  "title", "notes", "due", "time", "priority", "estimate", "steps", "repeat", "repeatDay", "doing", "doingBy", "completedAt", "order", "createdAt",
]);

export function readSharedSync(raw: unknown): SharedSyncRequest {
  if (typeof raw !== "object" || raw === null) throw bad("Expected an object");
  const body = raw as Record<string, unknown>;
  const cursors: Record<string, number> = {};
  if (typeof body.cursors === "object" && body.cursors !== null) {
    for (const [listId, cursor] of Object.entries(body.cursors as Record<string, unknown>)) {
      if (UUID.test(listId) && typeof cursor === "number" && Number.isSafeInteger(cursor) && cursor >= 0) cursors[listId] = cursor;
    }
  }
  if (!Array.isArray(body.changes)) throw bad("changes must be a list");
  if (body.changes.length > PAGE) throw new SharedError(413, "TOO_MANY_ITEMS", `Send at most ${PAGE} changes at a time`);
  const byKey = new Map<string, SharedChange>();
  for (const entry of body.changes) {
    if (typeof entry !== "object" || entry === null) continue;
    const { listId, id, data, fields } = entry as Record<string, unknown>;
    if (typeof listId !== "string" || !UUID.test(listId) || typeof id !== "string" || !ID.test(id)) continue;
    const named = Array.isArray(fields) ? fields.filter((f): f is string => typeof f === "string" && FIELDS.has(f)) : undefined;
    if (data === null) {
      byKey.set(`${listId}:${id}`, { listId, id, data: null });
      continue;
    }
    const task = readTask(data, null);
    if (!task || task.id !== id) continue;
    byKey.set(`${listId}:${id}`, { listId, id, data: task, ...(named ? { fields: named } : {}) });
  }
  return { cursors, changes: [...byKey.values()] };
}

/**
 * Who pressed Start and who ticked it off, set from what changed and who changed it. `claim` is true
 * when this change is about who is doing it (Start, or taking a task over from someone).
 */
function stamp(next: Task, userId: string, before: Task | null, claim = true): Task {
  // What a device says about who did it is ignored: it is worked out here.
  const task: Task = { ...next };
  delete task.doingBy;
  delete task.doneBy;
  const doing = task.doing && task.completedAt === null;
  const startedNow = doing && !(before?.doing && before.completedAt === null);
  const doneNow = task.completedAt !== null && before?.completedAt == null;
  return {
    ...task,
    ...(doing ? { doingBy: startedNow || claim || !before?.doingBy ? userId : before.doingBy } : {}),
    ...(task.completedAt !== null ? { doneBy: doneNow || !before?.doneBy ? userId : before.doneBy } : {}),
  };
}

type Page = SharedSyncReply["items"][string];

/** Writes one device's changes to a list, together, and returns the list's new change number. */
async function writeChanges(tx: Database, listId: string, userId: string, changes: SharedChange[]): Promise<number> {
  // Locking the list's row makes members who write at once take turns, so no change number is used twice.
  const [row] = await tx.select({ rev: sharedList.rev }).from(sharedList).where(eq(sharedList.id, listId)).for("update");
  if (!row) throw notFound();
  let rev = row.rev;
  const stored = new Map(
    (
      await tx
        .select({ id: sharedItem.itemId, data: sharedItem.data, deleted: sharedItem.deleted })
        .from(sharedItem)
        .where(and(eq(sharedItem.listId, listId), inArray(sharedItem.itemId, changes.map((c) => c.id))))
    ).map((r) => [r.id, r]),
  );
  const rows: (typeof sharedItem.$inferInsert)[] = [];
  for (const change of changes) {
    const found = stored.get(change.id);
    const current = found && !found.deleted ? readTask(found.data, null) : null;
    let data: Task | null = null;
    if (change.data) {
      // Only the fields this device changed go over what is stored; the rest stay as others left them.
      const merged: Task =
        current && change.fields
          ? { ...current, ...Object.fromEntries(change.fields.map((f) => [f, (change.data as unknown as Record<string, unknown>)[f]])) }
          : change.data;
      const checked = readTask({ ...merged, listId }, null);
      if (!checked) continue;
      if (found?.deleted && change.fields) continue; // Deleted by someone else meanwhile: it stays deleted.
      const claim = !change.fields || change.fields.includes("doing") || change.fields.includes("doingBy");
      data = stamp(checked, userId, current, claim);
    }
    rows.push({ listId, itemId: change.id, data, deleted: data === null, rev: ++rev, updatedBy: userId });
  }
  for (let i = 0; i < rows.length; i += 500) {
    await tx
      .insert(sharedItem)
      .values(rows.slice(i, i + 500))
      .onConflictDoUpdate({
        target: [sharedItem.listId, sharedItem.itemId],
        set: { data: sql`excluded.data`, deleted: sql`excluded.deleted`, rev: sql`excluded.rev`, updatedBy: userId, updatedAt: sql`now()` },
      });
  }
  await tx.update(sharedList).set({ rev }).where(eq(sharedList.id, listId));
  const [count] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(sharedItem)
    .where(and(eq(sharedItem.listId, listId), eq(sharedItem.deleted, false)));
  if ((count?.count ?? 0) > MAX_TASKS) throw new SharedError(413, "TOO_MANY_ITEMS", `A list holds at most ${MAX_TASKS} tasks`);
  return rev;
}

/** Writes a device's changes (where it may) and sends back what changed in every list it is in. */
export async function syncShared(
  db: Database,
  userId: string,
  request: SharedSyncRequest,
  site: string,
): Promise<SharedSyncReply> {
  const lists = await readLists(db, userId, site);
  const changesOf = new Map<string, SharedChange[]>();
  for (const change of request.changes) {
    const own = changesOf.get(change.listId);
    if (own) own.push(change);
    else changesOf.set(change.listId, [change]);
  }
  const items: SharedSyncReply["items"] = {};
  // What one reply may still carry, across all lists (see src/lib/batch.ts).
  let room = REPLY_CHARS;
  const failed: Record<string, string> = {};

  /**
   * What changed after the number this device last saw. `rev` was read before the tasks are, and a
   * change is saved together with its number, so every change up to `rev` is found without a lock.
   * One saved in between is sent now and once more next time, which does no harm.
   */
  const changedSince = async (from: Database, listId: string, before: number, rev: number): Promise<Page> => {
    const sent = request.cursors[listId] ?? 0;
    const reset = sent > before;
    const cursor = reset ? 0 : sent;
    // Nothing new: most lists, most of the time.
    if (cursor === rev) return { cursor: rev, changes: [], more: false, reset };
    // A reply that is already full leaves this list for the next round: its rows are newer than the cursor.
    if (room <= 0) return { cursor, changes: [], more: true, reset };
    const found = await from
      .select({ id: sharedItem.itemId, data: sharedItem.data, deleted: sharedItem.deleted, rev: sharedItem.rev })
      .from(sharedItem)
      .where(and(eq(sharedItem.listId, listId), gt(sharedItem.rev, cursor)))
      .orderBy(asc(sharedItem.rev))
      .limit(PAGE + 1);
    const size = (r: (typeof found)[number]) => JSON.stringify(r.data ?? null).length + 80;
    const page = upTo(found, PAGE, room, size);
    const more = found.length > page.length;
    for (const r of page) room -= size(r);
    return {
      cursor: more ? (page.at(-1)?.rev ?? cursor) : rev,
      changes: page.map((r) => ({ id: r.id, data: r.deleted ? null : readTask(r.data, null) })),
      more,
      reset,
    };
  };

  // One list that can't be synced (it is full, say) must not keep the others from it.
  let first: unknown;
  for (const { info, rev } of lists) {
    const changes = info.role === "view" ? [] : (changesOf.get(info.id) ?? []);
    try {
      items[info.id] =
        changes.length > 0
          ? await db.transaction(async (tx) => {
              const after = await writeChanges(tx, info.id, userId, changes);
              return changedSince(tx, info.id, rev, after);
            })
          : await changedSince(db, info.id, rev, rev);
    } catch (error) {
      first ??= error;
      failed[info.id] = error instanceof SharedError ? error.message : "something went wrong";
      if (!(error instanceof SharedError)) console.error("[shared] one list failed", error);
    }
  }
  // Nothing worked: that is the whole request failing, and is reported as such.
  if (lists.length > 0 && Object.keys(failed).length === lists.length) throw first;
  return { lists: lists.map((l) => l.info), items, ...(Object.keys(failed).length > 0 ? { failed } : {}) };
}
