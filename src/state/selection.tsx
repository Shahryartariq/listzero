import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import type { Store } from "./store-context";

/** How a press on a row changes the selection. */
export type PickHow = "toggle" | "range";

interface SelectionValue {
  ids: ReadonlySet<string>;
  /** The store the selected tasks live in (a shared list has its own). */
  store(): Store | null;
  pick(id: string, how: PickHow, store: () => Store): void;
  /** Selects every task on the page. */
  all(store: () => Store): void;
  clear(): void;
}

const SelectionContext = createContext<SelectionValue | null>(null);

/** The tasks on the page, top to bottom, as the rows show them. */
const shownIds = (): string[] =>
  [...document.querySelectorAll<HTMLElement>("main [data-task]")].map((el) => el.dataset.task ?? "").filter(Boolean);

/**
 * Selected tasks, for changing several at once. Lives in the shell: a selection covers the whole page
 * (Today's and Upcoming's groups too) and ends when the page changes, when Escape is pressed, or after
 * an action.
 */
export function SelectionProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const source = useRef<(() => Store) | null>(null);
  const { pathname } = useLocation();

  const clear = useCallback(() => {
    anchor.current = null;
    setIds((now) => (now.size === 0 ? now : new Set()));
  }, []);

  const pick = useCallback((id: string, how: PickHow, store: () => Store) => {
    source.current = store;
    const order = shownIds();
    const from = anchor.current ? order.indexOf(anchor.current) : -1;
    const to = order.indexOf(id);
    setIds((now) => {
      const next = new Set(now);
      if (how === "range" && from >= 0 && to >= 0) {
        for (const each of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(each);
      } else if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    anchor.current = id;
  }, []);

  const all = useCallback((store: () => Store) => {
    source.current = store;
    const known = new Set(store().data.tasks.map((t) => t.id));
    setIds(new Set(shownIds().filter((id) => known.has(id))));
  }, []);

  // A new page starts with nothing selected.
  useEffect(() => clear(), [pathname, clear]);

  // Escape lets go of the selection (a dialog or an open menu takes Escape for itself first).
  const selecting = ids.size > 0;
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) clear();
    };
    window.addEventListener("keydown", onKey);
    document.documentElement.dataset.selecting = "";
    return () => {
      window.removeEventListener("keydown", onKey);
      delete document.documentElement.dataset.selecting;
    };
  }, [selecting, clear]);

  const value = useMemo<SelectionValue>(
    () => ({ ids, store: () => source.current?.() ?? null, pick, all, clear }),
    [ids, pick, all, clear],
  );
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

const NONE: SelectionValue = {
  ids: new Set(),
  store: () => null,
  pick: () => {},
  all: () => {},
  clear: () => {},
};

/** The selection, or an empty one outside the shell (the front page's demo). */
export const useSelection = (): SelectionValue => useContext(SelectionContext) ?? NONE;
