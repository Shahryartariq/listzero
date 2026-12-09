import type { Task } from "./types";

/**
 * The page a task shows up on: Today for anything due today or earlier, Upcoming for later days,
 * otherwise its list, or the Inbox.
 */
export function placeOf(task: Pick<Task, "due" | "listId">, today: string): string {
  if (task.due) return task.due <= today ? "/today" : "/upcoming";
  return task.listId ? `/list/${task.listId}` : "/inbox";
}
