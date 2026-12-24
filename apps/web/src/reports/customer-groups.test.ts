import type { ViewTask } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { groupOf } from "./customer-groups";

const NOW = new Date("2026-12-23T12:00:00.000Z");
const due = (dueDate: string | null, dueAt: string | null = null) =>
  groupOf({ done: false, dueDate, dueAt } as ViewTask, NOW, "Europe/Vienna");

describe("the parts of a customer's page (C17)", () => {
  it("go by the due date, in the reader's time zone", () => {
    expect(due(null)).toBe("none");
    expect(due("2026-12-22")).toBe("overdue");
    expect(due("2026-12-23", "2026-12-23T11:00:00.000Z")).toBe("overdue");
    expect(due("2026-12-23")).toBe("soon");
    expect(due("2027-01-22")).toBe("soon");
    expect(due("2027-01-23")).toBe("later");
  });
});
