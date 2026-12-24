import { describe, expect, it } from "vitest";

import { QUADRANTS, quadrantChange, quadrantOf } from "./matrix.js";
import { TASK_PRIORITIES } from "./tasks.js";

// The fields of the Eisenhower matrix (B10): important is the star, urgent is "Hoch".

describe("the field of a task (B10)", () => {
  it("is decided by star and priority „Hoch“ alone", () => {
    for (const starred of [true, false]) {
      for (const priority of TASK_PRIORITIES) {
        const expected =
          priority === "HIGH" ? (starred ? "now" : "delegate") : starred ? "plan" : "later";
        expect(quadrantOf({ starred, priority }), `${String(starred)} ${priority}`).toBe(expected);
      }
    }
  });
});

describe("moving a task into a field (B10)", () => {
  it("lands every task in the field, and changes only what differs", () => {
    for (const starred of [true, false]) {
      for (const priority of TASK_PRIORITIES) {
        for (const quadrant of QUADRANTS) {
          const task = { starred, priority };
          const change = quadrantChange(task, quadrant);
          const after = { ...task, ...change };
          const label = `${String(starred)} ${priority} → ${quadrant}`;
          expect(quadrantOf(after), label).toBe(quadrant);
          if (change.starred !== undefined) expect(change.starred, label).not.toBe(starred);
          if (change.priority !== undefined) expect(change.priority, label).not.toBe(priority);
        }
      }
    }
  });

  it("makes „Hoch“ into „Mittel“ for „Planen“ and „Später“, and keeps every other priority", () => {
    expect(quadrantChange({ starred: true, priority: "HIGH" }, "plan")).toEqual({
      priority: "MEDIUM",
    });
    expect(quadrantChange({ starred: true, priority: "HIGH" }, "later")).toEqual({
      starred: false,
      priority: "MEDIUM",
    });
    expect(quadrantChange({ starred: false, priority: "LOW" }, "plan")).toEqual({ starred: true });
    expect(quadrantChange({ starred: true, priority: "NONE" }, "later")).toEqual({
      starred: false,
    });
    expect(quadrantChange({ starred: false, priority: "NONE" }, "now")).toEqual({
      starred: true,
      priority: "HIGH",
    });
    expect(quadrantChange({ starred: true, priority: "MEDIUM" }, "delegate")).toEqual({
      starred: false,
      priority: "HIGH",
    });
    expect(quadrantChange({ starred: true, priority: "HIGH" }, "now")).toEqual({});
  });
});
