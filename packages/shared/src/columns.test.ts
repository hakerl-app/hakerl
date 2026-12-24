import { describe, expect, it } from "vitest";

import { columnLoad, updateColumnRequestSchema } from "./columns.js";
import { projectTemplateContentSchema } from "./templates.js";

// The limit of open cards of a column (C13, plan step 4).

describe("the load of a column (C13)", () => {
  const tasks = [
    { columnId: "a", done: false },
    { columnId: "a", done: false },
    { columnId: "a", done: true },
    { columnId: "b", done: false },
  ];

  it("counts the open cards of the column against its limit", () => {
    expect(columnLoad({ id: "a", limit: 3 }, tasks)).toEqual({
      open: 2,
      done: 1,
      limit: 3,
      state: "under",
    });
    expect(columnLoad({ id: "a", limit: 2 }, tasks).state).toBe("reached");
    expect(columnLoad({ id: "a", limit: 1 }, tasks).state).toBe("over");
  });

  it("has no state without a limit", () => {
    expect(columnLoad({ id: "b" }, tasks)).toEqual({ open: 1, done: 0, limit: null, state: null });
    expect(columnLoad({ id: "b", limit: null }, tasks).state).toBeNull();
  });

  it("takes limits of 1 to 99 or none", () => {
    expect(updateColumnRequestSchema.safeParse({ limit: 1 }).success).toBe(true);
    expect(updateColumnRequestSchema.safeParse({ limit: 99 }).success).toBe(true);
    expect(updateColumnRequestSchema.safeParse({ limit: null }).success).toBe(true);
    for (const limit of [0, 100, 2.5, "3"]) {
      expect(updateColumnRequestSchema.safeParse({ limit }).success, String(limit)).toBe(false);
    }
  });
});

describe("a limit in a project template (C13)", () => {
  const content = (kind: "PROJECT" | "LIST", columns: object[]) => ({
    kind,
    columns,
    customerId: null,
    tasks: [],
    dependencies: [],
  });

  it("is allowed on a column of a board for open cards, and may be missing", () => {
    expect(
      projectTemplateContentSchema.safeParse(
        content("PROJECT", [
          { name: "Offen", done: false, limit: 5 },
          { name: "Erledigt", done: true },
        ]),
      ).success,
    ).toBe(true);
  });

  it("is refused on the done column and in a list", () => {
    expect(
      projectTemplateContentSchema.safeParse(
        content("PROJECT", [
          { name: "Offen", done: false },
          { name: "Erledigt", done: true, limit: 2 },
        ]),
      ).success,
    ).toBe(false);
    expect(
      projectTemplateContentSchema.safeParse(
        content("LIST", [{ name: "Aufgaben", done: false, limit: 2 }]),
      ).success,
    ).toBe(false);
  });
});
