import { useEffect, useRef, useState, type FocusEvent } from "react";
import { useStore } from "../state/store-context";
import { Icon } from "./Icon";

/**
 * Messages, some with Undo. Each closes on its own after a few seconds, but never while the pointer
 * is on the messages or keyboard focus is in them, so Undo can't vanish while someone reaches for it.
 */
export function Toasts() {
  const { toasts, dismissToast, undoToast } = useStore();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  // How long the messages have been held open, added to every deadline.
  const [held, setHeld] = useState(0);
  const pausedAt = useRef<number | null>(null);

  useEffect(() => {
    if (paused) {
      pausedAt.current ??= Date.now();
      return;
    }
    if (pausedAt.current !== null) {
      const since = pausedAt.current;
      pausedAt.current = null;
      // At least a moment to read again once the pointer or focus leaves.
      setHeld((h) => h + Date.now() - since + 1500);
    }
  }, [paused]);

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A fresh set of messages starts with no time held.
    if (toasts.length === 0) setHeld(0);
    // A button that had focus can go with its message, and the browser may not say focus left.
    if (!box.current?.contains(document.activeElement)) setFocused(false);
  }, [toasts]);

  useEffect(() => {
    if (toasts.length === 0 || paused) return;
    const soonest = Math.min(...toasts.map((t) => t.expiresAt)) + held;
    const timer = window.setTimeout(
      () => {
        const now = Date.now();
        toasts.filter((t) => t.expiresAt + held <= now).forEach((t) => dismissToast(t.id));
      },
      Math.max(0, soonest - Date.now()) + 20,
    );
    return () => window.clearTimeout(timer);
  }, [toasts, dismissToast, paused, held]);

  const leaves = (e: FocusEvent<HTMLDivElement>) => !e.currentTarget.contains(e.relatedTarget as Node | null);

  return (
    <div
      ref={box}
      className="toasts"
      role="status"
      aria-live="polite"
      onPointerEnter={(e) => e.pointerType === "mouse" && setHovered(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => leaves(e) && setFocused(false)}
    >
      {toasts.map((toast) => (
        <div className="toast" key={toast.id}>
          <span>{toast.message}</span>
          <span className="toast__actions">
            {toast.action && (
              <button
                type="button"
                className="toast__undo"
                onClick={() => {
                  dismissToast(toast.id);
                  toast.action?.run();
                }}
              >
                {toast.action.label}
              </button>
            )}
            {(toast.undo || toast.onUndo) && (
              <button type="button" className="toast__undo" onClick={() => undoToast(toast.id)}>
                Undo
              </button>
            )}
            <button type="button" className="icon-btn" onClick={() => dismissToast(toast.id)} aria-label="Dismiss">
              <Icon name="close" size={18} />
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}
