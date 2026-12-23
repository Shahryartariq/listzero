import { useState } from "react";
import { DoneGroups } from "../components/DoneGroups";
import { Confirm } from "../components/Sheet";
import { useStore } from "../state/store-context";

/**
 * What has been finished in a shared list, folded away under its open tasks. Shared tasks never
 * show in Done, so this is where they can be found, brought back or cleared.
 */
export function SharedDone() {
  const store = useStore();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const total = store.data.tasks.filter((t) => t.completedAt !== null).length;
  if (total === 0) return null;

  return (
    <div className="section">
      <div className="section__actions">
        <button type="button" className="btn btn--quiet btn--small" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide finished" : `Show finished (${total})`}
        </button>
        {open && !store.readOnly && (
          <button type="button" className="btn btn--ghost btn--small" onClick={() => setConfirming(true)}>
            Clear finished
          </button>
        )}
      </div>
      {open && <DoneGroups />}
      {confirming && (
        <Confirm
          title="Clear finished tasks?"
          body={`This removes ${total} finished ${total === 1 ? "task" : "tasks"} for everyone in this list. Open tasks are not touched.`}
          confirmLabel="Clear finished"
          onConfirm={() => store.clearDone()}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
