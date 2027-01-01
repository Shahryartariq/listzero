/** What the server tells the Mission Control page (server/manager.ts sends it, src/manager shows it). Times are ISO text. */
export type TaskState = "waiting" | "ready" | "working" | "in review" | "needs me" | "blocked" | "done" | "failed" | "skipped";

export type TaskKind = "hunt" | "watch" | "define" | "design" | "plan" | "build" | "review" | "prove" | "ship" | "rescue" | "learn";

export interface TaskLine {
  id: number;
  kind: TaskKind;
  title: string;
  state: TaskState;
  note: string;
  agent: string;
  departmentId: string | null;
  problemId: number | null;
  attempt: number;
  updatedAt: string;
  /** A question for the owner about one exact commit. */
  approval: { id: number; commit: string; question: string; reasons: string[] } | null;
}

export interface EventLine {
  id: number;
  at: string;
  kind: string;
  text: string;
  detail: string | null;
  taskId: number | null;
  problemId: number | null;
  from: string | null;
  to: string | null;
}

export interface Snapshot {
  now: string;
  runner: { status: "running" | "paused" | "stopped"; reason: string; heartbeatAt: string; pausedByOwner: boolean; canRelease: boolean } | null;
  /** A command the runner hasn't picked up yet. */
  pending: string[];
  money: { today: number; month: number; dailyLimit: number; monthlyLimit: number; timeZone: string } | null;
  counts: { problemsOpen: number; fixedThisWeek: number; tokensToday: number };
  departments: { id: string; name: string; purpose: string; agents: { name: string; role: string; model: string; skills: string[] }[] }[];
  /** What the agents are told before they start, newest first. department is null for everyone. */
  lessons: { id: number; text: string; department: string | null }[];
  /** An approved change on its way to the live site. */
  release: { taskId: number; step: string; note: string; pullRequest: number | null } | null;
  /** The Coordinator and the reviewers, who belong to no department. */
  guild: { name: string; role: string; model: string; skills: string[] }[];
  /** Everything not finished, and the last few that are. */
  tasks: TaskLine[];
  /** The latest things worth reading, newest first. */
  events: EventLine[];
}

export interface TaskDetail {
  task: TaskLine & { criteria: string[]; branch: string | null; commit: string | null; feedback: string | null };
  problem: { id: number; title: string; severity: string; steps: string[]; expected: string; actual: string; place: string; status: string } | null;
  /** What the Release Manager wrote for the owner. */
  release: { title: string; changes: string; risk: string; undo: string } | null;
  pullRequest: number | null;
  evidence: { id: number; kind: string; title: string; passed: boolean | null; at: string; picture: boolean }[];
  runs: { agent: string; model: string; skills: string[]; startedAt: string; endedAt: string | null; result: string | null; costUsd: number; tokens: number }[];
  events: EventLine[];
}

export interface ProblemLine {
  id: number;
  title: string;
  severity: "low" | "medium" | "high";
  place: string;
  status: "open" | "fixing" | "proven" | "fixed" | "closed";
  secret: boolean;
  foundAt: string;
  /** The newest step of its fix. */
  fix: { taskId: number; kind: TaskKind; state: TaskState; note: string; updatedAt: string } | null;
}

export interface ProofLine {
  id: number;
  kind: string;
  title: string;
  passed: boolean | null;
  at: string;
  picture: boolean;
  taskId: number;
  task: string;
}

export interface Money {
  /** The last 14 days, oldest first. */
  days: { day: string; usd: number }[];
  agents: { name: string; model: string; today: number; month: number; runs: number }[];
  work: { problemId: number; title: string; status: string; usd: number }[];
  limits: { daily: number; monthly: number; agent: number | null; task: number | null } | null;
}
