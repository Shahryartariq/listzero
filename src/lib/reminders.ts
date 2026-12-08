import { describeTime, fromDay } from "./dates";
import type { Task } from "./types";

/** Minutes before a task's time that a reminder can be set to go off. 0 is at the time itself. */
export const REMIND_CHOICES = [0, 5, 10, 15, 30, 60] as const;

/** How late a reminder may still go out: the app was closed, or the phone was asleep. */
export const LATE_MS = 15 * 60_000;

type Timed = Pick<Task, "id" | "due" | "time">;

/** When a task's reminder goes off, in this device's time: its day and time, less `before` minutes. */
export function reminderAt(task: Pick<Task, "due" | "time">, before: number): number | null {
  if (!task.due || !task.time) return null;
  const [h = 0, m = 0] = task.time.split(":").map(Number);
  const at = fromDay(task.due);
  at.setHours(h, m, 0, 0);
  return at.getTime() - before * 60_000;
}

/**
 * The notification's tag. The app and the server use the same one, so a reminder that arrives both
 * ways shows once. A new day or time is a new reminder.
 */
export const reminderTag = (task: Timed): string => `task:${task.id}:${task.due}T${task.time}`;

/** Open tasks whose reminder time has come (and not more than LATE_MS ago), not yet shown. */
export function dueReminders(tasks: Task[], now: number, before: number, shown: ReadonlySet<string>): Task[] {
  return tasks.filter((t) => {
    if (t.completedAt !== null) return false;
    const at = reminderAt(t, before);
    return at !== null && at <= now && at > now - LATE_MS && !shown.has(reminderTag(t));
  });
}

/** The line under the task's name: "At 5:30 pm", "In 15 minutes, at 5:30 pm". */
export function reminderText(time: string, before: number): string {
  const when = describeTime(time);
  if (before === 0) return `At ${when}`;
  const ahead = before === 60 ? "1 hour" : `${before} minutes`;
  return `In ${ahead}, at ${when}`;
}

/** "Remind me" choices as they read in Settings. */
export function remindLabel(before: number): string {
  if (before === 0) return "At the task’s time";
  return before === 60 ? "1 hour before" : `${before} minutes before`;
}
