import { describe, expect, it } from "vitest";
import { placeOf } from "./place";

describe("placeOf", () => {
  const today = "2026-12-03";
  it("sends a task due today or earlier to Today", () => {
    expect(placeOf({ due: today, listId: "work" }, today)).toBe("/today");
    expect(placeOf({ due: "2026-12-01", listId: null }, today)).toBe("/today");
  });
  it("sends a task due later to Upcoming", () => {
    expect(placeOf({ due: "2026-12-04", listId: "work" }, today)).toBe("/upcoming");
  });
  it("sends a task without a day to its list, or the Inbox", () => {
    expect(placeOf({ due: null, listId: "work" }, today)).toBe("/list/work");
    expect(placeOf({ due: null, listId: null }, today)).toBe("/inbox");
  });
});
