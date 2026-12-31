/** The task each agent is given. Short on purpose: what it needs and nothing it can look up. */
import type { Problem, Task } from "../db/store";

/** Parts of the app a search looks at in turn, so it doesn't keep checking the same one. */
export const AREAS = [
  "Quick add: dates, times and repeats typed in words",
  "Today: what counts as today, overdue tasks, reaching zero",
  "Editing a task: title, notes, steps, date, undo",
  "Repeating tasks and what happens when one is done",
  "Lists: making, renaming, ordering and deleting them",
  "Search, and opening a task from the results",
  "Focus mode",
  "Board and Upcoming: moving tasks between days",
  "Done: finding and restoring finished tasks",
  "Backup: exporting and importing tasks",
  "The keyboard: shortcuts, focus and Escape",
  "The phone layout: menus, sheets and long text",
  "Two tabs open at the same time, without an account",
];

const steps = (problem: Problem) =>
  [
    `Problem: ${problem.title}`,
    `Where: ${problem.place}`,
    `Steps:\n${problem.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`,
    `Expected: ${problem.expected}`,
    `What happens: ${problem.actual}`,
  ].join("\n");

const criteria = (task: Task) => `Criteria:\n${((task.brief.criteria as string[] | undefined) ?? []).map((c) => `- ${c}`).join("\n")}`;

export const prompts = {
  hunt: (area: string, known: string[]) =>
    `Find a problem in this part of the app: ${area}.\n\nAlready reported, so not these:\n${known.map((k) => `- ${k}`).join("\n") || "- nothing yet"}`,
  triage: (problem: Problem, tried: string[]) =>
    `A problem was reported.\n\n${steps(problem)}\nSeverity given: ${problem.severity}\n\nAlso tried, and fine:\n${tried.map((t) => `- ${t}`).join("\n")}`,
  build: (task: Task, problem: Problem) =>
    `Task: ${task.title}\n\n${steps(problem)}\n\n${criteria(task)}${task.feedback ? `\n\nThis is attempt ${task.attempt}. The last one was sent back:\n${task.feedback}` : ""}`,
  review: (build: Task, problem: Problem, diff: string) =>
    `Review this change.\n\nTask: ${build.title}\n\n${steps(problem)}\n\n${criteria(build)}\n\nThe change:\n\`\`\`diff\n${diff.length > 60_000 ? `${diff.slice(0, 60_000)}\n(cut: read the files for the rest)` : diff}\n\`\`\``,
  prove: (build: Task, problem: Problem) =>
    `Check a fix. This folder has the fixed version, already built.\n\nTask: ${build.title}\n\nThese steps used to fail:\n${steps(problem)}\n\n${criteria(build)}`,
};
