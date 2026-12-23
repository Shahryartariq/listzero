/**
 * One sync, start to finish: send what this device changed, apply what others changed, and repeat
 * until both sides agree. Everything it touches comes in through `io`, so the same code is driven
 * by the app in the browser and by the tests against a real server.
 */
import { SEND_CHARS, upTo } from "../lib/batch";
import type { AppData } from "../lib/types";
import {
  applyChanges,
  changedBetween,
  emptyFingerprints,
  keepUnsent,
  keyOf,
  loadSyncState,
  localChanges,
  saveSyncState,
  settle,
  type Change,
  type SyncState,
} from "./engine";

/** The most changes one request carries (the server allows 2,000), and no more than SEND_CHARS of them. */
const BATCH = 1000;
const MAX_ROUNDS = 60;

export interface SyncReply {
  cursor: number;
  changes: Change[];
  more: boolean;
  reset: boolean;
}

export class SyncFailure extends Error {
  constructor(
    readonly reason: "unauthorized" | "offline" | "too-many" | "full" | "server",
    message = "",
  ) {
    super(message);
  }
}

export interface SyncIO {
  user: { id: string; email: string };
  /** The data as it is this instant. */
  read(): AppData;
  /** Puts new data in place. */
  load(next: AppData): void;
  /**
   * Writes the data to this device's storage now, and says whether that worked. What the device
   * remembers about the account is only saved after this, so it never describes tasks the device
   * failed to keep. (If it did, the next sync would read those tasks as deleted and delete them from
   * the account.)
   */
  keep?(data: AppData): boolean;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** Where this account's sync state is kept on the device (one key per account). */
  stateKey?: string;
  /** Sends a request to /api/sync. Throws SyncFailure. */
  post(body: { cursor: number; changes: Change[] }): Promise<SyncReply>;
}

export type Outcome =
  | {
      ok: true;
      /** This device had never synced with this account before. */
      first: boolean;
      /** How many of this device's items were sent to the account. */
      sent: number;
      received: number;
    }
  /** The device holds another account's data, and nobody has said what to do with it. */
  | { ok: false; reason: "other-account"; email: string }
  | { ok: false; reason: SyncFailure["reason"]; message: string };

/** What this device has that the account does not, without contacting anyone. */
export function pendingCount(io: Pick<SyncIO, "read" | "storage" | "user" | "stateKey">): number {
  const state = loadSyncState(io.storage, io.stateKey);
  if (!state || state.userId !== io.user.id) return io.read().tasks.length + io.read().lists.length;
  return localChanges(io.read(), state.known).length;
}

/**
 * Sends the changes and collects the whole answer, however many pages it takes. The pages are put in
 * place together: a list renamed after its tasks were made arrives on a later page than they do, and
 * a task whose list isn't there loses it (applyChanges), here and then in the account.
 */
async function exchange(io: SyncIO, from: number, sending: Change[]): Promise<Omit<SyncReply, "more">> {
  let reply = await io.post({ cursor: from, changes: sending });
  const changes = [...reply.changes];
  let reset = reply.reset;
  while (reply.more) {
    const next = await io.post({ cursor: reply.cursor, changes: [] });
    // Every page moves the cursor on. One that doesn't would be asked for again without end.
    if (next.more && next.cursor <= reply.cursor) throw new SyncFailure("server");
    if (next.reset) {
      // The account was replaced between two pages: what came before belongs to the old one.
      changes.length = 0;
      reset = true;
    }
    changes.push(...next.changes);
    reply = next;
  }
  return { cursor: reply.cursor, changes, reset };
}

export async function syncOnce(io: SyncIO, adopt?: "merge" | "replace"): Promise<Outcome> {
  let state: SyncState | null = loadSyncState(io.storage, io.stateKey);

  if (state && state.userId !== io.user.id) {
    // The question is only worth asking when the other account left something here.
    const here = io.read();
    const nothingHere = here.tasks.length === 0 && here.lists.length === 0;
    adopt ??= nothingHere ? "replace" : undefined;
    if (!adopt) return { ok: false, reason: "other-account", email: state.email };
    if (adopt === "replace") {
      const data = io.read();
      io.load({ ...data, tasks: [], lists: [], settings: { ...data.settings, display: {} } });
    }
    state = null;
  }

  // A first sync asks before it tells: the account's copy of anything both sides have wins,
  // and only what the account lacks is then sent.
  const first = state === null;
  let asking = first;
  let current: SyncState = state ?? { userId: io.user.id, email: io.user.email, cursor: 0, known: emptyFingerprints() };
  let sent = 0;
  let received = 0;

  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const base = io.read();
      const waiting = asking ? [] : localChanges(base, current.known);
      const sending = upTo(waiting, BATCH, SEND_CHARS);
      const { cursor, changes, reset } = await exchange(io, current.cursor, sending);

      // What this device changed and the server has not had yet stays, and goes out next round:
      // edits made while the request was away, and edits still waiting behind a full batch.
      const now = io.read();
      const told = settle(reset ? emptyFingerprints() : current.known, sending, []);
      const meanwhile = changedBetween(base, now);
      if (asking || reset) {
        io.load(applyChanges(now, changes, meanwhile));
      } else {
        const ours = keepUnsent(now, told, changes);
        // Deleted elsewhere, or new to both sides, and edited here just now: this device's version stays.
        for (const c of changes) {
          if (meanwhile.has(keyOf(c)) && (c.data === null || told[c.kind][c.id] === undefined)) ours.skip.add(keyOf(c));
        }
        io.load(applyChanges(now, ours.changes, ours.skip));
      }
      if (io.keep && !io.keep(io.read())) throw new SyncFailure("full");

      current = { ...current, cursor, known: settle(told, [], changes) };
      saveSyncState(io.storage, current, io.stateKey);
      sent += sending.length;
      received += changes.length;

      if (asking) {
        asking = false;
        continue;
      }
      if (localChanges(io.read(), current.known).length === 0) break;
    }
  } catch (error) {
    if (error instanceof SyncFailure) return { ok: false, reason: error.reason, message: error.message };
    throw error;
  }
  return { ok: true, first, sent, received };
}
