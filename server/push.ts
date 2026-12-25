/**
 * Reminders that reach a closed app (Web Push), for signed-in accounts.
 *
 *   POST /api/push/subscribe     a device asks for reminders (its push address, time zone, minutes before)
 *   POST /api/push/unsubscribe   a device stops them
 *   GET|POST /api/reminders/run  the outside clock (cron-job.org), every minute: sends what is due
 *
 * A task's reminder is its day and time in the device's time zone, less the minutes before. One that
 * is up to 15 minutes late still goes (the clock missed a minute). Each device gets each reminder once
 * (reminder_sent); one that could not be sent is tried again the next minute.
 */
import { and, eq, inArray, lt, notExists, sql } from "drizzle-orm";
import { LATE_MS, REMIND_CHOICES, reminderText } from "../src/lib/reminders";
import { clip } from "../src/lib/text";
import type { Database } from "./auth";
import { pushSubscription, reminderSent, session, syncItem } from "./schema";

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** What a reminder says; `tag` is the same one the app uses (src/lib/reminders.ts). */
export interface PushMessage {
  title: string;
  body: string;
  tag: string;
  url: string;
}

/** Sends one reminder. "gone": the browser has dropped that address, so the server forgets it. */
export type PushSender = (target: PushTarget, message: PushMessage) => Promise<"sent" | "gone">;

export class PushError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** A device may only name a browser's own push service, so the server never posts anywhere else. */
const PUSH_SERVICE =
  /^https:\/\/(?:fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.notify\.windows\.com|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.push\.apple\.com)\//;
const KEY = /^[A-Za-z0-9_-]{8,200}$/;
/** Devices per person that get reminders. Past this, the oldest stops. */
const MAX_DEVICES = 10;

function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export interface Subscription extends PushTarget {
  timeZone: string;
  beforeMinutes: number;
}

/** Checks what a device sent: PushSubscription.toJSON() plus its time zone and minutes before. */
export function readSubscription(raw: unknown): Subscription {
  const v = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const keys = (typeof v.keys === "object" && v.keys !== null ? v.keys : {}) as Record<string, unknown>;
  const endpoint = typeof v.endpoint === "string" ? v.endpoint : "";
  const p256dh = typeof keys.p256dh === "string" ? keys.p256dh : "";
  const auth = typeof keys.auth === "string" ? keys.auth : "";
  const timeZone = typeof v.timeZone === "string" ? v.timeZone : "";
  if (endpoint.length > 1000 || !PUSH_SERVICE.test(endpoint)) {
    throw new PushError(400, "BAD_ENDPOINT", "That is not a push address from a browser");
  }
  if (!KEY.test(p256dh) || !KEY.test(auth)) throw new PushError(400, "BAD_KEYS", "The push keys are missing");
  if (timeZone.length > 64 || !validZone(timeZone)) throw new PushError(400, "BAD_TIME_ZONE", "Unknown time zone");
  if (!(REMIND_CHOICES as readonly unknown[]).includes(v.before)) {
    throw new PushError(400, "BAD_BEFORE", "Choose when to be reminded");
  }
  return { endpoint, p256dh, auth, timeZone, beforeMinutes: v.before as number };
}

/** Starts (or updates) reminders for one device of this person, for as long as `sessionId` lasts. */
export async function subscribe(db: Database, userId: string, sessionId: string, raw: unknown): Promise<void> {
  const s = readSubscription(raw);
  await db
    .insert(pushSubscription)
    .values({ ...s, userId, sessionId })
    .onConflictDoUpdate({
      target: pushSubscription.endpoint,
      // A browser reused by someone else: the address now belongs to whoever signed in last.
      set: { userId, sessionId, p256dh: s.p256dh, auth: s.auth, timeZone: s.timeZone, beforeMinutes: s.beforeMinutes },
    });
  const devices = await db
    .select({ endpoint: pushSubscription.endpoint })
    .from(pushSubscription)
    .where(eq(pushSubscription.userId, userId))
    .orderBy(sql`${pushSubscription.createdAt} desc`);
  const extra = devices.slice(MAX_DEVICES).map((d) => d.endpoint);
  if (extra.length > 0) await db.delete(pushSubscription).where(inArray(pushSubscription.endpoint, extra));
}

export async function unsubscribe(db: Database, userId: string, raw: unknown): Promise<void> {
  const v = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const endpoint = typeof v.endpoint === "string" ? v.endpoint : "";
  await db
    .delete(pushSubscription)
    .where(and(eq(pushSubscription.endpoint, endpoint), eq(pushSubscription.userId, userId)));
}

/** Reminders claimed and sent at the same time: quick, without opening hundreds of connections at once. */
const TOGETHER = 20;

