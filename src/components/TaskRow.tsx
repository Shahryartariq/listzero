import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { doneByLabel, nameOf, onItLabel, useSpace } from "../shared/space";
import { REPEAT_LABEL, addDays, describeDay, describeMinutes, describeTime } from "../lib/dates";
import { nextStep } from "../lib/store";
import { movedMessage } from "../lib/when";
import { PRIORITY_LABEL, type Task, type TaskList } from "../lib/types";
import { useSelection, type PickHow } from "../state/selection";
import { useStore, type Store } from "../state/store-context";
import { useOpenTask } from "../state/useOpenTask";
import { Icon } from "./Icon";
import { useReorder, type GripProps } from "./useReorder";
import { DaySheet } from "./DaySheet";
import { WhenPicker, type WhenHandle } from "./WhenPicker";

/**
 * What every row of a list needs from the store, in one object that stays the same while none of it
 * changes. Rows are memoised on it: typing in a task, or ticking one, redraws that row only, not
 * every row on the page.
 */
interface RowEnv {
  today: string;
  /** Rows show days, times, lengths and lists (not "Name only"). */
  details: boolean;
  readOnly: boolean;
  lists: TaskList[];
  toggle(id: string): void;
  open(id: string): void;
  setDue(ids: string[], due: string | null, message: string): void;
  /** Opens the day choices as a sheet (after a swipe to the left on a touch screen). */
  pickDay(id: string): void;
  /** Adds a task to the selection or takes it out (Shift for everything between). */
  select(id: string, how: PickHow): void;
}

interface TaskRowProps {
  task: Task;
  env: RowEnv;
  /** "Abdullah is on it", or "Done by you", in a shared list. */
  who?: string;
  /** Show the due day. Views that are already about one day leave it out. */
  showDay?: boolean;
  showList?: boolean;
  /** A one-tap move shown at the end of the row. */
  quick?: "tomorrow" | "today";
  /** The task was just finished and is on its way out of the list. */
  leaving?: boolean;
  /** Called just before an open task is finished, so the list can keep showing it for a moment. */
  onFinish?(task: Task): void;
  /** A handle to drag the task up and down (useReorder), and where to draw it meanwhile. */
  grip?: GripProps;
  /** The id of the text that says how to move a task. */
  gripHelp?: string;
  dragStyle?: CSSProperties;
  dragging?: boolean;
  /** Part of the selection (SelectionBar). */
  selected?: boolean;
  /** Some tasks are selected: a press on a task selects it instead of opening it. */
  selecting?: boolean;
}

const LEAVE_MS = 320;

/** How long a finger rests on a task before it is selected. */
const HOLD_MS = 450;

/** How far a swipe must go to count: a third of the row, at most 7.5rem. */
const swipeLimit = (row: HTMLElement) => Math.min(row.offsetWidth / 3, 120);

/** A touch that is following a finger across a row. */
interface Swipe {
  pointer: number;
  x: number;
  y: number;
  /** Set once the finger has gone sideways more than up or down. */
  sideways: boolean;
}

export function Zero({
  checked,
  priority = 0,
  label,
  onToggle,
  disabled = false,
}: {
  checked: boolean;
  priority?: number;
  label: string;
  onToggle(): void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="zero"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      data-priority={priority}
      onClick={onToggle}
      disabled={disabled}
    >
      <span className="zero__ring">
        <span className="zero__check">
          <Icon name="check" size={14} />
        </span>
      </span>
    </button>
  );
}

