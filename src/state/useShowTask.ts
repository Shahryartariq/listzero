import { useCallback, useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { placeOf } from "../lib/place";
import type { Task } from "../lib/types";
import { useStore, type ToastAction } from "./store-context";

/** A "Show" button for a message about a task that is not on screen: it opens the page the task is on. */
export function useShowAction(): (task: Task) => ToastAction {
  const navigate = useNavigate();
  const { today } = useStore();
  return useCallback(
    (task: Task) => ({
      label: "Show",
      run: () => navigate(placeOf(task, today), { state: { show: task.id } }),
    }),
    [navigate, today],
  );
}

/** How long the task stays marked after a "Show". */
const FLASH_MS = 1600;

/**
 * After a "Show": scrolls to the task, puts the focus on it and marks it for a moment. The page may
 * still be loading, so it looks for the task for up to two seconds.
 */
export function useShowOnArrival() {
  const location = useLocation();
  const id = (location.state as { show?: string } | null)?.show;
  useEffect(() => {
    if (!id) return;
    const until = Date.now() + 2000;
    let timer = 0;
    const look = () => {
      const el = document.querySelector<HTMLElement>(`[data-task="${CSS.escape(id)}"]`);
      if (!el) {
        if (Date.now() < until) timer = window.setTimeout(look, 50);
        return;
      }
      el.scrollIntoView({ block: "center" });
      (el.querySelector<HTMLElement>("[data-row]") ?? el).focus({ preventScroll: true });
      el.dataset.flash = "";
      timer = window.setTimeout(() => delete el.dataset.flash, FLASH_MS);
    };
    look();
    return () => window.clearTimeout(timer);
  }, [id, location.key]);
}
