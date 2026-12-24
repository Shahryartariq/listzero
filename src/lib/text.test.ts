import { describe, expect, it } from "vitest";
import { readTask } from "./backup";
import { reducer } from "./store";
import { clip } from "./text";
import { emptyData } from "./types";

describe("clip", () => {
  it("never leaves half an emoji at the limit", () => {
    expect(clip("ab😀", 3)).toBe("ab");
    expect(clip("ab😀", 4)).toBe("ab😀");
  });

  it("takes out lone halves and null characters, and leaves everything else", () => {
    expect(clip("a\ud83db\ude00c\0d", 100)).toBe("abcd");
    expect(clip("سلام 👩‍👩‍👧 é\n✓", 100)).toBe("سلام 👩‍👩‍👧 é\n✓");
  });
});

describe("a task's text", () => {
  it("is clean when read, and a title with nothing else in it is no task", () => {
    expect(readTask({ id: "a", title: "x".repeat(299) + "😀", notes: "\0n", steps: [{ id: "s", title: "\ud83dstep" }] }, null)).toMatchObject({
      title: "x".repeat(299),
      notes: "n",
      steps: [{ title: "step" }],
    });
    expect(readTask({ id: "a", title: "\0" }, null)).toBeNull();
  });

  it("is clean as it is typed or pasted", () => {
    const task = readTask({ id: "a", title: "Task" }, null)!;
    const next = reducer({ ...emptyData(), tasks: [task] }, { type: "updateTask", id: "a", patch: { title: "T\0", notes: "n\ud83d", steps: [{ id: "s", title: "s\0", done: false }] } });
    expect(next.tasks[0]).toMatchObject({ title: "T", notes: "n", steps: [{ title: "s" }] });
  });
});
