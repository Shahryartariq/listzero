import { describe, expect, it } from "vitest";
import { movedMessage, otherDay, quickDays } from "./when";

const labels = (today: string) => quickDays(today).map((c) => `${c.label} ${c.day}`);

describe("quickDays", () => {
  it("offers Today, Tomorrow, This weekend and Next week midweek", () => {
    // Wednesday 2 December 2026.
    expect(labels("2026-12-02")).toEqual([
      "Today 2026-12-02",
      "Tomorrow 2026-12-03",
      "This weekend 2026-12-05",
      "Next week 2026-12-07",
    ]);
    expect(quickDays("2026-12-02")[2]?.hint).toBe("Sat 5 Dec");
  });
  it("leaves out a choice that falls on the same day as an earlier one", () => {
    // Friday: the weekend starts tomorrow.
    expect(labels("2026-12-04")).toEqual(["Today 2026-12-04", "Tomorrow 2026-12-05", "Next week 2026-12-07"]);
    // Sunday: next week starts tomorrow.
    expect(labels("2026-12-06")).toEqual(["Today 2026-12-06", "Tomorrow 2026-12-07"]);
  });
  it("offers no weekend on a Saturday", () => {
    expect(labels("2026-12-05")).toEqual(["Today 2026-12-05", "Tomorrow 2026-12-06", "Next week 2026-12-07"]);
  });
});

describe("otherDay", () => {
  it("puts the date beside a weekday name", () => {
    // Wednesday 2 December 2026: Monday 7th is a quick choice, Tuesday 8th is not.
    expect(otherDay("2026-12-08", "2026-12-02")).toEqual({ label: "Tuesday", hint: "Tue 8 Dec" });
  });
  it("adds no second date to a label that is already a date", () => {
    expect(otherDay("2026-12-20", "2026-12-02")).toEqual({ label: "Sun 20 Dec" });
    // Across the new year the label carries the year; it still gets no second date.
    expect(otherDay("2027-01-03", "2026-12-14")).toEqual({ label: "3 Jan 2027" });
  });
  it("adds no date to a past day", () => {
    expect(otherDay("2026-12-01", "2026-12-02")).toEqual({ label: "Yesterday" });
  });
});

describe("movedMessage", () => {
  it("names the new day", () => {
    expect(movedMessage("2026-12-03", "2026-12-02")).toBe("Moved to Tomorrow.");
    expect(movedMessage(null, "2026-12-02")).toBe("Day removed.");
  });
});
