/** Turns what the server sends into the few words the page shows. */
import type { Snapshot, TaskLine } from "./types";

export type Look = "working" | "you" | "queued" | "done" | "rest" | "empty";
export const LOOKS: Record<Look, { mark: string; word: string }> = {
  working: { mark: "●", word: "Working" },
  you: { mark: "?", word: "Needs you" },
  queued: { mark: "…", word: "Up next" },
  done: { mark: "✓", word: "Done" },
  rest: { mark: "–", word: "Resting" },
  empty: { mark: "○", word: "No one yet" },
};

export const problemName = (id: number) => `P${String(id).padStart(3, "0")}`;

export function lookOf(task: TaskLine): Look {
  switch (task.state) {
    case "working":
      return "working";
    case "needs me":
    case "blocked":
      return "you";
    case "done":
      return "done";
    case "failed":
      return "rest";
    default:
      return "queued";
  }
}

const WEIGHT: Look[] = ["working", "you", "queued", "done", "rest"];

/** What a department is doing: its most pressing task, or a rest. A finished task counts for an hour. */
export function departmentNow(snapshot: Snapshot, id: string): { look: Look; line: string; tasks: TaskLine[] } {
  const department = snapshot.departments.find((d) => d.id === id);
  const tasks = snapshot.tasks.filter((t) => t.departmentId === id);
  if (!department?.agents.length) return { look: "empty", line: "Joins in the next milestone", tasks };
  const recent = Date.parse(snapshot.now) - 3_600_000;
  const [top] = tasks
    .filter((t) => (t.state !== "done" && t.state !== "failed") || Date.parse(t.updatedAt) > recent)
    .sort((a, b) => WEIGHT.indexOf(lookOf(a)) - WEIGHT.indexOf(lookOf(b)));
  if (!top) return { look: "rest", line: "Nothing to do right now", tasks };
  // While a change is with the reviewer or the Prover, its author waits.
  if (top.state === "in review") return { look: "queued", line: "Waiting for the review and the test", tasks };
  return { look: lookOf(top), line: top.state === "working" ? top.note || top.title : top.title, tasks };
}

export function coordinatorLine(snapshot: Snapshot): string {
  const own = snapshot.tasks.find((t) => t.kind === "triage" && t.state === "working");
  if (own) return "Deciding what to do about a problem";
  const review = snapshot.tasks.find((t) => t.kind === "review" && t.state === "working");
  if (review) return "Waiting for the reviewer";
  return snapshot.events.find((e) => e.kind === "handoff")?.text ?? "Waiting for the first problem";
}

/** The runner writes a sign of life every two seconds. A minute without one means it is off. */
export type RunnerNow = "never" | "off" | "running" | "paused" | "stopped";
export function runnerNow(snapshot: Snapshot): RunnerNow {
  const { runner } = snapshot;
  if (!runner) return "never";
  if (runner.status === "stopped") return "stopped";
  if (Date.parse(snapshot.now) - Date.parse(runner.heartbeatAt) > 60_000) return "off";
  return runner.status;
}

/** What was being worked on when the runner went off isn't being worked on now, whatever its last note says. */
export function honest(snapshot: Snapshot): Snapshot {
  if (["running", "paused"].includes(runnerNow(snapshot))) return snapshot;
  return { ...snapshot, tasks: snapshot.tasks.map((t) => (t.state === "working" ? { ...t, state: "ready", note: "Interrupted. It goes on when the runner is back." } : t)) };
}

export const money = (usd: number) => `$${usd.toFixed(2)}`;
export const count = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n));

export function ago(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / 1_440)} d`;
}
export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const dayName = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
