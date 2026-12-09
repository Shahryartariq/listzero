import { describeDay } from "../lib/dates";
import { newId } from "../lib/id";
import type { Action } from "../lib/store";
import { useSelection } from "../state/selection";
import { Icon } from "./Icon";
import { Picker } from "./Picker";
import { WhenPicker } from "./WhenPicker";

const count = (n: number) => (n === 1 ? "1 task" : `${n} tasks`);

/**
 * What can be done to the selected tasks at once: give them a day or a list, finish them, delete
 * them. Each is one change with one Undo, and the selection ends after it.
 */
export function SelectionBar() {
  const selection = useSelection();
  const store = selection.store();
  if (selection.ids.size === 0 || !store) return null;

  const tasks = store.data.tasks.filter((t) => selection.ids.has(t.id));
  if (tasks.length === 0) return null;
  const open = tasks.filter((t) => t.completedAt === null);
  const run = (actions: Action[], message: string) => {
    selection.clear();
    store.batch(actions, message);
  };
  const shown = document.querySelectorAll("main [data-task]").length;

  return (
    <div className="selbar" role="region" aria-label="Selected tasks">
      <span className="selbar__count" aria-live="polite">
        {tasks.length} selected
      </span>
      {tasks.length < shown && (
        <button type="button" className="btn btn--quiet btn--small" onClick={() => selection.all(() => store)}>
          Select all
        </button>
      )}
      <span className="selbar__actions">
        {open.length > 0 && (
          <WhenPicker
            look="chip"
            prompt="Day"
            label={`Day for ${count(open.length)}`}
            due={null}
            today={store.today}
            onChange={(due) =>
              run(
                [{ type: "setDue", ids: open.map((t) => t.id), due }],
                due
                  ? `Moved ${count(open.length)} to ${describeDay(due, store.today)}.`
                  : `Day removed from ${count(open.length)}.`,
              )
            }
          />
        )}
        {open.length > 0 && !store.shared && (
          <Picker
            chip
            label={`List for ${count(open.length)}`}
            value=""
            empty=""
            placeholder="List"
            options={[
              { value: "none", label: "No list" },
              ...store.data.lists.map((l) => ({ value: l.id, label: l.name, dot: `var(--c-${l.color})` })),
            ]}
            onChange={(value) => {
              const listId = value === "none" ? null : value;
              const name = store.data.lists.find((l) => l.id === listId)?.name;
              run(
                open.map((t) => ({ type: "updateTask", id: t.id, patch: { listId } })),
                name ? `Moved ${count(open.length)} to ${name}.` : `Took ${count(open.length)} out of their lists.`,
              );
            }}
          />
        )}
        {open.length > 0 && (
          <button
            type="button"
            className="btn btn--small"
            onClick={() => {
              const at = Date.now();
              run(
                open.map((t) => ({ type: "completeTask", id: t.id, at, today: store.dayOf(at), logId: newId() })),
                `${count(open.length)} done.`,
              );
            }}
          >
            <Icon name="check" size={18} />
            Done
          </button>
        )}
        <button
          type="button"
          className="btn btn--danger btn--small"
          onClick={() =>
            run(
              tasks.map((t) => ({ type: "deleteTask", id: t.id })),
              `${count(tasks.length)} deleted.`,
            )
          }
        >
          <Icon name="trash" size={18} />
          Delete
        </button>
      </span>
      <button type="button" className="icon-btn" aria-label="Clear the selection" onClick={selection.clear}>
        <Icon name="close" />
      </button>
    </div>
  );
}
