import { useImperativeHandle, useRef, type Ref } from "react";
import { describeDay } from "../lib/dates";
import { quickDays, shortDay } from "../lib/when";
import { Picker, type PickerHandle, type PickerOption } from "./Picker";

/** Opens a row's day picker from elsewhere. False when the button is not on screen (narrow or touch). */
export interface WhenHandle {
  open(): boolean;
}

interface WhenPickerProps {
  due: string | null;
  today: string;
  onChange(due: string | null): void;
  /** What the picker is read out as: "Day", or "Day for “Buy milk”". */
  label: string;
  /** A chip with the day written on it (task sheet), or just an icon (rows). */
  look: "chip" | "icon";
  /** Shown instead of a day, for several tasks at once: "Day". */
  prompt?: string;
  handle?: Ref<WhenHandle>;
}

/** Opens the browser's calendar from a hidden date input. */
export function openCalendar(input: HTMLInputElement | null) {
  try {
    input?.showPicker();
  } catch {
    input?.focus();
  }
}

/**
 * The one way to choose a task's day: Today, Tomorrow, This weekend, Next week, No day, or a date
 * from the calendar. Each quick choice shows the date it stands for.
 */
export function WhenPicker({ due, today, onChange, label, look, prompt, handle }: WhenPickerProps) {
  const calendar = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const picker = useRef<PickerHandle>(null);

  useImperativeHandle(handle, () => ({
    open() {
      if (!box.current?.offsetParent) return false;
      picker.current?.open();
      return true;
    },
  }));

  const quick = quickDays(today);
  const options: PickerOption<string>[] = [
    ...quick.map((c) => ({ value: c.day, label: c.label, hint: c.hint })),
    ...(due && !quick.some((c) => c.day === due)
      ? [{ value: due, label: describeDay(due, today), hint: due < today ? undefined : shortDay(due) }]
      : []),
    { value: "none", label: "No day" },
    { value: "pick", label: "Pick a date…" },
  ];
  // A weekday name or "Yesterday" needs no date beside it when it is the same text.
  for (const o of options) if (o.hint === o.label) delete o.hint;

  return (
    <span className="when" ref={box}>
      <Picker
        chip={look === "chip"}
        bare={look === "icon"}
        handle={picker}
        label={label}
        icon="calendar"
        value={prompt ? "" : (due ?? "none")}
        empty={prompt ? "" : "none"}
        placeholder={prompt ?? "No day"}
        options={options}
        onChange={(v) => {
          if (v === "pick") openCalendar(calendar.current);
          else onChange(v === "none" ? null : v);
        }}
      />
      <input
        ref={calendar}
        type="date"
        className="when__calendar"
        tabIndex={-1}
        aria-hidden="true"
        value={due ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
      />
    </span>
  );
}
