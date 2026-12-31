/** The shape of what each kind of work must hand in. Anything else is refused and counts as a failed attempt. */
import { z } from "zod";

const line = z.string().trim().min(1).max(300);
const text = z.string().trim().max(3_000);

export const ANSWERS = {
  hunt: z.object({
    problem: z
      .object({
        title: line,
        severity: z.enum(["low", "medium", "high"]),
        place: line.describe("The screen or part of the app"),
        steps: z.array(line).min(1).max(10),
        expected: line,
        actual: line,
        secret: z.boolean().describe("True if someone could use it to reach what they shouldn't"),
      })
      .nullable()
      .describe("null if nothing is wrong"),
    tried: z.array(line).max(12).describe("What you tried, one short sentence each"),
  }),
  triage: z.object({
    fix: z.boolean(),
    why: line.describe("One plain sentence for the owner"),
    title: line,
    criteria: z.array(line).max(6),
    severity: z.enum(["low", "medium", "high"]),
    userFacing: z.boolean(),
    secret: z.boolean(),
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
};

export type Kind = keyof typeof ANSWERS;
export type Answer<K extends Kind> = z.infer<(typeof ANSWERS)[K]>;
