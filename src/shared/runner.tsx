/**
 * Keeps shared lists in step with the server for whoever is signed in. Loaded only where accounts
 * exist (App's AccountRuntime), so a copy of Listzero without them carries none of this.
 *
 * It syncs when the app opens, soon after each change, when the window comes back into view or the
 * connection returns, and every 10 seconds while a shared list is on screen (every minute otherwise),
 * so a tick on one person's phone shows on the other's within seconds.
 */
import { useEffect } from "react";
import { authClient } from "../account/client";
import { SEND_CHARS, upTo } from "../lib/batch";
import { useStore } from "../state/store-context";
import {
  applyReply,
  forgetSpace,
  freshSpace,
  loadSpace,
  pendingChanges,
  readSpace,
  registerSharedRunner,
  setSharedStatus,
  setSpace,
  settleSpace,
  type SharedReply,
} from "./space";

const ROUNDS = 10;

async function post(body: unknown): Promise<SharedReply> {
  const response = await fetch("/api/shared/sync", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as SharedReply;
}

export function SharedRunner() {
  const session = authClient.useSession();
  const userId = session.data?.user.id ?? null;
  const known = !session.isPending && !session.error;
  const pending = session.isPending;
  // Until the server has said who is signed in (and offline it can't), it is the account whose own
  // tasks are on screen: its shared lists open from the copy kept here.
  const { workspace } = useStore();
  const presumed = userId ?? (workspace.kind === "account" ? workspace.userId : null);
  const unreachable = Boolean(session.error) && !session.data;

  // Follow the session: this account's shared lists, or none.
  useEffect(() => {
    const current = readSpace();
    if (!known) {
      if (presumed && current?.userId !== presumed) setSpace(loadSpace(presumed));
      return;
    }
    if (!userId) {
      if (current) {
        forgetSpace(current.userId);
        setSpace(null);
      }
      return;
    }
    if (current?.userId !== userId) setSpace(loadSpace(userId));
  }, [known, userId, presumed]);

  // Nothing is sent until the session check works again, so say so.
  useEffect(() => {
    if (unreachable) setSharedStatus(navigator.onLine === false ? "offline" : "error");
  }, [unreachable]);

  // Pages showing a shared list wait for this, then show it or say why they can't.
  useEffect(() => {
    if (!pending) settleSpace();
  }, [pending]);

  useEffect(() => {
    if (!userId) return;
    let running: Promise<void> | null = null;
    let again = false;
    let last = 0;

    const sync = async () => {
      let failed: Record<string, string> = {};
      const rounds = async () => {
        for (let round = 0; round < ROUNDS; round++) {
          const base = freshSpace();
          if (!base || base.userId !== userId) break;
          // In batches the server takes (2,000 at most, and within SEND_CHARS); the rest go next round.
          const changes = upTo(pendingChanges(base), 1000, SEND_CHARS);
          const reply = await post({ cursors: base.cursors, changes });
          const now = freshSpace();
          if (!now || now.userId !== userId) break;
          const next = applyReply(now, base, reply, changes);
          setSpace(next);
          failed = reply.failed ?? {};
          // A list that failed is tried again with the next sync, not over and over now.
          if (Object.keys(failed).length > 0) break;
          const more = Object.values(reply.items).some((i) => i.more);
          if (!more && pendingChanges(next).length === 0) break;
        }
      };
      try {
        // One tab at a time: they share the copy on the device, and what is waiting in it.
        if (navigator.locks) await navigator.locks.request(`listzero-shared:${userId}`, rounds);
        else await rounds();
        last = Date.now();
        setSharedStatus(navigator.onLine === false ? "offline" : "ok", failed);
      } catch {
        setSharedStatus(navigator.onLine === false ? "offline" : "error");
      }
    };
    /** One at a time: asked for again meanwhile, another follows, and both askers wait for it. */
    const run = (): Promise<void> => {
      if (running) again = true;
      else {
        running = sync().then(() => {
          running = null;
          if (!again) return;
          again = false;
          return run();
        });
      }
      return running;
    };

    registerSharedRunner(run);
    void run();
    const visible = () => document.visibilityState === "visible";
    const tick = window.setInterval(() => {
      if (!visible()) return;
      const open = location.pathname.startsWith("/shared/");
      if (open || Date.now() - last > 60_000) void run();
    }, 10_000);
    const now = () => visible() && void run();
    window.addEventListener("focus", now);
    window.addEventListener("online", now);
    document.addEventListener("visibilitychange", now);
    return () => {
      registerSharedRunner(null);
      window.clearInterval(tick);
      window.removeEventListener("focus", now);
      window.removeEventListener("online", now);
      document.removeEventListener("visibilitychange", now);
    };
  }, [userId]);

  return null;
}
