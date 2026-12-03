import { useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { TokenKind } from "../lib/parse";
import { fromShare } from "../lib/share";
import { useStore } from "../state/store-context";
import { usePageTitle } from "../state/usePageTitle";

/** Shared text is kept as it is: a page title with "Friday" in it is not a due day. */
const AS_TYPED: ReadonlySet<TokenKind> = new Set(["due", "time", "priority", "estimate", "repeat", "list"]);

/**
 * Where "Share to Listzero" lands (the manifest's share_target): what was shared becomes a task in
 * the Inbox, and the page moves on to the Inbox at once, so a reload or Back does not add it twice.
 */
export function ShareTarget() {
  const store = useStore();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const handled = useRef(false);
  usePageTitle("Add to Listzero");

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    const shared = fromShare(params.get("title"), params.get("text"), params.get("url"));
    const [task] = shared ? store.addFromText([shared.title], {}, AS_TYPED) : [];
    if (!task || !shared) {
      navigate("/inbox", { replace: true });
      return;
    }
    if (shared.notes) store.updateTask(task.id, { notes: shared.notes });
    navigate("/inbox", { replace: true, state: { show: task.id } });
    store.notify("Added to the Inbox.", { label: "Undo", run: () => store.deleteTask(task.id) });
  }, [params, navigate, store]);

  return null;
}
