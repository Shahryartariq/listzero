/** Turns what the server sends into the few words the page shows. */
import type { ProblemLine, Snapshot, TaskDetail, TaskLine } from "./types";

export type Look = "working" | "you" | "queued" | "done" | "rest" | "empty";
export const LOOKS: Record<Look, { mark: string; word: string }> = {
  working: { mark: "●", word: "Working" },
  you: { mark: "?", word: "Needs you" },
  queued: { mark: "…", word: "Up next" },
  done: { mark: "✓", word: "Done" },
  rest: { mark: "–", word: "Resting" },
  empty: { mark: "○", word: "No one yet" },
};

export const SEVERITY: Record<ProblemLine["severity"], { mark: string; word: string }> = { high: { mark: "▲", word: "High" }, medium: { mark: "◆", word: "Medium" }, low: { mark: "●", word: "Low" } };
export const PROBLEM: Record<ProblemLine["status"], string> = { open: "New", fixing: "Being fixed", proven: "Fixed, not live", fixed: "Live", closed: "Closed" };

export const problemName = (id: number) => `P${String(id).padStart(3, "0")}`;

export function lookOf(task: TaskLine): Look {
  switch (task.state) {
    case "working":
      return "working";
    case "needs me":
      return "you";
    case "done":
      return "done";
    case "failed":
    case "skipped":
      return "rest";
    default:
      return "queued";
  }
}

export const isOver = (task: Pick<TaskLine, "state">) => task.state === "done" || task.state === "failed" || task.state === "skipped";

const WEIGHT: Look[] = ["working", "you", "queued", "done", "rest"];

/** What a department is doing: its most pressing task, or a rest. A finished task counts for an hour. */
export function departmentNow(snapshot: Snapshot, id: string): { look: Look; line: string; tasks: TaskLine[] } {
  const department = snapshot.departments.find((d) => d.id === id);
  const tasks = snapshot.tasks.filter((t) => t.departmentId === id);
  if (!department?.agents.length) return { look: "empty", line: "Starts with the runner", tasks };
  // Putting a change live is the runner's work, and Ship's to show.
  if (id === "ship") {
    if (snapshot.release) return { look: snapshot.release.step === "late" ? "you" : "working", line: snapshot.release.note, tasks };
    const asked = snapshot.tasks.filter((t) => t.approval).length;
    if (asked) return { look: "you", line: asked === 1 ? "One fix needs your yes" : `${asked} fixes need your yes`, tasks };
  }
  const recent = Date.parse(snapshot.now) - 3_600_000;
  const [top] = tasks
    .filter((t) => !isOver(t) || Date.parse(t.updatedAt) > recent)
    .sort((a, b) => WEIGHT.indexOf(lookOf(a)) - WEIGHT.indexOf(lookOf(b)) || b.id - a.id);
  if (!top) return { look: "rest", line: id === "improve" ? "Watching the live site" : "Nothing to do right now", tasks };
  if (top.state === "in review") return { look: "queued", line: top.note || top.title, tasks };
  // The fix is the owner's to answer now, and Ship says so.
  if (top.approval) return { look: "done", line: "Fixed it", tasks };
  return { look: lookOf(top), line: ["working", "done", "skipped", "blocked"].includes(top.state) ? top.note || top.title : top.title, tasks };
}

export function coordinatorLine(snapshot: Snapshot): string {
  if (snapshot.tasks.some((t) => t.kind === "rescue" && t.departmentId === null && t.state === "working")) return "Helping with stuck work";
  if (snapshot.tasks.some((t) => t.kind === "review" && t.state === "working")) return "Waiting for the reviewer";
  return snapshot.events.find((e) => ["handoff", "live", "learned"].includes(e.kind))?.text ?? "Waiting for the first problem";
}

/** A second try proves the same things again. The newest of each counts, and the rest is history. */
export function byTry(evidence: TaskDetail["evidence"]) {
  const seen = new Set<string>();
  const last = evidence.filter((e) => e.picture || (!seen.has(e.title) && seen.add(e.title)));
  return { last, earlier: evidence.filter((e) => !last.includes(e)) };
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
