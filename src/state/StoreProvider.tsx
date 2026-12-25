import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { STORAGE_KEY, load, parseBackup, safeStorage, save } from "../lib/backup";
import { today as todayOf, toDay } from "../lib/dates";
import { DEFAULT_DISPLAY, isDefault, placeTask } from "../lib/display";
import { newId } from "../lib/id";
import { parseTask, type TokenKind } from "../lib/parse";
import { findList, reducer, type Action, type TaskPatch } from "../lib/store";
import { clip } from "../lib/text";
import { LIST_COLORS, MAX_LISTS, MAX_TASKS, type AppData, type ListColor, type Settings, type Task } from "../lib/types";
import { StoreContext, type AddDefaults, type Store, type Toast, type ToastAction } from "./store-context";
import {
  ACTIVE_KEY,
  GUEST,
  checkAccountCopy,
  keyOf,
  parseAccount,
  readAccount,
  readGuest,
  remember,
  remembered,
  sameWorkspace,
  writeAccount,
  writeSettings,
  type Workspace,
} from "./workspace";

const TOAST_MS = 7000;
const TASKS_FULL = `You've reached ${MAX_TASKS.toLocaleString("en")} tasks. Clear finished tasks in Done to make room.`;
const LISTS_FULL = `You've reached ${MAX_LISTS} lists. Delete one to add another.`;
const PERSIST_KEY = "listzero:persist";

/**
 * Asks the browser to keep this site's data even when space runs low, once, after the first task
 * is saved (asking on load can show a prompt for nothing). A refusal is remembered, not repeated.
 */
function askToPersist(storage: Storage | null) {
  try {
    if (!navigator.storage?.persist || storage?.getItem(PERSIST_KEY)) return;
    storage?.setItem(PERSIST_KEY, "asked");
    void navigator.storage
      .persisted()
      .then((already) => (already ? true : navigator.storage.persist()))
      .then((granted) => storage?.setItem(PERSIST_KEY, granted ? "granted" : "refused"))
      .catch(() => undefined);
  } catch {
    /* Best effort: data is saved either way. */
  }
}

/** Changes closer together than this are written together (see `flush`). */
const SAVE_DELAY = 250;

