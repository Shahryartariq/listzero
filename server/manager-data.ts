/** What the dashboard reads from Mission Control's own database, and the one thing it writes: commands. */
import { and, desc, eq, gte, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { periodStarts } from "../agency/config/time";
import * as t from "../agency/db/schema";
import type { EventLine, Snapshot, TaskDetail, TaskLine } from "../src/manager/types";

export type ManagerDb = PgDatabase<PgQueryResultHKT, Record<string, never>>;

const FINISHED = ["done", "failed"] as const;
/** Every command an agent runs is kept, but the first page shows what happened, not each step. */
const STEP = "action";

const eventLine = (e: typeof t.event.$inferSelect): EventLine => ({
  id: e.id,
  at: e.at.toISOString(),
  kind: e.kind,
  text: e.text,
  detail: e.detail,
  taskId: e.taskId,
  problemId: e.problemId,
  from: e.fromDepartment,
  to: e.toDepartment,
});

async function taskLines(db: ManagerDb, tasks: (typeof t.task.$inferSelect)[]): Promise<TaskLine[]> {
  if (!tasks.length) return [];
  const [agents, approvals] = await Promise.all([
    db.select({ id: t.agent.id, name: t.agent.name }).from(t.agent),
    db.select().from(t.approval).where(and(eq(t.approval.status, "pending"), inArray(t.approval.taskId, tasks.map((x) => x.id)))),
  ]);
  return tasks.map((x) => {
    const asked = approvals.find((a) => a.taskId === x.id);
    return {
      id: x.id,
      kind: x.kind,
      title: x.title,
      state: x.state,
      note: x.note,
      agent: agents.find((a) => a.id === x.agentId)?.name ?? x.agentId,
      departmentId: x.departmentId,
      problemId: x.problemId,
      attempt: x.attempt,
      updatedAt: x.updatedAt.toISOString(),
      approval: asked ? { id: asked.id, commit: asked.commit, question: asked.question, reasons: asked.reasons } : null,
    };
  });
}

export async function snapshot(db: ManagerDb): Promise<Snapshot> {
  const now = new Date();
  const [runner] = await db.select().from(t.runner);
  const { day, month } = periodStarts(now, runner?.timeZone ?? "UTC");
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const [departments, agents, open, finished, events, pending, [money], problemsOpen, fixedThisWeek] = await Promise.all([
    db.select().from(t.department).orderBy(t.department.position),
    db.select().from(t.agent).orderBy(t.agent.id),
    db.select().from(t.task).where(notInArray(t.task.state, [...FINISHED])).orderBy(desc(t.task.updatedAt)).limit(100),
    db.select().from(t.task).where(inArray(t.task.state, [...FINISHED])).orderBy(desc(t.task.updatedAt)).limit(8),
    db.select().from(t.event).where(ne(t.event.kind, STEP)).orderBy(desc(t.event.id)).limit(20),
    db.select({ kind: t.command.kind }).from(t.command).where(isNull(t.command.handledAt)),
    db
      .select({
        month: sql<number>`coalesce(sum(${t.run.costUsd}), 0)::float8`,
        today: sql<number>`coalesce(sum(${t.run.costUsd}) filter (where ${t.run.startedAt} >= ${day.toISOString()}), 0)::float8`,
        tokens: sql<number>`coalesce(sum(${t.run.inputTokens} + ${t.run.cacheReadTokens} + ${t.run.cacheWriteTokens} + ${t.run.outputTokens}) filter (where ${t.run.startedAt} >= ${day.toISOString()}), 0)::float8`,
      })
      .from(t.run)
      .where(gte(t.run.startedAt, month)),
    db.$count(t.problem, or(eq(t.problem.status, "open"), eq(t.problem.status, "fixing"))),
    db.$count(t.task, and(eq(t.task.kind, "build"), eq(t.task.state, "done"), gte(t.task.updatedAt, week))),
  ]);
  const card = ({ name, role, model, skills }: (typeof agents)[number]) => ({ name, role, model, skills });
  return {
    now: now.toISOString(),
    runner: runner ? { status: runner.status, reason: runner.reason, heartbeatAt: runner.heartbeatAt.toISOString(), pausedByOwner: runner.pausedByOwner } : null,
    pending: pending.map((c) => c.kind),
    money: runner ? { today: money!.today, month: money!.month, dailyLimit: runner.dailyLimitUsd, monthlyLimit: runner.monthlyLimitUsd, timeZone: runner.timeZone } : null,
    counts: { problemsOpen, fixedThisWeek, tokensToday: money!.tokens },
    departments: departments.map((d) => ({ id: d.id, name: d.name, purpose: d.purpose, agents: agents.filter((a) => a.departmentId === d.id).map(card) })),
    guild: agents.filter((a) => a.departmentId === null).map(card),
    tasks: await taskLines(db, [...open, ...finished]),
    events: events.map(eventLine),
  };
}

/** One short text that changes whenever the page would. Cheap enough to ask for every two seconds. */
export async function pulse(db: ManagerDb): Promise<string> {
  const [row] = await db
    .select({
      event: sql<number>`(select coalesce(max(${t.event.id}), 0) from ${t.event})`,
      task: sql<string>`(select max(${t.task.updatedAt})::text from ${t.task})`,
      beat: sql<number>`(select floor(extract(epoch from max(${t.runner.heartbeatAt})) / 10) from ${t.runner})`,
      command: sql<string>`(select count(${t.command.handledAt}) || '/' || count(*) from ${t.command})`,
    })
    .from(sql`(select 1) as one`);
  return JSON.stringify(row);
}

export async function eventsBefore(db: ManagerDb, before: number | null, steps: boolean): Promise<EventLine[]> {
  const rows = await db
    .select()
    .from(t.event)
    .where(and(before === null ? undefined : lt(t.event.id, before), steps ? undefined : ne(t.event.kind, STEP)))
    .orderBy(desc(t.event.id))
    .limit(60);
  return rows.map(eventLine);
}

export async function taskDetail(db: ManagerDb, id: number): Promise<TaskDetail | null> {
  const [task] = await db.select().from(t.task).where(eq(t.task.id, id));
  if (!task) return null;
  const family = [id, ...(await db.select({ id: t.task.id }).from(t.task).where(eq(t.task.parentId, id))).map((x) => x.id)];
  const [[line], [problem], evidence, runs, events] = await Promise.all([
    taskLines(db, [task]),
    task.problemId ? db.select().from(t.problem).where(eq(t.problem.id, task.problemId)) : Promise.resolve([]),
    db
      .select({ id: t.evidence.id, kind: t.evidence.kind, title: t.evidence.title, passed: t.evidence.passed, at: t.evidence.at, picture: sql<boolean>`${t.evidence.image} is not null` })
      .from(t.evidence)
      .where(eq(t.evidence.taskId, id))
      .orderBy(desc(t.evidence.id))
      .limit(60),
    db.select({ run: t.run, name: t.agent.name }).from(t.run).innerJoin(t.agent, eq(t.agent.id, t.run.agentId)).where(inArray(t.run.taskId, family)).orderBy(t.run.startedAt),
    db.select().from(t.event).where(inArray(t.event.taskId, family)).orderBy(desc(t.event.id)).limit(200),
  ]);
  return {
    task: { ...line!, criteria: (task.brief.criteria as string[] | undefined) ?? [], branch: task.branch, commit: task.commit, feedback: task.feedback },
    problem: problem ? { id: problem.id, title: problem.title, severity: problem.severity, steps: problem.steps, expected: problem.expected, actual: problem.actual, place: problem.place, status: problem.status } : null,
    evidence: evidence.map((e) => ({ ...e, at: e.at.toISOString() })),
    runs: runs.map(({ run, name }) => ({
      agent: name,
      model: run.model,
      skills: run.skills,
      startedAt: run.startedAt.toISOString(),
      endedAt: run.endedAt?.toISOString() ?? null,
      result: run.result,
      costUsd: run.costUsd,
      tokens: run.inputTokens + run.cacheReadTokens + run.cacheWriteTokens + run.outputTokens,
    })),
    events: events.map(eventLine),
  };
}

export async function evidence(db: ManagerDb, id: number) {
  return (await db.select({ body: t.evidence.body, image: t.evidence.image, mime: t.evidence.mime }).from(t.evidence).where(eq(t.evidence.id, id)))[0];
}

const KINDS: t.CommandKind[] = ["pause", "resume", "stop", "approve", "reject", "dismiss"];
const whole = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null);

