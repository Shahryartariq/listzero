import type { Task } from "../lib/types";
import type { Space } from "./space";

/**
 * Moving one of the person's own lists to Shared takes a request, and the list stays usable while it
 * is away. `sent` is what went with the request, `now` the list's tasks when the reply came. Returns
 * the shared lists with what the server still has to hear: tasks it wasn't sent, ones changed since,
 * and ones deleted (or moved elsewhere) since.
 */
export function handOver(space: Space, listId: string, sent: Task[], now: Task[]): Space {
  const waiting = changedSince(sent, now).map((t) => ({ ...t, listId }));
  const here = new Set(now.map((t) => t.id));
  const known = { ...space.known };
  // Known to the server and not here: that is how a deletion waits to be sent.
  for (const t of sent) if (!here.has(t.id)) known[`${listId}:${t.id}`] = { ...t, listId };
  return { ...space, tasks: [...space.tasks, ...waiting], known };
}

/** The tasks the server doesn't have as they are now. */
export function changedSince(sent: Task[], now: Task[]): Task[] {
  const had = new Map(sent.map((t) => [t.id, JSON.stringify(t)]));
  return now.filter((t) => had.get(t.id) !== JSON.stringify(t));
}