const TaskRow = memo(function TaskRow({
  task,
  env,
  who,
  showDay = true,
  showList = true,
  quick,
  leaving = false,
  onFinish,
  grip,
  gripHelp,
  dragStyle,
  dragging = false,
  selected = false,
  selecting = false,
}: TaskRowProps) {
  const done = task.completedAt !== null;
  const list = showList ? env.lists.find((l) => l.id === task.listId) : undefined;
  const next = done ? null : nextStep(task);
  const stepsDone = task.steps.filter((s) => s.done).length;

  // The day picker at the end of the row. A row builds it only once it is pointed at or focused,
  // so a list of hundreds stays light; W and a right-click open it too.
  const canWhen = !done && !leaving && !env.readOnly;
  const when = useRef<WhenHandle>(null);
  const [armed, setArmed] = useState(false);
  const wantWhen = useRef(false);
  const openWhen = (): boolean => {
    if (!canWhen) return false;
    if (when.current) {
      // Where the button is out of sight (a narrow window), the task sheet has the same choices.
      if (!when.current.open()) env.open(task.id);
    } else {
      wantWhen.current = true;
      setArmed(true);
    }
    return true;
  };
  useEffect(() => {
    if (!armed || !wantWhen.current) return;
    wantWhen.current = false;
    if (!when.current?.open()) env.open(task.id);
  }, [armed, env, task.id]);

  // On a touch screen: swipe right to finish (or bring back) a task, left to choose its day.
  const swipe = useRef<Swipe | null>(null);
  const [dx, setDx] = useState(0);
  const [limit, setLimit] = useState(120);
  const swiped = useRef(false);
  const canSwipe = !leaving && !env.readOnly;
  const endSwipe = (row: HTMLElement) => {
    const s = swipe.current;
    swipe.current = null;
    setDx(0);
    if (!s?.sideways) return;
    swiped.current = true;
    const reach = swipeLimit(row);
    if (dx >= reach) toggle();
    else if (dx <= -reach && !done) env.pickDay(task.id);
  };
  const reached = Math.abs(dx) >= limit;

  // A finger resting on a task selects it (and starts selecting), as on most phones.
  const hold = useRef(0);
  const stopHold = () => window.clearTimeout(hold.current);
  useEffect(() => stopHold, []);
  useEffect(() => {
    if (reached) navigator.vibrate?.(8);
  }, [reached]);

  const toggle = () => {
    if (leaving) return;
    // The task is saved as finished right away; only the row lingers.
    if (!done) onFinish?.(task);
    env.toggle(task.id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    // Ctrl+X, Cmd+W and the like belong to the browser.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "x" || e.key === "X") {
      e.preventDefault();
      toggle();
    } else if (e.key === "w" || e.key === "W") {
      if (openWhen()) e.preventDefault();
    }
  };

  const late = !done && task.due !== null && task.due < env.today;
  const details = env.details;

  return (
    <li
      className="row"
      data-done={done}
      data-leaving={leaving}
      data-task={leaving ? undefined : task.id}
      data-dragging={dragging || undefined}
      style={
        dx !== 0
          ? ({
              ...dragStyle,
              "--swipe-x": `${dx}px`,
              "--swipe-p": `${Math.round(Math.min(1, Math.abs(dx) / limit) * 100)}%`,
            } as CSSProperties)
          : dragStyle
      }
      inert={leaving}
      data-swipe={dx > 0 ? "right" : dx < 0 ? "left" : undefined}
      data-reached={(dx !== 0 && reached) || undefined}
      onPointerDown={(e) => {
        swiped.current = false;
        if (e.pointerType !== "touch" || !canSwipe || (e.target as Element).closest(".row__grip")) return;
        swipe.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, sideways: false };
        stopHold();
        hold.current = window.setTimeout(() => {
          swipe.current = null;
          // The finger lifts on top of the task; that is not a tap on it.
          swiped.current = true;
          navigator.vibrate?.(10);
          env.select(task.id, "toggle");
        }, HOLD_MS);
      }}
      onPointerMove={(e) => {
        const s = swipe.current;
        if (!s || e.pointerId !== s.pointer) return;
        const mx = e.clientX - s.x;
        if (Math.abs(mx) > 8 || Math.abs(e.clientY - s.y) > 8) stopHold();
        if (!s.sideways) {
          if (Math.abs(mx) < 12) return;
          // Up or down is scrolling; leave it to the browser.
          if (Math.abs(e.clientY - s.y) > Math.abs(mx)) {
            swipe.current = null;
            return;
          }
          s.sideways = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          setLimit(swipeLimit(e.currentTarget));
        }
        // A finished task can only be brought back (to the right).
        setDx(done ? Math.max(0, mx) : mx);
      }}
      onPointerUp={(e) => {
        stopHold();
        if (swipe.current) endSwipe(e.currentTarget);
      }}
      onPointerCancel={() => {
        stopHold();
        swipe.current = null;
        setDx(0);
      }}
      onClickCapture={(e) => {
        // The tap that ends a swipe is not a tap on the task.
        if (!swiped.current) return;
        swiped.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerEnter={(e) => e.pointerType === "mouse" && setArmed(true)}
      onFocus={() => setArmed(true)}
      onContextMenu={(e) => {
        // A long press on a touch screen selects the task instead (above).
        if ((e.nativeEvent as PointerEvent).pointerType === "touch") {
          if (canSwipe) e.preventDefault();
          return;
        }
        if (openWhen()) e.preventDefault();
      }}
      data-selected={selected || undefined}
    >
      <Zero
        checked={done || leaving}
        priority={done || leaving ? 0 : task.priority}
        label={done ? `Mark “${task.title}” as not done` : `Mark “${task.title}” as done`}
        onToggle={toggle}
        disabled={env.readOnly}
      />
      <button
        type="button"
        className="row__body"
        data-row={leaving ? undefined : true}
        aria-pressed={selecting && !env.readOnly ? selected : undefined}
        onClick={(e) => {
          if (!env.readOnly && !leaving) {
            if (e.shiftKey) return env.select(task.id, "range");
            if (e.metaKey || e.ctrlKey || selecting) return env.select(task.id, "toggle");
          }
          env.open(task.id);
        }}
        onKeyDown={onKeyDown}
      >
        <span className="row__title">{task.title}</span>
        <span className="row__meta">
          {!done && task.priority > 0 && (
            <span className={`meta meta--p${task.priority}`}>
              <Icon name="flag" size={15} />
              {PRIORITY_LABEL[task.priority]}
            </span>
          )}
          {task.doing && !done && <span className="meta meta--doing">{who ?? "Doing"}</span>}
          {done && who && <span className="meta">{who}</span>}
          {next && (
            <span className="meta meta--next">
              Next: {next}
              <span className="sr-only">,</span> ({stepsDone}/{task.steps.length})
            </span>
          )}
          {details && showDay && task.due && (
            <span className={late ? "meta meta--late" : "meta"}>
              <Icon name="calendar" size={15} />
              {describeDay(task.due, env.today)}
            </span>
          )}
          {details && task.time && <span className="meta">{describeTime(task.time)}</span>}
          {details && task.estimate !== null && (
            <span className="meta">
              <Icon name="timer" size={15} />
              {describeMinutes(task.estimate)}
            </span>
          )}
          {details && task.repeat && (
            <span className="meta">
              <Icon name="repeat" size={15} />
              {REPEAT_LABEL[task.repeat]}
            </span>
          )}
          {details && list && (
            <span className="meta">
              <span className="dot" style={{ "--dot": `var(--c-${list.color})` } as React.CSSProperties} />
              {list.name}
            </span>
          )}
        </span>
      </button>
      <span className="row__side">
        {quick && !done && !env.readOnly && (
          <button
            type="button"
            className="btn btn--quiet btn--small"
            onClick={() =>
              quick === "tomorrow"
                ? env.setDue([task.id], addDays(env.today, 1), "Moved to tomorrow.")
                : env.setDue([task.id], env.today, "Moved to today.")
            }
            aria-label={quick === "tomorrow" ? `Move “${task.title}” to tomorrow` : `Move “${task.title}” to today`}
          >
            {quick === "tomorrow" ? "Tomorrow" : "Today"}
          </button>
        )}
        {canWhen && armed && (
          <WhenPicker
            look="icon"
            label={`Day for “${task.title}”`}
            due={task.due}
            today={env.today}
            handle={when}
            onChange={(due) => env.setDue([task.id], due, movedMessage(due, env.today))}
          />
        )}
      </span>
      {dx !== 0 && (
        <span className="row__swipe" aria-hidden="true">
          <Icon name={dx > 0 ? (done ? "undo" : "check") : "calendar"} size={22} />
        </span>
      )}
      {grip && !leaving && (
        <button
          type="button"
          className="row__grip"
          aria-label={`Reorder “${task.title}”`}
          aria-describedby={gripHelp}
          onPointerDown={grip.onPointerDown}
          onKeyDown={grip.onKeyDown}
        >
          <Icon name="grip" size={18} />
        </button>
      )}
    </li>
  );
});

/**
 * A list of task rows. A task that has just been finished stays in place for a moment,
 * ticked and fading, so the tick is seen before the row goes.
 */
export function TaskRows({
  tasks,
  cards = false,
  onMove,
  ...rest
}: {
  tasks: Task[];
  cards?: boolean;
  /** Lets tasks be dragged up and down; `to` is the new index in `tasks`. */
  onMove?(id: string, to: number): void;
} & Omit<
  TaskRowProps,
  "task" | "env" | "who" | "leaving" | "onFinish" | "grip" | "gripHelp" | "dragStyle" | "dragging" | "selected" | "selecting"
>) {
  const store = useStore();
  const space = useSpace();
  const openTask = useOpenTask();
  const selection = useSelection();
  const list = useRef<HTMLUListElement>(null);
  // The store object is new after every change; rows get the parts they use, kept steady.
  const latest = useRef({ store, openTask, tasks });
  latest.current = { store, openTask, tasks };
  const toggle = useCallback((id: string) => latest.current.store.toggleTask(id), []);
  const open = useCallback((id: string) => latest.current.openTask(id), []);
  const setDue = useCallback(
    (ids: string[], due: string | null, message: string) => latest.current.store.setDue(ids, due, message),
    [],
  );
  const [dayFor, setDayFor] = useState<string | null>(null);
  const pickDay = useCallback((id: string) => setDayFor(id), []);
  const currentStore = useCallback((): Store => latest.current.store, []);
  const pick = selection.pick;
  const select = useCallback((id: string, how: PickHow) => pick(id, how, currentStore), [pick, currentStore]);
  const today = store.today;
  const details = !store.data.settings.quiet;
  const readOnly = store.readOnly === true;
  const lists = store.data.lists;
  const env = useMemo<RowEnv>(
    () => ({ today, details, readOnly, lists, toggle, open, setDue, pickDay, select }),
    [today, details, readOnly, lists, toggle, open, setDue, pickDay, select],
  );
  const dayTask = dayFor ? tasks.find((t) => t.id === dayFor) : undefined;
  const help = useId();
  // Nothing moves in a list the person can only view.
  const move = store.readOnly ? undefined : onMove;
  // While a finished row lingers, the rows are not where the list says: no dragging until it goes.
  const reorder = useReorder(
    tasks.map((t) => t.id),
    list,
    move,
  );
  const [ghosts, setGhosts] = useState<{ task: Task; index: number }[]>([]);
  const timers = useRef<number[]>([]);

  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
    },
    [],
  );

  const onFinish = useCallback((task: Task) => {
    const { store: now, tasks: shown } = latest.current;
    if (now.data.settings.calm || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const index = shown.findIndex((t) => t.id === task.id);
    setGhosts((list) => [...list.filter((g) => g.task.id !== task.id), { task, index }]);
    timers.current.push(
      window.setTimeout(() => setGhosts((list) => list.filter((g) => g.task.id !== task.id)), LEAVE_MS),
    );
  }, []);

  const ids = new Set(tasks.map((t) => t.id));
  const rows: { task: Task; leaving: boolean }[] = tasks.map((task) => ({ task, leaving: false }));
  // Ghosts go back where they were, unless Undo has already brought the real task back.
  for (const ghost of [...ghosts].sort((a, b) => a.index - b.index)) {
    if (ids.has(ghost.task.id)) continue;
    rows.splice(Math.min(Math.max(ghost.index, 0), rows.length), 0, { task: ghost.task, leaving: true });
  }

  if (rows.length === 0) return null;
  const whoFor = (task: Task): string | undefined => {
    if (task.completedAt !== null) return task.doneBy ? doneByLabel(nameOf(space, task.doneBy)) : undefined;
    return task.doing && task.doingBy ? onItLabel(nameOf(space, task.doingBy)) : undefined;
  };
  const sortable = Boolean(move) && ghosts.length === 0;
  return (
    <>
      <ul
        ref={list}
        className={cards ? "rows rows--cards" : "rows"}
        data-sortable={move ? true : undefined}
        data-dragging={reorder.dragging || undefined}
      >
        {rows.map(({ task, leaving }) => {
          const place = sortable && !leaving ? reorder.styleFor(task.id) : { dragging: false };
          return (
            <TaskRow
              key={task.id}
              task={task}
              env={env}
              who={whoFor(task)}
              leaving={leaving}
              onFinish={onFinish}
              grip={sortable ? reorder.gripFor(task.id) : undefined}
              gripHelp={help}
              dragStyle={place.style}
              dragging={place.dragging}
              selected={selection.ids.has(task.id)}
              selecting={selection.ids.size > 0}
              {...rest}
            />
          );
        })}
      </ul>
      {move && (
        <>
          <p id={help} hidden>
            Drag up or down, or use the arrow keys.
          </p>
          <p className="sr-only" aria-live="polite">
            {reorder.said}
          </p>
        </>
      )}
      {dayTask && (
        <DaySheet
          task={dayTask}
          today={today}
          onClose={() => setDayFor(null)}
          onPick={(due) => setDue([dayTask.id], due, movedMessage(due, today))}
        />
      )}
    </>
  );
}
