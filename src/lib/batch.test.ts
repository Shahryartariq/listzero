import { describe, expect, it } from "vitest";
import { upTo } from "./batch";

describe("upTo", () => {
  it("stops at the count or the size, whichever comes first", () => {
    const items = ["a".repeat(10), "b".repeat(10), "c".repeat(10)];
    expect(upTo(items, 2, 1000)).toHaveLength(2);
    expect(upTo(items, 10, 25)).toHaveLength(2); // 12 + 12 fits, a third would not
    expect(upTo([], 10, 25)).toEqual([]);
  });

  it("always takes one, so a single large item still goes", () => {
    expect(upTo(["x".repeat(100)], 10, 5)).toHaveLength(1);
  });
});