const attemptRead = (storage: Storage | null, key: string): string | null => {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

export function StoreProvider({ children }: { children: ReactNode }) {
  const storage = useMemo(() => safeStorage(), []);
  const initial = useMemo(() => {
    // While the build makes a page's text there is no browser, and nothing to warn about.
    if (typeof window === "undefined") return { ...load(null), persistent: true, workspace: GUEST };
    const loaded = load(storage);
    if (loaded.damaged && storage) {
      // Keep whatever was there before the first save replaces it.
      try {
        storage.setItem(`${STORAGE_KEY}:unreadable`, loaded.damaged);
      } catch {
        /* nothing more we can do */
      }
    }
    // Someone was signed in here: start with their tasks while the session is checked.
    const workspace = remembered(storage);
    if (workspace.kind === "account") {
      checkAccountCopy(storage, workspace.userId);
      return { ...loaded, data: readAccount(storage, workspace.userId, loaded.data.settings), workspace };
    }
    return { ...loaded, workspace };
  }, [storage]);

  const [data, show] = useState(initial.data);
  // The data as it is this instant; `data` is what the screen shows of it, a moment later. Every change
  // starts from this one, so a task added just before a sync or a sign-in puts other tasks in place is
  // part of what they see, and not lost.
  const dataRef = useRef(data);
  const dispatch = useCallback((action: Action) => {
    dataRef.current = reducer(dataRef.current, action);
    show(dataRef.current);
  }, []);
  const [persistent, setPersistent] = useState(initial.persistent);
  const [damaged, setDamaged] = useState<string | null>(() => {
    if (initial.damaged) return initial.damaged;
    // A copy kept on an earlier visit is still offered until the user has dealt with it.
    try {
      return storage?.getItem(`${STORAGE_KEY}:unreadable`) ?? null;
    } catch {
      return null;
    }
  });
  const forgetDamaged = useCallback(() => {
    try {
      storage?.removeItem(`${STORAGE_KEY}:unreadable`);
    } catch {
      /* nothing to remove */
    }
    setDamaged(null);
  }, [storage]);
  const [today, setToday] = useState(() => todayOf());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [workspace, setWorkspace] = useState<Workspace>(initial.workspace);
  const workspaceRef = useRef<Workspace>(initial.workspace);
  // What was last written (or read) for which workspace. The reducer keeps the same object when
  // nothing changed, so comparing objects is enough: no need to turn every task into text twice on
  // each keystroke.
  const lastSaved = useRef<{ key: string; data: AppData } | null>(null);
  const lastSettings = useRef<string | null>(null);

  // Writing every task to storage takes a moment on a slow phone with a long list. A change is
  // written at once, but changes that follow quickly (typing) are written together once they pause,
  // and at once when the page is hidden, closed or switches to other tasks (sign-in, sign-out). Each
  // write goes to the workspace the change was made in.
  const pending = useRef<{ ws: Workspace; data: AppData } | null>(null);
  const saveTimer = useRef<number | null>(null);
  const wroteAt = useRef(0);

  const write = useCallback(
    (ws: Workspace, next: AppData) => {
      const settings = JSON.stringify(next.settings);
      let ok: boolean;
      if (ws.kind === "guest") {
        ok = save(storage, next);
      } else {
        ok = writeAccount(storage, ws.userId, next);
        // Settings belong to the device, so they are kept with the guest's record either way.
        if (settings !== lastSettings.current) ok = writeSettings(storage, next.settings) && ok;
      }
      if (ok) lastSettings.current = settings;
      setPersistent(ok);
      if (ok && next.tasks.length > 0) askToPersist(storage);
    },
    [storage],
  );

  /** Puts the data in line to be written for the workspace it belongs to, unless it already was. */
  const noteUnsaved = useCallback((): boolean => {
    const ws = workspaceRef.current;
    const key = keyOf(ws);
    const now = dataRef.current;
    if (lastSaved.current?.key === key && lastSaved.current.data === now) return false;
    lastSaved.current = { key, data: now };
    pending.current = { ws, data: now };
    return true;
  }, []);

  const flush = useCallback(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const job = pending.current;
    pending.current = null;
    if (!job) return;
    wroteAt.current = Date.now();
    write(job.ws, job.data);
  }, [write]);

  useEffect(() => {
    const now = () => flush();
    const hidden = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", now);
    window.addEventListener("beforeunload", now);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", now);
      window.removeEventListener("beforeunload", now);
      document.removeEventListener("visibilitychange", hidden);
      flush();
    };
  }, [flush]);

  // Counts every change to the data. An Undo is only good for the version right after its own action.
  const version = useRef(0);
  const seen = useRef(data);

  useEffect(() => {
    if (seen.current !== data) {
      seen.current = data;
      version.current += 1;
      const current = version.current;
      setToasts((list) =>
        list.some((t) => t.undo && t.validAt !== current)
          ? list.map((t) => (t.undo && t.validAt !== current ? { ...t, undo: null } : t))
          : list,
      );
    }
    if (!noteUnsaved() || saveTimer.current !== null) return;
    const since = Date.now() - wroteAt.current;
    if (since >= SAVE_DELAY) flush();
    else saveTimer.current = window.setTimeout(flush, SAVE_DELAY - since);
  }, [data, flush, noteUnsaved]);

  /** Shows the guest's tasks, or one account's, keeping this device's settings. No message, no Undo. */
  const switchWorkspace = useCallback(
    (next: Workspace) => {
      // Changes not written yet go where they were made first, unless that account's copy has just
      // been removed (signed out): it is not brought back.
      noteUnsaved();
      const job = pending.current;
      if (job && job.ws.kind === "account" && attemptRead(storage, keyOf(job.ws)) === null) {
        pending.current = null;
      }
      flush();
      remember(storage, next);
      if (sameWorkspace(next, workspaceRef.current)) return;
      const settings = dataRef.current.settings;
      if (next.kind === "account") checkAccountCopy(storage, next.userId);
      const loaded = next.kind === "guest" ? readGuest(storage, settings) : readAccount(storage, next.userId, settings);
      workspaceRef.current = next;
      lastSaved.current = { key: keyOf(next), data: loaded };
      setWorkspace(next);
      dispatch({ type: "replace", data: loaded });
      // An Undo from one person's tasks must never land in another's.
      setToasts((list) => (list.some((t) => t.undo) ? list.map((t) => (t.undo ? { ...t, undo: null } : t)) : list));
    },
    [storage, flush, noteUnsaved, dispatch],
  );

  // Another tab changed the data, or signed in or out: follow it instead of overwriting it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      const ws = workspaceRef.current;
      if (e.key === ACTIVE_KEY) {
        switchWorkspace(remembered(storage));
        return;
      }
      if (e.newValue === null) return;
      let next: AppData | null = null;
      if (e.key === keyOf(ws)) {
        next =
          ws.kind === "guest"
            ? parseBackup(e.newValue)
            : parseAccount(e.newValue, dataRef.current.settings);
      } else if (ws.kind === "account" && e.key === STORAGE_KEY) {
        // Settings changed in a tab where nobody is signed in.
        const guest = parseBackup(e.newValue);
        if (guest && JSON.stringify(guest.settings) !== JSON.stringify(dataRef.current.settings)) {
          next = { ...dataRef.current, settings: guest.settings };
        }
      }
      if (!next) return;
      // Another tab's write wins over a change here that was not written yet.
      pending.current = null;
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      lastSaved.current = { key: keyOf(ws), data: next };
      lastSettings.current = JSON.stringify(next.settings);
      dispatch({ type: "replace", data: next });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storage, switchWorkspace, dispatch]);

  // The day changes while the tab stays open.
  useEffect(() => {
    const check = () => setToday((prev) => (prev === todayOf() ? prev : todayOf()));
    const timer = window.setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((message: string, undo?: AppData, action?: ToastAction) => {
    const id = newId();
    setToasts((list) => [
      ...list.slice(-2),
      { id, message, action, undo: undo ?? null, validAt: version.current + 1, expiresAt: Date.now() + TOAST_MS },
    ]);
  }, []);

  const toastsRef = useRef(toasts);
  useEffect(() => {
    toastsRef.current = toasts;
  }, [toasts]);

  const undoToast = useCallback((id: string) => {
    const toast = toastsRef.current.find((t) => t.id === id);
    if (toast?.undo) dispatch({ type: "replace", data: toast.undo });
    toast?.onUndo?.();
    setToasts((list) => list.filter((t) => t.id !== id));
  }, [dispatch]);

  const store = useMemo<Store>(() => {
    const snapshot = () => dataRef.current;

    const makeTask = (title: string, extra: Partial<Task>, offset: number): Task => ({
      id: newId(),
      title,
      notes: "",
      listId: null,
      due: null,
      time: null,
      priority: 0,
      estimate: null,
      steps: [],
      repeat: null,
      color: null,
      doing: false,
      createdAt: Date.now() + offset,
      completedAt: null,
      ...extra,
    });

    const addList = (name: string, color?: ListColor): string | null => {
      const existing = dataRef.current.lists.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
      if (existing) return existing.id;
      if (dataRef.current.lists.length >= MAX_LISTS) {
        notify(LISTS_FULL);
        return null;
      }
      const id = newId();
      const picked = color ?? LIST_COLORS[dataRef.current.lists.length % LIST_COLORS.length] ?? "slate";
      const list = { id, name: clip(name.trim(), 60), color: picked, createdAt: Date.now() };
      dispatch({ type: "addList", list });
      return id;
    };

    return {
      data,
      today,
      persistent,
      saving: persistent ? "ok" : initial.persistent ? "full" : "blocked",
      damaged,
      forgetDamaged,
      toasts,
      dismissToast,
      undoToast,
      notify: (message: string, action?: ToastAction) => notify(message, undefined, action),
      notifyUndo: (message: string, onUndo: () => void) =>
        setToasts((list) => [
          ...list.slice(-2),
          { id: newId(), message, undo: null, onUndo, validAt: Number.MAX_SAFE_INTEGER, expiresAt: Date.now() + TOAST_MS },
        ]),

      addFromText(lines: string[], defaults: AddDefaults = {}, off: ReadonlySet<TokenKind> = new Set()) {
        const now = new Date();
        const created: Task[] = [];
        lines.forEach((line, i) => {
          const parsed = parseTask(line, now, off);
          if (!parsed.title) return;
          let listId = defaults.listId ?? null;
          if (parsed.listName) {
            const match = findList(dataRef.current.lists, parsed.listName);
            listId = match ? match.id : addList(parsed.listName.replace(/^./, (c) => c.toUpperCase()));
          }
          created.push(
            makeTask(
              clip(parsed.title, 300),
              {
                listId,
                due: parsed.due ?? defaults.due ?? null,
                time: parsed.time,
                priority: parsed.priority,
                estimate: parsed.estimate,
                repeat: parsed.repeat,
              },
              i,
            ),
          );
        });
        const room = Math.max(0, MAX_TASKS - dataRef.current.tasks.length);
        if (created.length > room) {
          created.splice(room);
          notify(TASKS_FULL);
        }
        if (created.length > 0) dispatch({ type: "addTasks", tasks: created });
        return created;
      },

      updateTask(id: string, patch: TaskPatch) {
        dispatch({ type: "updateTask", id, patch });
      },

      toggleTask(id: string) {
        const before = snapshot();
        const task = before.tasks.find((t) => t.id === id);
        if (!task) return;
        if (task.completedAt !== null) {
          dispatch({ type: "reopenTask", id });
          notify("Back on the list.", before);
          return;
        }
        dispatch({ type: "completeTask", id, at: Date.now(), today: todayOf(), logId: newId() });
        notify(task.repeat ? "Done. It comes back on its next day." : "Done.", before);
      },

      deleteTask(id: string) {
        const before = snapshot();
        if (!before.tasks.some((t) => t.id === id)) return;
        dispatch({ type: "deleteTask", id });
        notify("Task deleted.", before);
      },

      setDue(ids: string[], due: string | null, message: string) {
        if (ids.length === 0) return;
        const before = snapshot();
        dispatch({ type: "setDue", ids, due });
        notify(message, before);
      },

      batch(actions, message) {
        if (actions.length === 0) return;
        const before = snapshot();
        for (const action of actions) dispatch(action);
        notify(message, before);
      },

      clearDone() {
        const before = snapshot();
        dispatch({ type: "clearDone" });
        notify("Finished tasks cleared.", before);
      },

      addList,

      updateList(id: string, patch: { name?: string; color?: ListColor }) {
        dispatch({ type: "updateList", id, ...patch });
      },

      deleteList(id: string) {
        const before = snapshot();
        dispatch({ type: "deleteList", id });
        notify("List deleted. Its tasks are kept, without a list.", before);
      },

      updateSettings(patch: Partial<Settings>) {
        dispatch({ type: "updateSettings", patch });
      },

      moveTask(view, shown, id, to) {
        const orders = placeTask(shown, id, to);
        if (Object.keys(orders).length === 0) return;
        const before = snapshot();
        dispatch({ type: "setOrders", orders });
        // Moving a task by hand only sticks in "My order": switch this view to it, once.
        const display = dataRef.current.settings.display[view] ?? DEFAULT_DISPLAY;
        if (display.sort !== "manual") {
          dispatch({ type: "setDisplay", view, display: { ...display, sort: "manual" } });
          notify("Sorted by your order now.", before);
        }
      },

      setDisplay(view, display) {
        dispatch({ type: "setDisplay", view, display: display && !isDefault(display) ? display : null });
      },

      replaceAll(next: AppData, message: string) {
        const before = snapshot();
        dispatch({ type: "replace", data: next });
        notify(message, before);
      },

      read: snapshot,

      workspace,
      readWorkspace: () => workspaceRef.current,
      switchWorkspace,

      load(next: AppData) {
        if (next === dataRef.current) return;
        dispatch({ type: "replace", data: next });
      },

      dayOf: (timestamp: number) => toDay(new Date(timestamp)),
    };
  }, [data, today, persistent, initial.persistent, damaged, forgetDamaged, toasts, dismissToast, undoToast, notify, workspace, switchWorkspace, dispatch]);

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}
