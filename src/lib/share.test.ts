import { describe, expect, it } from "vitest";
import { fromShare } from "./share";

describe("fromShare", () => {
  it("uses a page's title as the name and keeps its link in the notes", () => {
    expect(fromShare("How to water ferns", null, "https://example.com/ferns")).toEqual({
      title: "How to water ferns",
      notes: "https://example.com/ferns",
    });
  });
  it("finds a link inside the text, as some apps send it", () => {
    expect(fromShare("Ferns", "Worth reading https://example.com/ferns", null)).toEqual({
      title: "Ferns",
      notes: "Worth reading\nhttps://example.com/ferns",
    });
  });
  it("names the task after the first line of plain text", () => {
    expect(fromShare(null, "Buy stamps\nThe small ones", null)).toEqual({
      title: "Buy stamps",
      notes: "The small ones",
    });
  });
  it("uses a lone link as the name", () => {
    expect(fromShare(null, "https://example.com/a", null)).toEqual({ title: "https://example.com/a", notes: "" });
  });
  it("shortens a very long first line and keeps all of it in the notes", () => {
    const long = "word ".repeat(60).trim();
    const shared = fromShare(null, long, null);
    expect(shared?.title.length).toBeLessThanOrEqual(101);
    expect(shared?.title.endsWith("…")).toBe(true);
    expect(shared?.notes).toBe(long);
  });
  it("returns nothing when nothing was shared", () => {
    expect(fromShare(null, "  ", null)).toBeNull();
  });
});
