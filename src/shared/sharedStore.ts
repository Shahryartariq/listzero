/**
 * One shared list, dressed as a store, so the screens built for a person's own lists (rows, cards,
 * board, calendar, table, the task sheet, quick add) work on it unchanged. Task changes go to the
 * shared space and out to the server; settings (how the list is displayed) stay the person's own.
 */
import { DEFAULT_DISPLAY, placeTask } from "../lib/display";
import { newId } from "../lib/id";
import { parseTask, type TokenKind } from "../lib/parse";
import { reducer, type Action } from "../lib/store";
import { clip } from "../lib/text";
import type { AppData, Task } from "../lib/types";
import type { AddDefaults, Store } from "../state/store-context";
import { asTaskList, callShared, freshSpace, readSpace, requestSharedSync, setSpace, type SharedList } from "./space";

/**
 * Shows who is on a task and who finished it straight away, as the server will once it hears of it
 * (the server works this out again and its answer is the one kept).
 */
export function stampHere(task: Task, before: Task | null, userId: string): Task {
  const next: Task = { ...task };
  const doing = next.doing && next.completedAt === null;
  if (!doing) delete next.doingBy;
  else if (!before?.doing || before.completedAt !== null || !next.doingBy) next.doingBy = userId;
  if (next.completedAt === null) delete next.doneBy;
  else if (before?.completedAt == null || !next.doneBy) next.doneBy = userId;
  return next;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The list's tasks with one action taken back, and nothing else. `before` and `after` are the tasks
 * around that action; `now` is the list as it is when Undo is pressed, which may hold what others
 * did since. A field someone changed again after the action keeps their value.
 */
export function takeBack(now: Task[], before: Task[], after: Task[]): Task[] {
  const was = new Map(before.map((t) => [t.id, t]));
  const became = new Map(after.map((t) => [t.id, t]));
  const here = new Set(now.map((t) => t.id));
  const kept = now
    // Added by the action (the finished copy of a repeating task).
    .filter((t) => was.has(t.id) || !became.has(t.id))
    .map((t) => {
      const from = was.get(t.id);
      const to = became.get(t.id);
      if (!from || !to || from === to) return t;
      const next = { ...t } as Record<string, unknown>;
      const [a, b] = [from, to] as unknown as Record<string, unknown>[];
      for (const field of new Set([...Object.keys(a!), ...Object.keys(b!)])) {
        if (same(a![field], b![field]) || !same(next[field], b![field])) continue;
        if (a![field] === undefined) delete next[field];
        else next[field] = a![field];
      }
      return next as unknown as Task;
    });
  // Deleted by the action.
  return [...kept, ...before.filter((t) => !became.has(t.id) && !here.has(t.id))];
}

export function sharedStore(personal: Store, list: SharedList): Store {
  const listId = list.id;
  const canEdit = list.role !== "view";

  const view = (): AppData => {
    const s = readSpace();
    return {
      ...personal.data,
      tasks: (s?.tasks ?? []).filter((t) => t.listId === listId),
      lists: [asTaskList(list)],
    };
  };

  const setTasks = (tasks: Task[]) => {
    const s = readSpace();
    if (!s) return;
    const was = new Map(s.tasks.map((t) => [t.id, t]));
    const mine = tasks.map((t) => stampHere({ ...t, listId }, was.get(t.id) ?? null, s.userId));
    setSpace({ ...s, tasks: [...s.tasks.filter((t) => t.listId !== listId), ...mine] });
    requestSharedSync();
  };

  /** Runs some of the store's own actions on this list's tasks. Returns what takes them back, for Undo. */
  const commit = (...actions: Action[]): (() => void) | null => {
    if (!canEdit) {
      personal.notify("You can only view this list.");
      return null;
    }
    freshSpace();
    const before = view();
    setTasks(actions.reduce(reducer, before).tasks);
    const after = view().tasks;
    return () => {
      freshSpace();
      setTasks(takeBack(view().tasks, before.tasks, after));
    };
  };

  const withUndo = (message: string, undo: (() => void) | null) => {
    if (undo) personal.notifyUndo(message, undo);
  };

  return {
    ...personal,
    readOnly: !canEdit,
    shared: true,
    data: view(),
    read: view,
    addFromText(lines: string[], defaults: AddDefaults = {}, off: ReadonlySet<TokenKind> = new Set()) {
      if (!canEdit) {
        personal.notify("You can only view this list.");
        return [];
      }
      const now = new Date();
      const created: Task[] = [];
      lines.forEach((line, i) => {
        // A #name in a shared list is part of the title: tasks here stay here.
        const parsed = parseTask(line, now, new Set([...off, "list"]));
        if (!parsed.title) return;
        created.push({
          id: newId(),
          title: clip(parsed.title, 300),
          notes: "",
          listId,
          due: parsed.due ?? defaults.due ?? null,
          time: parsed.time,
          priority: parsed.priority,
          estimate: parsed.estimate,
          steps: [],
          repeat: parsed.repeat,
          color: null,
          doing: false,
          createdAt: Date.now() + i,
          completedAt: null,
        });
      });
      if (created.length > 0) commit({ type: "addTasks", tasks: created });
      return created;
    },
    updateTask(id, patch) {
      commit({ type: "updateTask", id, patch });
    },
    toggleTask(id) {
      const task = view().tasks.find((t) => t.id === id);
      if (!task) return;
      if (task.completedAt !== null) {
        withUndo("Back on the list.", commit({ type: "reopenTask", id }));
        return;
      }
      const at = Date.now();
      const undo = commit({ type: "completeTask", id, at, today: personal.dayOf(at), logId: newId() });
      withUndo(task.repeat ? "Done. It comes back on its next day." : "Done.", undo);
    },
    deleteTask(id) {
      withUndo("Task deleted for everyone in this list.", commit({ type: "deleteTask", id }));
    },
    setDue(ids, due, message) {
      withUndo(message, commit({ type: "setDue", ids, due }));
    },
    batch(actions, message) {
      if (actions.length === 0) return;
      withUndo(message, commit(...actions));
    },
    clearDone() {
      withUndo("Finished tasks cleared for everyone in this list.", commit({ type: "clearDone" }));
    },
    moveTask(viewKey, shown, id, to) {
      const orders = placeTask(shown, id, to);
      if (Object.keys(orders).length === 0) return;
      const moved = commit({ type: "setOrders", orders }) !== null;
      const display = personal.data.settings.display[viewKey] ?? DEFAULT_DISPLAY;
      if (moved && display.sort !== "manual") {
        personal.setDisplay(viewKey, { ...display, sort: "manual" });
        personal.notify("Sorted by your order now.");
      }
    },
    addList: () => listId,
    updateList(id, patch) {
      if (id !== listId || list.role !== "owner") return;
      void callShared("update", { listId, ...patch }).catch((e: Error) => personal.notify(e.message));
    },
    deleteList(id) {
      if (id !== listId || list.role !== "owner") return;
      void callShared("delete", { listId }).catch((e: Error) => personal.notify(e.message));
    },
    replaceAll: () => undefined,
    load: () => undefined,
  };
}
