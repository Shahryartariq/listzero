import { useState } from "react";
import { DoneGroups } from "../components/DoneGroups";
import { Confirm } from "../components/Sheet";
import { doneCounts } from "../lib/store";
import { useStore } from "../state/store-context";
import { usePageTitle } from "../state/usePageTitle";

export function Done() {
  const store = useStore();
  const [confirming, setConfirming] = useState(false);
  const counts = doneCounts(store.data, store.today, store.dayOf);
  const total = store.data.tasks.filter((t) => t.completedAt !== null).length;
  usePageTitle("Done");

  return (
    <div className="view">
      <header className="head">
        <div>
          <h1 className="title">Done</h1>
          <p className="subtitle">
            {counts.today} today, {counts.week} in the last 7 days
          </p>
        </div>
        {total > 0 && (
          <button type="button" className="btn btn--quiet btn--small" onClick={() => setConfirming(true)}>
            Clear finished
          </button>
        )}
      </header>
      {total === 0 && (
        <div className="empty">
          <h2 className="empty__title">Nothing finished yet.</h2>
          <p>Finished tasks show up here.</p>
        </div>
      )}
      <DoneGroups />
      {confirming && (
        <Confirm
          title="Clear finished tasks?"
          body={`This removes ${total} finished ${total === 1 ? "task" : "tasks"} from Listzero. Open tasks are not touched.`}
          confirmLabel="Clear finished"
          onConfirm={() => store.clearDone()}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
