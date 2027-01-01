/** The shape of what each kind of work must hand in. Anything else is refused and counts as a failed attempt. */
import { z } from "zod";
import { DEPARTMENTS, type DepartmentId } from "../config/departments";
import type { TaskKind } from "../db/schema";

const line = z.string().trim().min(1).max(300);
const text = z.string().trim().max(3_000);
const severity = z.enum(["low", "medium", "high"]);

const problem = z.object({
  title: line,
  severity,
  place: line.describe("The screen or part of the app"),
  steps: z.array(line).min(1).max(10),
  expected: line,
  actual: line,
  secret: z.boolean().describe("True if someone could use it to reach what they shouldn't"),
});

export const ANSWERS = {
  hunt: z.object({
    problem: problem.nullable().describe("null if nothing is wrong"),
    tried: z.array(line).max(12).describe("What you tried, one short sentence each"),
  }),
  watch: z.object({
    problem: problem.nullable().describe("null if the app's code is not the cause"),
    why: line.describe("One plain sentence for the owner"),
  }),
  define: z.object({
    fix: z.boolean(),
    why: line.describe("One plain sentence for the owner"),
    title: line.describe("What will be true afterwards"),
    criteria: z.array(line).max(6),
    severity,
    userFacing: z.boolean(),
    secret: z.boolean(),
    look: z.boolean().describe("True if a screen gets something new or looks different, so Design should see it first"),
    tricky: z.boolean().describe("True if the right way to fix it isn't clear, so Plan should choose one first"),
  }),
  design: z.object({
    notes: z.array(line).min(1).max(8).describe("What to build on the screen, one short point each"),
    criteria: z.array(line).max(3).describe("Checks to add to the task"),
  }),
  plan: z.object({
    approach: text.min(1).describe("The way to fix it, in a few short sentences"),
    files: z.array(line).min(1).max(8).describe("Files to change"),
    tests: z.array(line).min(1).max(5).describe("What the new tests should show"),
    careful: z.array(line).max(5).describe("What could break, and must keep working"),
  }),
  build: z.object({
    summary: line.describe("What you changed and why, in one or two plain sentences for the owner"),
    testFiles: z.array(line).max(5).describe("The unit test files that show the problem"),
  }),
  review: z.object({
    approved: z.boolean(),
    summary: line,
    findings: z.array(z.object({ file: line, line: z.number().int().nullable(), text })).max(10),
  }),
  prove: z.object({
    proven: z.boolean(),
    summary: line,
    checks: z.array(z.object({ what: line, passed: z.boolean() })).min(1).max(12),
  }),
  ship: z.object({
    title: line.describe("The pull request's title: one plain sentence that says what changed"),
    changes: line.describe("What a person using the app will notice, in one or two sentences"),
    risk: line.describe("What could go wrong after it is live, honestly"),
    undo: line.describe("How to take it back if it does"),
  }),
  rescue: z.object({
    again: z.boolean().describe("True if another try can work with your advice"),
    advice: text.describe("What to do differently, for whoever tries again"),
    why: line.describe("Why it got stuck, in one plain sentence for the owner"),
  }),
  learn: z.object({
    lessons: z
      .array(z.object({ text: line, department: z.enum(DEPARTMENTS.map((d) => d.id) as [DepartmentId, ...DepartmentId[]]).nullable().describe("null if it helps everyone") }))
      .max(2),
    drop: z.array(z.number().int()).max(3).describe("Numbers of old lessons that are wrong, or said better now"),
  }),
} satisfies Record<TaskKind, z.ZodType>;

export type Kind = keyof typeof ANSWERS;
export type Answer<K extends Kind> = z.infer<(typeof ANSWERS)[K]>;
