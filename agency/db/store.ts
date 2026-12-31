/** Everything the runner reads from and writes to its database. */
import { and, asc, desc, eq, gte, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as t from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, Record<string, never>>;
export type Task = typeof t.task.$inferSelect;
export type Problem = typeof t.problem.$inferSelect;
export type Command = typeof t.command.$inferSelect;
export type Approval = typeof t.approval.$inferSelect;
export type Evidence = Omit<typeof t.evidence.$inferInsert, "id" | "at">;
export type NewEvent = Omit<typeof t.event.$inferInsert, "id" | "at">;

const FINISHED = ["done", "failed"] as const;

/** Takes out anything that looks like a key or a database address before it is kept. */
export const clean = (text: string): string =>
  text
    .replace(/sk-ant-[\w-]+/g, "[key removed]")
    .replace(/\b(gh[pousr]_|github_pat_)\w+/g, "[key removed]")
    .replace(/\bpostgres(ql)?:\/\/[^\s"']+/g, "[database address removed]");

export const shorten = (text: string, most: number): string =>
  text.length <= most ? text : `${text.slice(0, most - 1)}…`;

export function createStore(db: Db, now: () => Date = () => new Date()) {
  const store = {
    db,

    async event(event: NewEvent) {
      await db.insert(t.event).values({
        ...event,
        at: now(),
        text: shorten(clean(event.text), 400),
        detail: event.detail ? shorten(clean(event.detail), 2_000) : null,
      });
    },

    async roster(departments: (typeof t.department.$inferInsert)[], agents: (typeof t.agent.$inferInsert)[]) {
      for (const row of departments)
        await db.insert(t.department).values(row).onConflictDoUpdate({ target: t.department.id, set: row });
      for (const row of agents) await db.insert(t.agent).values(row).onConflictDoUpdate({ target: t.agent.id, set: row });
    },

    // Runner

    async runner() {
      return (await db.select().from(t.runner))[0];
    },
    async setRunner(row: Omit<typeof t.runner.$inferInsert, "id" | "heartbeatAt">) {
      const values = { ...row, heartbeatAt: now() };
      await db.insert(t.runner).values({ id: 1, ...values }).onConflictDoUpdate({ target: t.runner.id, set: values });
    },
    async newCommands(): Promise<Command[]> {
      return db.select().from(t.command).where(isNull(t.command.handledAt)).orderBy(asc(t.command.id));
    },
    async handled(command: Command) {
      await db.update(t.command).set({ handledAt: now() }).where(eq(t.command.id, command.id));
    },

    // Tasks

    async addTask(row: Omit<typeof t.task.$inferInsert, "id" | "createdAt" | "updatedAt">): Promise<Task> {
      const [task] = await db.insert(t.task).values({ ...row, createdAt: now(), updatedAt: now() }).returning();
      return task!;
    },
    async dependsOn(taskId: number, dependsOn: number) {
      await db.insert(t.taskDependency).values({ taskId, dependsOn });
    },
    async task(id: number): Promise<Task> {
      const [task] = await db.select().from(t.task).where(eq(t.task.id, id));
      if (!task) throw new Error(`There is no task ${id}`);
      return task;
    },
    async setTask(id: number, change: Partial<typeof t.task.$inferInsert>) {
      await db.update(t.task).set({ ...change, updatedAt: now() }).where(eq(t.task.id, id));
    },
    async openTasks(): Promise<Task[]> {
      return db.select().from(t.task).where(notInArray(t.task.state, [...FINISHED])).orderBy(asc(t.task.id));
    },
    async children(parentId: number): Promise<Task[]> {
      return db.select().from(t.task).where(eq(t.task.parentId, parentId)).orderBy(asc(t.task.id));
    },
    /** Waiting tasks whose every dependency is done become ready. */
    async releaseWaiting() {
      const waiting = await db.select().from(t.task).where(eq(t.task.state, "waiting"));
      for (const task of waiting) {
        const needs = await db
          .select({ state: t.task.state })
          .from(t.taskDependency)
          .innerJoin(t.task, eq(t.task.id, t.taskDependency.dependsOn))
          .where(eq(t.taskDependency.taskId, task.id));
        if (needs.every((n) => n.state === "done")) await store.setTask(task.id, { state: "ready", note: "Ready to start." });
      }
    },
    async lastHunts(): Promise<Task[]> {
      return db.select().from(t.task).where(eq(t.task.kind, "hunt")).orderBy(desc(t.task.id)).limit(20);
    },
    async huntCount(): Promise<number> {
      return db.$count(t.task, eq(t.task.kind, "hunt"));
    },

    // Problems

    async addProblem(row: Omit<typeof t.problem.$inferInsert, "id" | "createdAt">): Promise<Problem> {
      const [problem] = await db.insert(t.problem).values({ ...row, createdAt: now() }).returning();
      return problem!;
    },
    async problem(id: number): Promise<Problem> {
      const [problem] = await db.select().from(t.problem).where(eq(t.problem.id, id));
      if (!problem) throw new Error(`There is no problem ${id}`);
      return problem;
    },
    async setProblem(id: number, change: Partial<typeof t.problem.$inferInsert>) {
      await db.update(t.problem).set(change).where(eq(t.problem.id, id));
    },
    /** Titles already reported, so a search doesn't report them again. */
    async problemTitles(): Promise<string[]> {
      const rows = await db.select({ title: t.problem.title }).from(t.problem).orderBy(desc(t.problem.id)).limit(60);
      return rows.map((r) => r.title);
    },

    // Runs and money

    async startRun(row: typeof t.run.$inferInsert) {
      await db.insert(t.run).values({ ...row, startedAt: now() });
    },
    async setRun(id: string, change: Partial<typeof t.run.$inferInsert>) {
      await db.update(t.run).set(change).where(eq(t.run.id, id));
    },
    async spent(since: Date): Promise<number> {
      const [row] = await db
        .select({ sum: sql<number>`coalesce(sum(${t.run.costUsd}), 0)::float8` })
        .from(t.run)
        .where(gte(t.run.startedAt, since));
      return row!.sum;
    },
    /** What one piece of work has cost: the task and every review and retest of it. */
    async spentOnTask(id: number): Promise<number> {
      const [row] = await db
        .select({ sum: sql<number>`coalesce(sum(${t.run.costUsd}), 0)::float8` })
        .from(t.run)
        .innerJoin(t.task, eq(t.task.id, t.run.taskId))
        .where(sql`${t.task.id} = ${id} or ${t.task.parentId} = ${id}`);
      return row!.sum;
    },

    // Evidence and approvals

    async addEvidence(row: Evidence) {
      await db.insert(t.evidence).values({ ...row, at: now(), body: row.body == null ? null : shorten(clean(row.body), 200_000) });
    },
    async addApproval(taskId: number, commit: string, question: string, reasons: string[]) {
      await store.outdateApprovals(taskId);
      await db.insert(t.approval).values({ taskId, commit, question, reasons, createdAt: now() });
    },
    /** A new commit cancels an answer that was asked about an older one. */
    async outdateApprovals(taskId: number) {
      await db
        .update(t.approval)
        .set({ status: "outdated", decidedAt: now() })
        .where(and(eq(t.approval.taskId, taskId), eq(t.approval.status, "pending")));
    },
    async approval(id: number): Promise<Approval | undefined> {
      return (await db.select().from(t.approval).where(eq(t.approval.id, id)))[0];
    },
    async decide(id: number, status: "approved" | "rejected") {
      await db.update(t.approval).set({ status, decidedAt: now() }).where(eq(t.approval.id, id));
    },
    async waitingForOwner(): Promise<number> {
      return db.$count(t.task, eq(t.task.state, "needs me"));
    },

    /** After a crash or a restart: nothing is running, so what was running goes back in the queue. */
    async recover(): Promise<number> {
      const cut = await db.select({ id: t.task.id }).from(t.task).where(eq(t.task.state, "working"));
      await db.update(t.run).set({ endedAt: now(), result: "stopped" }).where(isNull(t.run.endedAt));
      if (cut.length)
        await db
          .update(t.task)
          .set({ state: "ready", note: "Interrupted. It starts again soon.", updatedAt: now() })
          .where(inArray(t.task.id, cut.map((c) => c.id)));
      return cut.length;
    },
  };
  return store;
}

export type Store = ReturnType<typeof createStore>;
