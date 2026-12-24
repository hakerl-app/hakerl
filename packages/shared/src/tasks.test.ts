import { describe, expect, it } from "vitest";

import { progressOf, updateTaskRequestSchema } from "./tasks.js";

// The progress of a task in percent (A18, spec 4.11).

describe("the progress that applies (A18)", () => {
  const open = { done: false, progress: null, subtaskCount: 0, subtaskDoneCount: 0 };

  it("is 100 when done, whatever was set or ticked", () => {
    expect(progressOf({ ...open, done: true })).toBe(100);
    expect(progressOf({ ...open, done: true, progress: 30 })).toBe(100);
  });

  it("is the value set by hand, else the share of the checklist, else 0", () => {
    expect(progressOf({ ...open, progress: 40, subtaskCount: 4, subtaskDoneCount: 4 })).toBe(40);
    expect(progressOf({ ...open, subtaskCount: 3, subtaskDoneCount: 1 })).toBe(33);
    expect(progressOf({ ...open, subtaskCount: 3, subtaskDoneCount: 2 })).toBe(67);
    expect(progressOf(open)).toBe(0);
    expect(progressOf({ ...open, progress: 0, subtaskCount: 2, subtaskDoneCount: 2 })).toBe(0);
  });

  it("is set in steps of ten from 0 to 100, or back to the checklist with null", () => {
    for (const progress of [0, 10, 50, 100, null]) {
      expect(updateTaskRequestSchema.safeParse({ progress }).success).toBe(true);
    }
    for (const progress of [5, 15, -10, 110, 33.3, "50"]) {
      expect(updateTaskRequestSchema.safeParse({ progress }).success).toBe(false);
    }
  });
});
