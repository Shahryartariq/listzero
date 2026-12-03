import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Icon } from "../components/Icon";
import { addDays, describeDay, describeMinutes, nextWeekday } from "../lib/dates";
import { planQueue, todayView, totalEstimate } from "../lib/store";
import type { Task } from "../lib/types";
import { shortDay } from "../lib/when";
import { useStore } from "../state/store-context";
import { usePageTitle } from "../state/usePageTitle";

const count = (n: number) => (n === 1 ? "1 task" : `${n} tasks`);

/**
 * Plan my day: the tasks left from earlier days, then the Inbox, one at a time. Each gets a day,
 * is finished, deleted or left for now. It ends with what Today holds.
 */
export function Plan() {
  const store = useStore();
  const { today, data } = store;
  usePageTitle("Plan my day");
  // The list is fixed when the page opens, so tasks do not move while you decide.
  const [queue] = useState(() => planQueue(data, today).map((t) => t.id));
  const [at, setAt] = useState(0);

  const live = (id: string | undefined): Task | undefined =>
    id ? data.tasks.find((t) => t.id === id && t.completedAt === null) : undefined;
  // Tasks finished or deleted meanwhile (here or on another device) are passed over.
  let index = at;
  while (index < queue.length && !live(queue[index])) index++;
  const task = live(queue[index]);

  const next = () => setAt(index + 1);
  const back = () => {
    let i = index - 1;
    while (i >= 0 && !live(queue[i])) i--;
    if (i >= 0) setAt(i);
  };
  const setDay = (due: string) => {
    if (!task) return;
    store.updateTask(task.id, { due });
    next();
  };
  const tomorrow = addDays(today, 1);
  const nextWeek = nextWeekday(today, 1);

  const act = (key: string): boolean => {
    if (!task) return false;
    switch (key) {
      case "t":
        setDay(today);
        return true;
      case "m":
        setDay(tomorrow);
        return true;
      case "w":
        setDay(nextWeek);
        return true;
      case "d":
        store.toggleTask(task.id);
        next();
        return true;
      case "Delete":
      case "Backspace":
        store.deleteTask(task.id);
        next();
        return true;
      case "s":
      case "ArrowRight":
        next();
        return true;
      case "ArrowLeft":
        back();
        return true;
      default:
        return false;
    }
  };

  // Keys for each choice, so a long Inbox goes quickly.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable]")) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (act(key)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (queue.length === 0) {
    return (
      <div className="view plan">
        <h1 className="title">Plan my day</h1>
        <div className="empty">
          <h2 className="empty__title">Nothing to sort.</h2>
          <p>No tasks left from earlier days, and the Inbox is empty.</p>
          <div className="empty__actions">
            <Link to="/today" className="btn">
              Go to Today
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!task) {
    const view = todayView(data, today);
    const left = [...view.due, ...view.carried];
    const minutes = totalEstimate(left);
    const limit = data.settings.dailyLimit;
    return (
      <div className="view plan">
        <h1 className="title">Plan my day</h1>
        <div className="plan__end" role="status">
          <h2 className="empty__title">{left.length === 0 ? "Today is clear." : `Today has ${count(left.length)}.`}</h2>
          {left.length > 0 && (
            <p>
              {minutes > 0 ? `About ${describeMinutes(minutes)} of work. ` : ""}
              {left.length > limit
                ? `That is more than your usual ${limit}: on Today you can move the rest to tomorrow.`
                : "A day you can finish."}
            </p>
          )}
          <div className="empty__actions">
            <Link to="/today" className="btn">
              Go to Today
            </Link>
            {left.length > 0 && (
              <Link to="/focus" className="btn btn--quiet">
                Start with one task
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  const list = data.lists.find((l) => l.id === task.listId);
  const position = index + 1;
  const day = task.due ? describeDay(task.due, today) : null;
  const from = day ? `From ${day === "Yesterday" ? "yesterday" : day}` : "In the Inbox";

  return (
    <div className="view plan">
      <header className="plan__head">
        <h1 className="title">Plan my day</h1>
        <p className="subtitle">
          {position} of {queue.length}
        </p>
      </header>
      <div
        className="progress"
        role="progressbar"
        aria-label="Sorted"
        aria-valuemin={0}
        aria-valuemax={queue.length}
        aria-valuenow={position - 1}
      >
        {position > 1 && (
          <span className="progress__fill" style={{ width: `${Math.round(((position - 1) / queue.length) * 100)}%` }} />
        )}
      </div>

      <article className="plan__card" key={task.id} aria-labelledby="plan-task">
        <p className="plan__from">{from}</p>
        <h2 className="plan__title" id="plan-task">
          {task.title}
        </h2>
        <p className="plan__meta">
          {list && (
            <span className="meta">
              <span className="dot" style={{ "--dot": `var(--c-${list.color})` } as React.CSSProperties} />
              {list.name}
            </span>
          )}
          {task.estimate !== null && (
            <span className="meta">
              <Icon name="timer" size={15} />
              {describeMinutes(task.estimate)}
            </span>
          )}
          {task.steps.length > 0 && (
            <span className="meta">
              <Icon name="steps" size={15} />
              {task.steps.filter((s) => s.done).length}/{task.steps.length} steps
            </span>
          )}
        </p>
      </article>

      <div className="plan__choices" role="group" aria-label={`When to do “${task.title}”`}>
        <button type="button" className="btn plan__choice" onClick={() => act("t")} aria-keyshortcuts="T">
          Today
        </button>
        <button type="button" className="btn btn--quiet plan__choice" onClick={() => act("m")} aria-keyshortcuts="M">
          Tomorrow <span className="plan__hint">{shortDay(tomorrow)}</span>
        </button>
        <button type="button" className="btn btn--quiet plan__choice" onClick={() => act("w")} aria-keyshortcuts="W">
          Next week <span className="plan__hint">{shortDay(nextWeek)}</span>
        </button>
      </div>
      <div className="plan__more">
        <button type="button" className="btn btn--ghost btn--small" onClick={() => act("d")} aria-keyshortcuts="D">
          <Icon name="check" size={18} />
          Already done
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--small"
          onClick={() => act("Delete")}
          aria-keyshortcuts="Delete"
        >
          <Icon name="trash" size={18} />
          Delete
        </button>
        <button type="button" className="btn btn--ghost btn--small" onClick={() => act("s")} aria-keyshortcuts="S">
          Not now
        </button>
        {index > 0 && (
          <button type="button" className="btn btn--ghost btn--small" onClick={back} aria-keyshortcuts="ArrowLeft">
            Back
          </button>
        )}
      </div>
      <p className="plan__keys hint">
        Keys: <kbd>T</kbd> today, <kbd>M</kbd> tomorrow, <kbd>W</kbd> next week, <kbd>D</kbd> done, <kbd>S</kbd> not
        now, <kbd>←</kbd> back.
      </p>
    </div>
  );
}
