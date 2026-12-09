import { useRef } from "react";
import type { Task } from "../lib/types";
import { quickDays } from "../lib/when";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { openCalendar } from "./WhenPicker";

interface DaySheetProps {
  task: Task;
  today: string;
  onPick(due: string | null): void;
  onClose(): void;
}

/**
 * The day choices as a sheet from the bottom of a phone screen, opened by swiping a task to the left.
 * The same choices as the day menu on wider screens (WhenPicker).
 */
export function DaySheet({ task, today, onPick, onClose }: DaySheetProps) {
  const calendar = useRef<HTMLInputElement>(null);
  const choose = (due: string | null) => {
    onClose();
    if (due !== task.due) onPick(due);
  };
  const option = (key: string, label: string, due: string | null, hint?: string) => (
    <button key={key} type="button" className="days__opt" aria-pressed={task.due === due} onClick={() => choose(due)}>
      <span className="days__label">{label}</span>
      {hint && <span className="days__hint">{hint}</span>}
      {task.due === due && <Icon name="check" size={18} />}
    </button>
  );
  return (
    <Sheet title={`Day for “${task.title}”`} small onClose={onClose}>
      <div className="days" role="group" aria-label="Choose a day">
        {quickDays(today).map((c) => option(c.day, c.label, c.day, c.hint))}
        {option("none", "No day", null)}
        <span className="when">
          <button type="button" className="days__opt" onClick={() => openCalendar(calendar.current)}>
            <span className="days__label">Pick a date…</span>
            <Icon name="calendar" size={18} />
          </button>
          <input
            ref={calendar}
            type="date"
            className="when__calendar"
            tabIndex={-1}
            aria-hidden="true"
            value={task.due ?? ""}
            onChange={(e) => e.target.value && choose(e.target.value)}
          />
        </span>
      </div>
    </Sheet>
  );
}