/** Saves what the owner asked for. The runner decides whether it still makes sense. */
export async function addCommand(db: ManagerDb, body: Record<string, unknown>): Promise<"saved" | "bad" | "too many"> {
  const kind = KINDS.find((k) => k === body.kind);
  if (!kind) return "bad";
  const answers = kind === "approve" || kind === "reject";
  const approvalId = whole(body.approvalId);
  const commit = typeof body.commit === "string" && /^[0-9a-f]{7,64}$/.test(body.commit) ? body.commit : null;
  const taskId = whole(body.taskId);
  if ((answers && (!approvalId || !commit)) || (kind === "dismiss" && !taskId)) return "bad";
  if ((await db.$count(t.command, isNull(t.command.handledAt))) >= 20) return "too many";
  const reason = kind === "reject" && typeof body.reason === "string" ? body.reason.trim().slice(0, 500) || null : null;
  // Written out, because Drizzle names every column and this database user may only fill these five.
  await db.execute(sql`insert into ${t.command} (kind, task_id, approval_id, "commit", reason)
    values (${kind}, ${kind === "dismiss" ? taskId : null}, ${answers ? approvalId : null}, ${answers ? commit : null}, ${reason})`);
  return "saved";
}

/** Seconds of live updates used this month. */
export async function streamSeconds(db: ManagerDb, month: string): Promise<number> {
  return (await db.select().from(t.streamUse).where(eq(t.streamUse.month, month)))[0]?.seconds ?? 0;
}
export async function addStreamSeconds(db: ManagerDb, month: string, seconds: number) {
  await db
    .insert(t.streamUse)
    .values({ month, seconds })
    .onConflictDoUpdate({ target: t.streamUse.month, set: { seconds: sql`${t.streamUse.seconds} + ${seconds}` } });
}
