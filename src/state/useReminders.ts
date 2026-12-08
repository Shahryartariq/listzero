import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { placeOf } from "../lib/place";
import { dueReminders, reminderTag, reminderText } from "../lib/reminders";
import type { Task } from "../lib/types";
import { useStore } from "./store-context";

/** Reminders already shown on this device, by tag, with when: so a reload or a second tab doesn't repeat them. */
const SHOWN_KEY = "listzero:reminded";
const CHECK_MS = 20_000;

function readShown(): Map<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "{}");
    const now = Date.now();
    const entries = Object.entries(typeof raw === "object" && raw !== null ? raw : {}).filter(
      (e): e is [string, number] => typeof e[1] === "number" && now - e[1] < 2 * 24 * 3600_000,
    );
    return new Map(entries);
  } catch {
    return new Map();
  }
}

function writeShown(shown: Map<string, number>) {
  try {
    localStorage.setItem(SHOWN_KEY, JSON.stringify(Object.fromEntries(shown)));
  } catch {
    // Not kept: at worst a reminder shows again after a reload.
  }
}

/**
 * Reminders while Listzero is open, on every device, signed in or not. On screen they are a message
 * with an Open button; in a tab out of sight they are a notification, when the browser allows them.
 * Signed in, the server also sends them to a closed app (account/push.ts), with the same tag, so a
 * reminder never shows twice as a notification.
 */
export function useReminders() {
  const store = useStore();
  const navigate = useNavigate();
  const latest = useRef({ store, navigate });
  latest.current = { store, navigate };
  const before = store.data.settings.remindBefore;

  useEffect(() => {
    if (before === null) return;
    const remind = (task: Task) => {
      const { store: now, navigate: go } = latest.current;
      const text = reminderText(task.time ?? "", before);
      const url = `${placeOf(task, now.today)}?task=${encodeURIComponent(task.id)}`;
      const allowed = "Notification" in window && Notification.permission === "granted";
      if (document.visibilityState === "visible" || !allowed || !("serviceWorker" in navigator)) {
        now.notify(`${task.title}. ${text}.`, { label: "Open", run: () => go(url) });
        return;
      }
      const onScreen = () => now.notify(`${task.title}. ${text}.`, { label: "Open", run: () => go(url) });
      void navigator.serviceWorker
        .getRegistration()
        .then((registration) =>
          registration
            ? registration.showNotification(task.title, { body: text, tag: reminderTag(task), icon: "/icon-192.png", data: { url } })
            : onScreen(),
        )
        .catch(onScreen);
    };
    const check = () => {
      const shown = readShown();
      const due = dueReminders(latest.current.store.read().tasks, Date.now(), before, new Set(shown.keys()));
      if (due.length === 0) return;
      for (const task of due) {
        shown.set(reminderTag(task), Date.now());
        remind(task);
      }
      writeShown(shown);
    };
    check();
    const timer = window.setInterval(check, CHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [before]);
}

