/** The task each agent is given. Short on purpose: what it needs and nothing it can look up. */
import type { Problem, Task } from "../db/store";
import type { Answer } from "./answers";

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

const points = (title: string, lines: string[] | undefined) => (lines?.length ? `\n\n${title}:\n${lines.map((l) => `- ${l}`).join("\n")}` : "");
const criteria = (task: Task) => points("Criteria", task.brief.criteria as string[] | undefined);
const change = (diff: string, most = 60_000) => `\n\nThe change:\n\`\`\`diff\n${diff.length > most ? `${diff.slice(0, most)}\n(cut)` : diff}\n\`\`\``;
const learned = (lessons: string[]) => points("Learned from earlier work", lessons);
/** What Design and Plan decided, for whoever comes after them. */
const decided = ({ brief }: Task) => {
  const plan = brief.plan as Answer<"plan"> | undefined;
  return (
    points("From the Head of Design", brief.design as string[] | undefined) +
    (plan ? `\n\nFrom the Chief Architect:\n${plan.approach}${points("Files", plan.files)}${points("Tests should show", plan.tests)}${points("Careful with", plan.careful)}` : "")
  );
};

export const prompts = {
  hunt: (area: string, known: string[], lessons: string[]) =>
    `Find a problem in this part of the app: ${area}.${points("Already reported, so not these", known.length ? known : ["nothing yet"])}${learned(lessons)}`,
  watch: (facts: string) => `Checks that run on GitHub after every merge failed on the main branch.\n\n${facts}`,
  define: (problem: Problem, tried: string[], lessons: string[]) =>
    `A problem was reported.\n\n${steps(problem)}\nSeverity given: ${problem.severity}${points("Also tried, and fine", tried)}${learned(lessons)}`,
  design: (task: Task, problem: Problem, lessons: string[]) => `Say how this should look and read on the screen.\n\nTask: ${task.brief.title}\n\n${steps(problem)}${criteria(task)}${learned(lessons)}`,
  plan: (task: Task, problem: Problem, lessons: string[]) => `Choose how to fix this.\n\nTask: ${task.brief.title}\n\n${steps(problem)}${criteria(task)}${decided(task)}${learned(lessons)}`,
  build: (task: Task, problem: Problem, lessons: string[]) =>
    `Task: ${task.title}\n\n${steps(problem)}${criteria(task)}${decided(task)}${learned(lessons)}${task.feedback ? `\n\nThis was tried before. It was sent back:\n${task.feedback}` : ""}`,
  review: (build: Task, problem: Problem, diff: string) => `Review this change.\n\nTask: ${build.title}\n\n${steps(problem)}${criteria(build)}${change(diff)}`,
  prove: (build: Task, problem: Problem, lessons: string[]) =>
    `Check a fix. This folder has the fixed version, already built.\n\nTask: ${build.title}\n\nThese steps used to fail:\n${steps(problem)}${criteria(build)}${learned(lessons)}`,
  ship: (build: Task, problem: Problem, diff: string) =>
    `Write the release note for this change. It is reviewed and tested.\n\nTask: ${build.title}\nWhat the Builder says: ${build.brief.summary}\n\n${steps(problem)}${points("Needs a closer look", build.brief.reasons as string[] | undefined)}${change(diff, 20_000)}`,
  rescue: (stuck: Task, problem: Problem, diff: string) =>
    `This is stuck after ${stuck.attempt} tries. Find out why, and say what to do.\n\nTask: ${stuck.title}\n\n${steps(problem)}${criteria(stuck)}${decided(stuck)}\n\nWhy the last try came back:\n${stuck.feedback ?? "It didn't finish."}${diff ? change(diff, 30_000) : ""}`,
  learn: (problem: Problem, story: string[], lessons: { id: number; text: string }[]) =>
    `This work is over. What should the next agent know?\n\nProblem: ${problem.title}${points("What happened", story)}${points("Lessons so far", lessons.map((l) => `${l.id}: ${l.text}`))}`,
};
