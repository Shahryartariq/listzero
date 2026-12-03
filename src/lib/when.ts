import { addDays, describeDay, fromDay, nextWeekday, weekday } from "./dates";

export interface WhenChoice {
  label: string;
  day: string;
  /** The date itself, like "Sat 6 Dec". */
  hint: string;
}

const SHORT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

/** "Sat 6 Dec". */
export const shortDay = (day: string): string => SHORT.format(fromDay(day));

/**
 * The quick choices for a task's day: Today, Tomorrow, This weekend (Saturday, from Monday to
 * Thursday) and Next week (Monday). A choice that lands on the same day as an earlier one is left out.
 */
export function quickDays(today: string): WhenChoice[] {
  const wd = weekday(today);
  const all = [
    { label: "Today", day: today },
    { label: "Tomorrow", day: addDays(today, 1) },
    ...(wd >= 1 && wd <= 5 ? [{ label: "This weekend", day: addDays(today, 6 - wd) }] : []),
    { label: "Next week", day: nextWeekday(today, 1) },
  ];
  const seen = new Set<string>();
  return all
    .filter((c) => (seen.has(c.day) ? false : (seen.add(c.day), true)))
    .map((c) => ({ ...c, hint: shortDay(c.day) }));
}

/** What a task's day reads as in a message: "Moved to Tomorrow.", "Moved to Sat 6 Dec." */
export function movedMessage(due: string | null, today: string): string {
  return due ? `Moved to ${describeDay(due, today)}.` : "Day removed.";
}
