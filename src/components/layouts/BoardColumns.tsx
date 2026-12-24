import { useState, type DragEvent } from "react";
import { describeDay, describeMinutes } from "../../lib/dates";
import { nextStep, type BoardColumn } from "../../lib/store";
import type { Task } from "../../lib/types";
import { doneByLabel, nameOf, onItLabel, useSpace } from "../../shared/space";
import { useStore } from "../../state/store-context";
import { useOpenTask } from "../../state/useOpenTask";
import { Icon } from "../Icon";
import { Confirm } from "../Sheet";
import { Zero } from "../TaskRow";
import { onOptionKeys, tabStop } from "../optionKeys";

const COLUMNS: { id: BoardColumn; title: string; empty: string }[] = [
  { id: "todo", title: "To do", empty: "Nothing waiting." },
  { id: "doing", title: "Doing", empty: "Press Start on a task, or drag one here." },
  { id: "done", title: "Done today", empty: "Finished tasks land here." },
];

/** More than this in Doing and the board says so. It never blocks. */
const DOING_LIMIT = 3;

interface BoardColumnsProps {
  todo: Task[];
  doing: Task[];
  done: Task[];
  /** Show each card's day. Boards that are about one day leave it out. */
  showDay: boolean;
  /** On a board of today's tasks, a reopened task is given today's date so it stays on the board. */
  pullToToday?: boolean;
}

/** Three columns of cards. Cards move with their buttons or by dragging. */
export function BoardColumns({ todo, doing, done, showDay, pullToToday = false }: BoardColumnsProps) {
  const store = useStore();
  const open = useOpenTask();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<BoardColumn | null>(null);
  const [shown, setShown] = useState<BoardColumn>("todo");
  const [takeOver, setTakeOver] = useState<Task | null>(null);
  const space = useSpace();
  const readOnly = store.readOnly === true;
  const view = { todo, doing, done };
  /** Someone else pressed Start on it (only in a shared list). */
  const othersOn = (t: Task) => t.doing && !!t.doingBy && t.doingBy !== space?.userId;

  const columnOf = (t: Task): BoardColumn => (t.completedAt !== null ? "done" : t.doing ? "doing" : "todo");

  const move = (task: Task, to: BoardColumn) => {
    const from = columnOf(task);
    if (from === to) return;
    if (to === "done") {
      store.toggleTask(task.id);
      return;
    }
    if (from === "done") store.toggleTask(task.id);
    const pullIn = pullToToday && (task.due === null || task.due > store.today);
    store.updateTask(task.id, pullIn ? { doing: to === "doing", due: store.today } : { doing: to === "doing" });
  };

  const onDrop = (e: DragEvent, to: BoardColumn) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain") || dragging;
    const task = store.data.tasks.find((t) => t.id === id);
    setDragging(null);
    setOver(null);
    if (task) move(task, to);
  };

  return (
    <>
      <div className="seg board__tabs" role="tablist" onKeyDown={onOptionKeys} aria-label="Column">
        {COLUMNS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            className="seg__opt"
            aria-selected={shown === c.id}
            tabIndex={tabStop(shown === c.id)}
            aria-controls={`column-${c.id}`}
            onClick={() => setShown(c.id)}
          >
            {c.title} <span className="board__tab-count">{view[c.id].length}</span>
          </button>
        ))}
      </div>

      <div className="board">
        {COLUMNS.map((column) => {
          const tasks = view[column.id];
          return (
            <section
              key={column.id}
              id={`column-${column.id}`}
              className="column"
              aria-labelledby={`column-${column.id}-title`}
              data-column={column.id}
              data-active={shown === column.id}
              data-over={over === column.id}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== column.id) setOver(column.id);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
              }}
              onDrop={(e) => onDrop(e, column.id)}
            >
              <div className="column__head">
                <h2 id={`column-${column.id}-title`}>{column.title}</h2>
                <span className="column__count">
                  {tasks.length}
                  <span className="sr-only"> {tasks.length === 1 ? "task" : "tasks"}</span>
                </span>
              </div>

              {column.id === "doing" && tasks.length > DOING_LIMIT && (
                <p className="column__note">{tasks.length} at once is a lot to hold. Finish one, or move one back.</p>
              )}

              {tasks.length === 0 ? (
                <p className="column__empty">{column.empty}</p>
              ) : (
                <ul className="cards">
                  {tasks.map((task) => {
                    const done = task.completedAt !== null;
                    const next = done ? null : nextStep(task);
                    return (
                      <li
                        key={task.id}
                        className="card"
                        draggable={!readOnly}
                        data-task={task.id}
                        data-done={done}
                        data-dragging={dragging === task.id}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", task.id);
                          e.dataTransfer.effectAllowed = "move";
                          setDragging(task.id);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                      >
                        <div className="card__top">
                          <Zero
                            checked={done}
                            priority={done ? 0 : task.priority}
                            label={done ? `Mark “${task.title}” as not done` : `Mark “${task.title}” as done`}
                            // Unticking a finished card puts it back in To do, as dragging it there would.
                            onToggle={() => move(task, done ? "todo" : "done")}
                            disabled={readOnly}
                          />
                          <button type="button" className="card__body" data-row onClick={() => open(task.id)}>
                            <span className="row__title">{task.title}</span>
                            <span className="row__meta">
                              {column.id === "doing" && task.doingBy && (
                                <span className="meta meta--doing">{onItLabel(nameOf(space, task.doingBy))}</span>
                              )}
                              {done && task.doneBy && (
                                <span className="meta">{doneByLabel(nameOf(space, task.doneBy))}</span>
                              )}
                              {next && <span className="meta meta--next">Next: {next}</span>}
                              {showDay && !done && task.due && (
                                <span className="meta">
                                  <Icon name="calendar" size={15} />
                                  {describeDay(task.due, store.today)}
                                </span>
                              )}
                              {!done && task.estimate !== null && (
                                <span className="meta">
                                  <Icon name="timer" size={15} />
                                  {describeMinutes(task.estimate)}
                                </span>
                              )}
                            </span>
                          </button>
                        </div>
                        {column.id !== "done" && !readOnly && (
                          <div className="card__actions">
                            {column.id === "todo" && (
                              <button
                                type="button"
                                className="btn btn--quiet btn--small"
                                aria-label={`Start “${task.title}”`}
                                onClick={() => move(task, "doing")}
                              >
                                Start
                              </button>
                            )}
                            {/* Done and reopen are the checkbox; these only move a card along. */}
                            {column.id === "doing" && (
                              <button
                                type="button"
                                className="btn btn--quiet btn--small"
                                aria-label={`Not yet: move “${task.title}” back to To do`}
                                onClick={() => move(task, "todo")}
                              >
                                Not yet
                              </button>
                            )}
                            {column.id === "doing" && othersOn(task) && (
                              <button
                                type="button"
                                className="btn btn--quiet btn--small"
                                aria-label={`Take over “${task.title}” from ${nameOf(space, task.doingBy)}`}
                                onClick={() => setTakeOver(task)}
                              >
                                Take over
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      {takeOver && (
        <Confirm
          title={`Take over from ${nameOf(space, takeOver.doingBy)}?`}
          body={`“${takeOver.title}” will show that you are on it.`}
          confirmLabel="Take over"
          danger={false}
          onConfirm={() => space && store.updateTask(takeOver.id, { doingBy: space.userId })}
          onClose={() => setTakeOver(null)}
        />
      )}
    </>
  );
}
