/** What the dashboard reads from Mission Control's own database, and the one thing it writes: commands. */
import { and, desc, eq, gte, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { periodStarts } from "../agency/config/time";
import * as t from "../agency/db/schema";
import type { EventLine, Money, ProblemLine, ProofLine, Snapshot, TaskDetail, TaskLine } from "../src/manager/types";

export type ManagerDb = PgDatabase<PgQueryResultHKT, Record<string, never>>;

const FINISHED = ["done", "failed", "skipped"] as const;
/** Work whose cost counts for a fix. Looking for problems is its own expense. */
const SEARCHES: t.TaskKind[] = ["hunt", "watch"];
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
  const [departments, agents, open, finished, events, pending, [money], problemsOpen, fixedThisWeek, lessons, [release]] = await Promise.all([
    db.select().from(t.department).orderBy(t.department.position),
    db.select().from(t.agent).orderBy(t.agent.id),
    db.select().from(t.task).where(notInArray(t.task.state, [...FINISHED])).orderBy(desc(t.task.updatedAt)).limit(100),
    db.select().from(t.task).where(inArray(t.task.state, [...FINISHED])).orderBy(desc(t.task.updatedAt)).limit(40),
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
    db.select({ id: t.memory.id, text: t.memory.text, department: t.memory.departmentId }).from(t.memory).where(eq(t.memory.kept, true)).orderBy(desc(t.memory.id)).limit(12),
    db.select().from(t.release).where(isNull(t.release.endedAt)).orderBy(t.release.id).limit(1),
  ]);
  const card = ({ name, role, model, skills }: (typeof agents)[number]) => ({ name, role, model, skills });
  return {
    now: now.toISOString(),
    runner: runner ? { status: runner.status, reason: runner.reason, heartbeatAt: runner.heartbeatAt.toISOString(), pausedByOwner: runner.pausedByOwner, canRelease: runner.canRelease } : null,
    pending: pending.map((c) => c.kind),
    money: runner ? { today: money!.today, month: money!.month, dailyLimit: runner.dailyLimitUsd, monthlyLimit: runner.monthlyLimitUsd, timeZone: runner.timeZone } : null,
    counts: { problemsOpen, fixedThisWeek, tokensToday: money!.tokens },
    departments: departments.map((d) => ({ id: d.id, name: d.name, purpose: d.purpose, agents: agents.filter((a) => a.departmentId === d.id).map(card) })),
    lessons,
    release: release ? { taskId: release.taskId, step: release.step, note: release.note, pullRequest: release.pullRequest } : null,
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
  const note = task.brief.release as TaskDetail["release"] | undefined;
  const [onItsWay] = await db.select().from(t.release).where(eq(t.release.taskId, id)).orderBy(desc(t.release.id)).limit(1);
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
    release: note ? { title: note.title, changes: note.changes, risk: note.risk, undo: note.undo } : null,
    pullRequest: onItsWay?.pullRequest ?? null,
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

/** Every problem, newest first, with the work on it. */
export async function problems(db: ManagerDb): Promise<ProblemLine[]> {
  const rows = await db.select().from(t.problem).orderBy(desc(t.problem.id)).limit(200);
  if (!rows.length) return [];
  const work = await db
    .select({ id: t.task.id, kind: t.task.kind, problemId: t.task.problemId, state: t.task.state, note: t.task.note, updatedAt: t.task.updatedAt })
    .from(t.task)
    .where(and(inArray(t.task.problemId, rows.map((r) => r.id)), inArray(t.task.kind, ["define", "design", "plan", "build"]), ne(t.task.state, "skipped")))
    .orderBy(desc(t.task.id));
  return rows.map((p) => {
    const fix = work.find((w) => w.problemId === p.id);
    return { id: p.id, title: p.title, severity: p.severity, place: p.place, status: p.status, secret: p.secret, foundAt: p.createdAt.toISOString(), fix: fix ? { taskId: fix.id, kind: fix.kind, state: fix.state, note: fix.note, updatedAt: fix.updatedAt.toISOString() } : null };
  });
}

const PROOF: Record<string, (typeof t.evidence.$inferSelect)["kind"][]> = { pictures: ["screenshot"], tests: ["test", "check", "review"], changes: ["diff"], live: ["live"] };

/** What agents and the runner proved, newest first, page by page. The text or picture itself is fetched when it is opened. */
export async function proof(db: ManagerDb, before: number | null, kind: string | null): Promise<ProofLine[]> {
  const rows = await db
    .select({ id: t.evidence.id, kind: t.evidence.kind, title: t.evidence.title, passed: t.evidence.passed, at: t.evidence.at, picture: sql<boolean>`${t.evidence.image} is not null`, taskId: t.evidence.taskId, task: t.task.title })
    .from(t.evidence)
    .innerJoin(t.task, eq(t.task.id, t.evidence.taskId))
    .where(and(before === null ? undefined : lt(t.evidence.id, before), kind && PROOF[kind] ? inArray(t.evidence.kind, PROOF[kind]) : undefined))
    .orderBy(desc(t.evidence.id))
    .limit(40);
  return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
}

export async function moneySpent(db: ManagerDb): Promise<Money> {
  const now = new Date();
  const [runner] = await db.select().from(t.runner);
  const timeZone = runner?.timeZone ?? "UTC";
  const { day, month } = periodStarts(now, timeZone);
  const fortnight = new Date(day.getTime() - 13 * 86_400_000);
  const sum = sql<number>`coalesce(sum(${t.run.costUsd}), 0)::float8`;
  const localDay = sql<string>`to_char(${t.run.startedAt} at time zone ${sql.raw(`'${timeZone.replace(/[^\w/+-]/g, "")}'`)}, 'YYYY-MM-DD')`;
  const [days, agents, work] = await Promise.all([
    db.select({ day: localDay, usd: sum }).from(t.run).where(gte(t.run.startedAt, fortnight)).groupBy(localDay).orderBy(localDay),
    db
      .select({ name: t.agent.name, model: t.agent.model, month: sum, today: sql<number>`coalesce(sum(${t.run.costUsd}) filter (where ${t.run.startedAt} >= ${day.toISOString()}), 0)::float8`, runs: sql<number>`count(*)::int` })
      .from(t.run)
      .innerJoin(t.agent, eq(t.agent.id, t.run.agentId))
      .where(gte(t.run.startedAt, month))
      .groupBy(t.agent.name, t.agent.model)
      .orderBy(desc(sum)),
    db
      .select({ problemId: t.problem.id, title: t.problem.title, status: t.problem.status, usd: sum })
      .from(t.run)
      .innerJoin(t.task, eq(t.task.id, t.run.taskId))
      .innerJoin(t.problem, eq(t.problem.id, t.task.problemId))
      .where(notInArray(t.task.kind, SEARCHES))
      .groupBy(t.problem.id)
      .orderBy(desc(t.problem.id))
      .limit(12),
  ]);
  const all = Array.from({ length: 14 }, (_, i) => new Date(fortnight.getTime() + i * 86_400_000 + 43_200_000).toLocaleDateString("en-CA", { timeZone }));
  return {
    days: all.map((d) => ({ day: d, usd: days.find((x) => x.day === d)?.usd ?? 0 })),
    agents,
    work,
    limits: runner ? { daily: runner.dailyLimitUsd, monthly: runner.monthlyLimitUsd, agent: runner.agentLimitUsd, task: runner.taskLimitUsd } : null,
  };
}

const KINDS: t.CommandKind[] = ["pause", "resume", "stop", "approve", "reject", "change", "dismiss"];
const whole = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null);

/** Saves what the owner asked for. The runner decides whether it still makes sense. */
export async function addCommand(db: ManagerDb, body: Record<string, unknown>): Promise<"saved" | "bad" | "too many"> {
  const kind = KINDS.find((k) => k === body.kind);
  if (!kind) return "bad";
  const answers = kind === "approve" || kind === "reject" || kind === "change";
  const approvalId = whole(body.approvalId);
  const commit = typeof body.commit === "string" && /^[0-9a-f]{7,64}$/.test(body.commit) ? body.commit : null;
  const taskId = whole(body.taskId);
  if ((answers && (!approvalId || !commit)) || (kind === "dismiss" && !taskId)) return "bad";
  let reason = (kind === "reject" || kind === "change") && typeof body.reason === "string" ? body.reason.trim().slice(0, 500) || null : null;
  if (kind === "change" && !reason) return "bad";
  if (kind === "approve") {
    // The database, sign-in and the like each need a yes of their own, and what was agreed to is kept with the answer.
    const [asked] = await db.select({ reasons: t.approval.reasons }).from(t.approval).where(eq(t.approval.id, approvalId!));
    if (!asked?.reasons.every((r) => Array.isArray(body.agreed) && body.agreed.includes(r))) return "bad";
    reason = asked.reasons.join(", ") || null;
  }
  if ((await db.$count(t.command, isNull(t.command.handledAt))) >= 20) return "too many";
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
