/**
 * Reminders that reach a closed app (Web Push), for a signed-in account. The server sends them at
 * each task's time (server/push.ts); this device tells the server where to send them, and stops
 * when reminders are turned off, the account signs out, or someone else signs in here.
 */
import { useEffect } from "react";
import { useStore } from "../state/store-context";
import { useAccountConfig } from "./config";
import { authClient } from "./client";

const supported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** The server's key, from the URL-safe base64 it is sent in. */
function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const base64 = (key + "=".repeat((4 - (key.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const post = (path: string, body: unknown) =>
  fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });

/** This device's subscription, if any. Never waits for a service worker that may not come. */
async function current(): Promise<PushSubscription | null> {
  if (!supported()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return registration ? registration.pushManager.getSubscription() : null;
}

/** Asks for reminders on this device, sent to the signed-in account's tasks. */
async function start(publicKey: string, before: number): Promise<boolean> {
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  });
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const response = await post("/api/push/subscribe", { ...subscription.toJSON(), timeZone, before });
  return response.ok;
}

/**
 * Stops reminders reaching this device: tells the server (while still signed in) and drops the
 * subscription. Called before signing out, too.
 */
export async function stopPush(): Promise<void> {
  const stop = async () => {
    try {
      const subscription = await current();
      if (!subscription) return;
      await post("/api/push/unsubscribe", { endpoint: subscription.endpoint }).catch(() => undefined);
      await subscription.unsubscribe();
    } catch {
      // Nothing to stop, or the browser said no. The server forgets an address that stops working.
    }
  };
  // Signing out never waits on this for long.
  await Promise.race([stop(), new Promise((resolve) => window.setTimeout(resolve, 3000))]);
}

/** Whether this device gets reminders when Listzero is closed. */
export async function pushActive(): Promise<boolean> {
  try {
    return (await current()) !== null;
  } catch {
    return false;
  }
}

/** Keeps this device's reminder subscription in step with the setting and who is signed in. */
export function PushRunner() {
  const store = useStore();
  const config = useAccountConfig();
  const session = authClient.useSession();
  const userId = session.data?.user.id ?? null;
  const known = !session.isPending && !session.error;
  const before = store.data.settings.remindBefore;
  const publicKey = config?.push ?? null;

  useEffect(() => {
    if (!known || !supported()) return;
    const wanted = userId !== null && publicKey !== null && before !== null && Notification.permission === "granted";
    if (wanted) {
      void start(publicKey, before).catch(() => undefined);
    } else {
      // Off, or nobody (or no server) to send them: this device gets none.
      void current()
        .then((subscription) => subscription?.unsubscribe())
        .catch(() => undefined);
    }
  }, [known, userId, publicKey, before]);

  return null;
}
