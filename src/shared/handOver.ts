import type { Task } from "../lib/types";
import type { Space } from "./space";

/**
 * Moving one of the person's own lists to Shared takes a request, and the list stays usable while it
 * is away. `sent` is what went with the request, `now` the list's tasks when the reply came. Returns
 * the shared lists with every task that is here now, so none is off the screen until a sync answers,
 * and with what was sent as known to the server: the next sync sends only what is different.
 */
export function handOver(space: Space, listId: string, sent: Task[], now: Task[]): Space {
  const sentById = new Map(sent.map((t) => [t.id, t]));
  const ids = new Set([...sent, ...now].map((t) => t.id));
  const known = { ...space.known };
  // A sync may have brought the new list already. The server's copy is then the one to go by.
  for (const t of sent) known[`${listId}:${t.id}`] ??= { ...t, listId };
  const tasks = now.map((t) => {
    const before = sentById.get(t.id);
    const server = known[`${listId}:${t.id}`];
    return before && server ? { ...server, ...differences(before, t), listId } : { ...t, listId };
  });
  return { ...space, tasks: [...space.tasks.filter((t) => t.listId !== listId || !ids.has(t.id)), ...tasks], known };
}

/** The fields of a task that are not as they were, with their values now. */
function differences(before: Task, now: Task): Partial<Task> {
  const fields = Object.keys({ ...before, ...now }) as (keyof Task)[];
  return Object.fromEntries(fields.filter((f) => JSON.stringify(before[f]) !== JSON.stringify(now[f])).map((f) => [f, now[f]]));
}

/** The tasks the server doesn't have as they are now. */
export function changedSince(sent: Task[], now: Task[]): Task[] {
  const had = new Map(sent.map((t) => [t.id, JSON.stringify(t)]));
  return now.filter((t) => had.get(t.id) !== JSON.stringify(t));
}
