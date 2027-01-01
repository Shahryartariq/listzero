/** Keeps the page up to date: live while it is in view, a check every 15 seconds if live isn't available. */
import { useCallback, useEffect, useState } from "react";
import { honest } from "./say";
import type { Snapshot } from "./types";

const signIn = () => window.location.assign("/manager/login");

export async function ask<T>(path: string): Promise<T> {
  const response = await fetch(`/api/manager/${path}`);
  if (response.status === 401) signIn();
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as T;
}

/** Sends one command. Returns what went wrong, or null. */
export async function tell(command: Record<string, unknown>, shown = false): Promise<string | null> {
  try {
    const response = await fetch("/api/manager/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command) });
    if (response.status === 401) signIn();
    if (response.ok) return null;
    const { code, message } = (await response.json()) as { code?: string; message?: string };
    if (code !== "CHECK_AGAIN") return message ?? "That didn't work. Try again.";
    // A yes needs a fresh passkey. Whoever uses a password and a code goes to the sign-in page instead.
    if (shown || !(await (await import("./again")).showPasskey())) return AGAIN;
    return await tell(command, true);
  } catch {
    return "Listzero can't be reached. Nothing was sent.";
  }
}
export const AGAIN = "Your passkey wasn't used, so nothing was sent.";

/** Something a page reads once, and again whenever something new happened. */
export function useFresh<T>(path: string, newest: number): { data: T | null; lost: boolean } {
  const [got, setGot] = useState<{ path: string; data: T } | null>(null);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let gone = false;
    ask<T>(path).then(
      (data) => {
        if (gone) return;
        setGot({ path, data });
        setLost(false);
      },
      () => !gone && setLost(true),
    );
    return () => {
      gone = true;
    };
  }, [path, newest]);
  return { data: got?.path === path ? got.data : null, lost };
}

export function useSnapshot() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [lost, setLost] = useState(false);

  const look = useCallback(async () => {
    try {
      setSnapshot(honest(await ask<Snapshot>("state")));
      setLost(false);
    } catch {
      setLost(true);
    }
  }, []);

  useEffect(() => {
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      source?.close();
      source = null;
      clearInterval(timer);
    };
    const start = () => {
      stop();
      if (document.hidden) return;
      void look();
      const live = new EventSource("/api/manager/stream");
      source = live;
      live.onmessage = (event: MessageEvent<string>) => {
        setSnapshot(honest(JSON.parse(event.data) as Snapshot));
        setLost(false);
      };
      // The server ends each connection after a while and the browser comes back by itself. A refusal is different:
      // signed out, or the month's live hours are used. Then a check now and again is enough.
      live.onerror = () => {
        if (live.readyState !== EventSource.CLOSED || source !== live) return;
        void look();
        timer = setInterval(() => void look(), 15_000);
      };
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      document.removeEventListener("visibilitychange", start);
      stop();
    };
  }, [look]);

  return { snapshot, lost, look };
}
