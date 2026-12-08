import { describe, expect, it } from "vitest";
import { dueReminders, reminderAt, reminderTag, reminderText } from "./reminders";
import type { Task } from "./types";

const task = (extra: Partial<Task>): Task => ({
  id: "t1",
  title: "Call the dentist",
  notes: "",
  listId: null,
  due: "2026-12-08",
  time: "17:30",
  priority: 0,
  estimate: null,
  steps: [],
  repeat: null,
  color: null,
  doing: false,
  createdAt: 0,
  completedAt: null,
  ...extra,
});

const at = (h: number, m: number) => new Date(2026, 11, 8, h, m).getTime();

describe("reminders", () => {
  it("go off at the task's day and time, less the minutes before", () => {
    expect(reminderAt(task({}), 0)).toBe(at(17, 30));
    expect(reminderAt(task({}), 15)).toBe(at(17, 15));
    expect(reminderAt(task({ time: null }), 0)).toBeNull();
    expect(reminderAt(task({ due: null }), 0)).toBeNull();
  });

  it("are due from their time until 15 minutes later, once, for open tasks", () => {
    const tasks = [task({}), task({ id: "done", completedAt: 1 }), task({ id: "later", time: "18:00" })];
    expect(dueReminders(tasks, at(17, 29), 0, new Set())).toEqual([]);
    expect(dueReminders(tasks, at(17, 30), 0, new Set()).map((t) => t.id)).toEqual(["t1"]);
    expect(dueReminders(tasks, at(17, 44), 0, new Set()).map((t) => t.id)).toEqual(["t1"]);
    expect(dueReminders(tasks, at(17, 46), 0, new Set())).toEqual([]);
    expect(dueReminders(tasks, at(17, 31), 0, new Set([reminderTag(task({}))]))).toEqual([]);
    // Moving the task to a new time is a new reminder.
    expect(reminderTag(task({ time: "18:00" }))).not.toBe(reminderTag(task({})));
  });

  it("say when", () => {
    expect(reminderText("17:30", 0)).toBe("At 5:30 pm");
    expect(reminderText("17:30", 15)).toBe("In 15 minutes, at 5:30 pm");
    expect(reminderText("09:00", 60)).toBe("In 1 hour, at 9 am");
  });
});
