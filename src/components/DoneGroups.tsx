import { useState } from "react";
import { describeDay } from "../lib/dates";
import { SHOWN } from "../lib/display";
import { doneView } from "../lib/store";
import { useStore } from "../state/store-context";
import { TaskRows } from "./TaskRow";

/** Finished tasks by the day they were finished, the newest first: the Done page, and a shared list's Finished part. */
export function DoneGroups() {
  const store = useStore();
  const groups = doneView(store.data, store.dayOf);
  const total = groups.reduce((n, g) => n + g.tasks.length, 0);
  // The newest days first, a hundred tasks at a time: years of finished tasks must not freeze the page.
  const [limit, setLimit] = useState(SHOWN);
  let budget = limit;
  const shown = groups
    .map((group) => {
      const tasks = group.tasks.slice(0, Math.max(0, budget));
      budget -= tasks.length;
      return { ...group, tasks, all: group.tasks.length };
    })
    .filter((group) => group.tasks.length > 0);

  return (
    <>
      {shown.map((group) => (
        <section className="section" key={group.day} aria-label={describeDay(group.day, store.today)}>
          <div className="section__head">
            <h2 className="section__title">{describeDay(group.day, store.today)}</h2>
            <p className="section__note">{group.all} done</p>
          </div>
          <TaskRows tasks={group.tasks} showDay={false} showList={!store.shared} />
        </section>
      ))}
      {total > limit && (
        <button type="button" className="btn btn--quiet more" onClick={() => setLimit((n) => n + SHOWN)}>
          Show {Math.min(SHOWN, total - limit)} more
        </button>
      )}
    </>
  );
}