const ISO_DAY = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Sends every reminder that is due now, once. Called by the outside clock every minute; safe to
 * call twice at once (each device's reminder is claimed in reminder_sent before it is sent).
 */
export async function sendDueReminders(
  db: Database,
  send: PushSender,
  now: Date = new Date(),
): Promise<{ sent: number; gone: number; failed: number }> {
  const due = sql<string>`${syncItem.data}->>'due'`;
  const time = sql<string>`${syncItem.data}->>'time'`;
  const occurrence = sql<string>`(${due}) || 'T' || (${time})`;
  // One claim for each device: two devices can want the same task at different moments.
  const claim = sql<string>`${occurrence} || ' ' || md5(${pushSubscription.endpoint})`;
  // The moment the task is due, where the device is. Checked shapes first, so a bad row can't stop the run.
  const dueAt = sql`case when ${due} ~ '^\\d{4}-\\d{2}-\\d{2}$' and ${time} ~ '^([01]\\d|2[0-3]):[0-5]\\d$'
    then ((${due}) || ' ' || (${time}))::timestamp at time zone ${pushSubscription.timeZone} end`;
  const remindAt = sql`${dueAt} - make_interval(mins => ${pushSubscription.beforeMinutes})`;
  const nowIso = now.toISOString();
  const earliest = new Date(now.getTime() - LATE_MS).toISOString();

  const rows = await db
    .select({
      endpoint: pushSubscription.endpoint,
      p256dh: pushSubscription.p256dh,
      auth: pushSubscription.auth,
      beforeMinutes: pushSubscription.beforeMinutes,
      userId: pushSubscription.userId,
      taskId: syncItem.itemId,
      title: sql<string>`${syncItem.data}->>'title'`,
      time,
      occurrence,
      claim,
    })
    .from(pushSubscription)
    .innerJoin(syncItem, and(eq(syncItem.userId, pushSubscription.userId), eq(syncItem.kind, "task")))
    .leftJoin(session, eq(session.id, pushSubscription.sessionId))
    .where(
      and(
        // Only to devices still signed in (an ended session takes its row with it; one past its
        // expiry may not have been cleared yet).
        sql`(${pushSubscription.sessionId} is null or ${session.expiresAt} > now())`,
        eq(syncItem.deleted, false),
        sql`${syncItem.data}->>'completedAt' is null`,
        // Only tasks due around today anywhere on Earth, so the times below are worked out for few rows.
        sql`${due} between ${ISO_DAY(now.getTime() - 2 * 86_400_000)} and ${ISO_DAY(now.getTime() + 2 * 86_400_000)}`,
        sql`${remindAt} <= ${nowIso}::timestamptz`,
        sql`${remindAt} > ${earliest}::timestamptz`,
        notExists(
          db
            .select({ one: sql`1` })
            .from(reminderSent)
            .where(
              and(
                eq(reminderSent.userId, pushSubscription.userId),
                eq(reminderSent.taskId, syncItem.itemId),
                eq(reminderSent.occurrence, claim),
              ),
            ),
        ),
      ),
    );

  let sent = 0;
  let gone = 0;
  let failed = 0;
  const deliver = async (row: (typeof rows)[number]) => {
    const message: PushMessage = {
      title: clip(row.title ?? "A task", 120),
      body: reminderText(row.time, row.beforeMinutes),
      tag: `task:${row.taskId}:${row.occurrence}`,
      url: `/today?task=${encodeURIComponent(row.taskId)}`,
    };
    try {
      const result = await send({ endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth }, message);
      if (result === "gone") {
        gone++;
        await db.delete(pushSubscription).where(eq(pushSubscription.endpoint, row.endpoint));
      } else {
        sent++;
      }
    } catch (caught) {
      failed++;
      console.error("[api] reminder", caught);
      // Given back, so the next minute tries again until it is too late to be of use.
      await db
        .delete(reminderSent)
        .where(and(eq(reminderSent.userId, row.userId), eq(reminderSent.taskId, row.taskId), eq(reminderSent.occurrence, row.claim)));
    }
  };
  for (let i = 0; i < rows.length; i += TOGETHER) {
    const batch = rows.slice(i, i + TOGETHER);
    const claimed = await db
      .insert(reminderSent)
      .values(batch.map((r) => ({ userId: r.userId, taskId: r.taskId, occurrence: r.claim })))
      .onConflictDoNothing()
      .returning({ userId: reminderSent.userId, taskId: reminderSent.taskId, claim: reminderSent.occurrence });
    const mine = new Set(claimed.map((c) => `${c.userId} ${c.taskId} ${c.claim}`));
    await Promise.all(batch.filter((r) => mine.has(`${r.userId} ${r.taskId} ${r.claim}`)).map(deliver));
  }

  await db.delete(reminderSent).where(lt(reminderSent.sentAt, new Date(now.getTime() - 3 * 86_400_000)));
  return { sent, gone, failed };
}
