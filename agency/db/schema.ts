/**
 * Mission Control's state: what the agents are doing, found, proved and cost. It lives in a database
 * of its own. The runner writes it; the dashboard reads it and adds commands (see grants.sql).
 */
import {
  bigserial,
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/** "blocked": someone above is looking at why it got stuck. "skipped": a step this piece of work doesn't need. */
export type TaskState = "waiting" | "ready" | "working" | "in review" | "needs me" | "blocked" | "done" | "failed" | "skipped";
/** One piece of work goes hunt or watch, define, design, plan, build, review, prove, ship, learn. "rescue" is help for a stuck one. */
export type TaskKind = "hunt" | "watch" | "define" | "design" | "plan" | "build" | "review" | "prove" | "ship" | "rescue" | "learn";
export type Severity = "low" | "medium" | "high";
export type RunnerStatus = "running" | "paused" | "stopped";
export type CommandKind = "pause" | "resume" | "stop" | "approve" | "reject" | "change" | "dismiss";
/** How far an approved change is on its way to the live site. */
export type ReleaseStep = "queued" | "checks" | "deploy" | "late" | "live" | "failed";

const bytes = customType<{ data: Uint8Array; driverData: Uint8Array }>({ dataType: () => "bytea" });
const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const department = pgTable("department", {
  id: text("id").primaryKey(),
  position: integer("position").notNull(),
  name: text("name").notNull(),
  /** What it does, in one plain sentence. */
  purpose: text("purpose").notNull(),
});

export const agent = pgTable("agent", {
  id: text("id").primaryKey(),
  /** null for the Coordinator and the reviewers, who work across departments. */
  departmentId: text("department_id").references(() => department.id),
  name: text("name").notNull(),
  role: text("role").notNull(),
  model: text("model").notNull(),
  skills: jsonb("skills").$type<string[]>().notNull(),
});

export const problem = pgTable("problem", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  severity: text("severity").$type<Severity>().notNull(),
  steps: jsonb("steps").$type<string[]>().notNull(),
  expected: text("expected").notNull(),
  actual: text("actual").notNull(),
  place: text("place").notNull(),
  /** A weakness someone could use: its fix is never pushed before the owner approves it. */
  secret: boolean("secret").notNull().default(false),
  status: text("status").$type<"open" | "fixing" | "proven" | "fixed" | "closed">().notNull().default("open"),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const task = pgTable(
  "task",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").$type<TaskKind>().notNull(),
    title: text("title").notNull(),
    brief: jsonb("brief").$type<Record<string, unknown>>().notNull(),
    state: text("state").$type<TaskState>().notNull(),
    departmentId: text("department_id").references(() => department.id),
    agentId: text("agent_id").notNull().references(() => agent.id),
    problemId: integer("problem_id").references(() => problem.id),
    /** The build task a review, a retest or a release note belongs to, or the stuck task a rescue is for. */
    parentId: integer("parent_id"),
    attempt: integer("attempt").notNull().default(1),
    branch: text("branch"),
    baseCommit: text("base_commit"),
    commit: text("commit"),
    /** What is happening now, in one plain sentence. */
    note: text("note").notNull().default(""),
    /** Why the last attempt came back. */
    feedback: text("feedback"),
    createdAt: at("created_at").notNull().defaultNow(),
    startedAt: at("started_at"),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (table) => [index("task_state_idx").on(table.state), index("task_parent_idx").on(table.parentId)],
);

export const taskDependency = pgTable(
  "task_dependency",
  {
    taskId: integer("task_id").notNull().references(() => task.id),
    dependsOn: integer("depends_on").notNull().references(() => task.id),
  },
  (table) => [primaryKey({ columns: [table.taskId, table.dependsOn] })],
);

export const run = pgTable(
  "run",
  {
    id: uuid("id").primaryKey(),
    taskId: integer("task_id").notNull().references(() => task.id),
    agentId: text("agent_id").notNull().references(() => agent.id),
    model: text("model").notNull(),
    skills: jsonb("skills").$type<string[]>().notNull(),
    startedAt: at("started_at").notNull().defaultNow(),
    endedAt: at("ended_at"),
    /** "done", "failed" or "stopped". */
    result: text("result"),
    inputTokens: integer("input_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** Worked out from list prices as each answer arrives: close to the bill, not the bill. */
    costUsd: doublePrecision("cost_usd").notNull().default(0),
  },
  (table) => [index("run_started_idx").on(table.startedAt), index("run_task_idx").on(table.taskId)],
);

/** Everything that happened, in order. A trigger refuses to change or delete a row (migration 0001). */
export const event = pgTable("event", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  at: at("at").notNull().defaultNow(),
  kind: text("kind").notNull(),
  /** One plain sentence. */
  text: text("text").notNull(),
  /** For an agent's action: the exact command or file. */
  detail: text("detail"),
  taskId: integer("task_id"),
  problemId: integer("problem_id"),
  agentId: text("agent_id"),
  /** For a handoff: the departments it went from and to. */
  fromDepartment: text("from_department"),
  toDepartment: text("to_department"),
});

export const evidence = pgTable(
  "evidence",
  {
    id: serial("id").primaryKey(),
    taskId: integer("task_id").notNull().references(() => task.id),
    kind: text("kind").$type<"test" | "check" | "diff" | "screenshot" | "review" | "live">().notNull(),
    title: text("title").notNull(),
    passed: boolean("passed"),
    commit: text("commit"),
    body: text("body"),
    image: bytes("image"),
    mime: text("mime"),
    at: at("at").notNull().defaultNow(),
  },
  (table) => [index("evidence_task_idx").on(table.taskId)],
);

/** What waits for the owner. An answer is for one exact commit and no other. */
export const approval = pgTable("approval", {
  id: serial("id").primaryKey(),
  taskId: integer("task_id").notNull().references(() => task.id),
  commit: text("commit").notNull(),
  question: text("question").notNull(),
  /** Why it needs care, such as "Changes sign-in code". */
  reasons: jsonb("reasons").$type<string[]>().notNull(),
  status: text("status").$type<"pending" | "approved" | "rejected" | "outdated">().notNull().default("pending"),
  createdAt: at("created_at").notNull().defaultNow(),
  decidedAt: at("decided_at"),
});

/** One approved change on its way to the live site. The runner does this itself, with no agent. */
export const release = pgTable("release", {
  id: serial("id").primaryKey(),
  taskId: integer("task_id").notNull().references(() => task.id),
  /** The approved commit. Nothing else is ever sent. */
  commit: text("commit").notNull(),
  step: text("step").$type<ReleaseStep>().notNull().default("queued"),
  /** What is happening now, in one plain sentence. */
  note: text("note").notNull().default(""),
  pullRequest: integer("pull_request"),
  mergeCommit: text("merge_commit"),
  createdAt: at("created_at").notNull().defaultNow(),
  /** When this step began, so a step that takes too long is noticed. */
  stepAt: at("step_at").notNull().defaultNow(),
  endedAt: at("ended_at"),
});

/** What the Librarian keeps for later work: lessons, and what the owner decided. */
export const memory = pgTable("memory", {
  id: serial("id").primaryKey(),
  /** The department it helps. null is for everyone. */
  departmentId: text("department_id").references(() => department.id),
  text: text("text").notNull(),
  /** The work it was learned from. */
  taskId: integer("task_id").references(() => task.id),
  /** False once a better or newer one replaced it. Nothing is deleted. */
  kept: boolean("kept").notNull().default(true),
  at: at("at").notNull().defaultNow(),
});

/** What the owner asked for. Only the dashboard adds rows; the runner only marks them handled. */
export const command = pgTable("command", {
  id: serial("id").primaryKey(),
  kind: text("kind").$type<CommandKind>().notNull(),
  /** For dismissing something that needs the owner. */
  taskId: integer("task_id"),
  /** For an answer to an approval: which one, and the commit the owner was looking at. */
  approvalId: integer("approval_id"),
  commit: text("commit"),
  reason: text("reason"),
  at: at("at").notNull().defaultNow(),
  handledAt: at("handled_at"),
});

/** One row: the runner as it last described itself. */
export const runner = pgTable("runner", {
  id: integer("id").primaryKey().default(1),
  status: text("status").$type<RunnerStatus>().notNull(),
  reason: text("reason").notNull().default(""),
  /** True when the owner paused it. A pause for the budget ends by itself when the day or month does. */
  pausedByOwner: boolean("paused_by_owner").notNull().default(false),
  heartbeatAt: at("heartbeat_at").notNull().defaultNow(),
  dailyLimitUsd: doublePrecision("daily_limit_usd").notNull(),
  monthlyLimitUsd: doublePrecision("monthly_limit_usd").notNull(),
  /** Where the owner's day starts and ends. */
  timeZone: text("time_zone").notNull().default("UTC"),
  /** What one agent may spend in a day. */
  agentLimitUsd: doublePrecision("agent_limit_usd"),
  taskLimitUsd: doublePrecision("task_limit_usd"),
  /** True when the runner can put an approved change live. Without a GitHub token it can't. */
  canRelease: boolean("can_release").notNull().default(false),
});

/** How long the dashboard kept a live stream open, so it can't use up the host's free allowance. */
export const streamUse = pgTable("stream_use", {
  month: text("month").primaryKey(),
  seconds: integer("seconds").notNull().default(0),
});
