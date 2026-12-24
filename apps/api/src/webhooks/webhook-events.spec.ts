import { describe, expect, it } from "vitest";

import type { NewEvent } from "../tasks/history.service.js";
import { webhookEventOf } from "./webhook-events.js";

// Which entries of the history (A12) are events of a webhook (F5): what a receiver needs,
// not every detail (plan step 8).

const entry = (extra: Partial<NewEvent>): NewEvent => ({
  taskId: "t",
  projectId: "p",
  actorId: "a",
  kind: "CREATED",
  ...extra,
});

describe("events of webhooks from the history", () => {
  it("names the kinds a receiver needs", () => {
    expect(webhookEventOf(entry({ kind: "CREATED" }))).toBe("task.created");
    expect(webhookEventOf(entry({ kind: "DONE" }))).toBe("task.done");
    expect(webhookEventOf(entry({ kind: "REOPENED" }))).toBe("task.reopened");
    expect(webhookEventOf(entry({ kind: "MOVED" }))).toBe("task.moved");
    expect(webhookEventOf(entry({ kind: "TRASHED" }))).toBe("task.trashed");
    expect(webhookEventOf(entry({ kind: "RESTORED" }))).toBe("task.restored");
    expect(webhookEventOf(entry({ kind: "COMMENT_ADDED" }))).toBe("comment.created");
  });

  it("counts a change of due date, people or title, and nothing else", () => {
    for (const field of ["due", "assignees", "title"] as const) {
      expect(webhookEventOf(entry({ kind: "CHANGED", field }))).toBe("task.changed");
    }
    for (const field of ["description", "priority", "labels", "starred", "progress"] as const) {
      expect(webhookEventOf(entry({ kind: "CHANGED", field }))).toBe(null);
    }
    for (const kind of [
      "ARCHIVED",
      "SUBTASK_ADDED",
      "ATTACHMENT_ADDED",
      "RELATION_ADDED",
    ] as const) {
      expect(webhookEventOf(entry({ kind }))).toBe(null);
    }
  });

  it("counts the combined entries of series, handover and merging", () => {
    expect(webhookEventOf(entry({ kind: "NEXT_IN_SERIES" }))).toBe("task.created");
    expect(webhookEventOf(entry({ kind: "HANDED_OVER" }))).toBe("task.changed");
    // The source of a merge names its target and is done; the target took over its data.
    expect(webhookEventOf(entry({ kind: "MERGED", after: { taskId: "x", title: "y" } }))).toBe(
      "task.done",
    );
    expect(webhookEventOf(entry({ kind: "MERGED", before: { taskId: "x", title: "y" } }))).toBe(
      "task.changed",
    );
  });

  it("counts another column, not another place in the same one", () => {
    const place = (columnId: string, position: number) => ({ columnId, column: "x", position });
    expect(
      webhookEventOf(entry({ kind: "PLACED", before: place("c1", 0), after: place("c2", 3) })),
    ).toBe("task.column");
    expect(
      webhookEventOf(entry({ kind: "PLACED", before: place("c1", 0), after: place("c1", 3) })),
    ).toBe(null);
  });
});
