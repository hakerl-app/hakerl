import type { TaskDetails, TaskHistoryEntry, TaskHistoryPage } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18next from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { historyLine } from "./history-text";

// The history of a task in the interface (A12). What is written and who reads it is tested
// in apps/api/test/history.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
// Thursday 26 November 2026, 11:00 in Vienna.
const NOW = new Date("2026-11-26T10:00:00.000Z");

const entry = (n: number, extra: Partial<TaskHistoryEntry>): TaskHistoryEntry => ({
  id: ID(n),
  at: new Date(NOW.getTime() - n * 60_000).toISOString(),
  actor: anna,
  kind: "CHANGED",
  field: null,
  before: null,
  after: null,
  batch: false,
  via: null,
  ...extra,
});

const t = i18next.getFixedT("de");
const line = (value: Partial<TaskHistoryEntry>) =>
  historyLine(entry(1, value), t, "de", "Europe/Vienna");

describe("a sentence for every entry (A12)", () => {
  it("names the field, its new value and who changed it", () => {
    expect(line({ field: "due", after: { date: "2026-12-04", at: null } })).toBe(
      "Anna Kern hat die Fälligkeit auf Fr., 04.12.2026 gesetzt.",
    );
    expect(line({ field: "due", after: null })).toBe("Anna Kern hat die Fälligkeit entfernt.");
    expect(line({ field: "title", before: "Alt", after: "Router tauschen" })).toBe(
      "Anna Kern hat den Titel in „Router tauschen“ geändert.",
    );
    expect(line({ field: "description" })).toBe("Anna Kern hat die Beschreibung geändert.");
    expect(line({ field: "priority", after: "HIGH" })).toBe(
      "Anna Kern hat die Priorität auf Hoch gesetzt.",
    );
    expect(
      line({
        field: "assignees",
        after: [
          { id: ID(2), name: "Max Steiner" },
          { id: ID(3), name: "Tom Berger" },
        ],
      }),
    ).toBe("Anna Kern hat die Zuständigen auf Max Steiner, Tom Berger gesetzt.");
  });

  it("says what happened, and hides what the reader does not see", () => {
    expect(line({ kind: "DONE" })).toBe("Anna Kern hat die Aufgabe erledigt.");
    expect(line({ kind: "MOVED", after: { id: null, name: null } })).toBe(
      "Anna Kern hat die Aufgabe in ein anderes Projekt verschoben.",
    );
    expect(line({ kind: "MOVED", after: { id: ID(5), name: "Intern" } })).toBe(
      "Anna Kern hat die Aufgabe nach „Intern“ verschoben.",
    );
    expect(
      line({
        kind: "RELATION_ADDED",
        after: { kind: "WAITS_FOR", id: null, title: null },
      }),
    ).toBe("Anna Kern hat eine Abhängigkeit hinzugefügt: wartet auf „eine andere Aufgabe“.");
    expect(
      line({
        kind: "PLACED",
        before: { columnId: ID(6), column: "Offen", position: 0 },
        after: { columnId: ID(7), column: "In Arbeit", position: 1 },
      }),
    ).toBe("Anna Kern hat die Aufgabe nach „In Arbeit“ gezogen.");
    expect(
      line({
        kind: "PLACED",
        before: { columnId: ID(6), column: null, position: 0 },
        after: { columnId: ID(7), column: null, position: 1 },
      }),
    ).toBe("Anna Kern hat die Aufgabe in eine andere Spalte gezogen.");
    // A board the reader does not see at all (A17): no column, no id, no place; only whether
    // the card kept its column.
    expect(
      line({
        kind: "PLACED",
        before: { columnId: null, column: null, position: null },
        after: { columnId: null, column: null, position: null },
      }),
    ).toBe("Anna Kern hat die Aufgabe in eine andere Spalte gezogen.");
    expect(
      line({
        kind: "PLACED",
        before: { columnId: null, column: null, position: null, reordered: true },
        after: { columnId: null, column: null, position: null, reordered: true },
      }),
    ).toBe("Anna Kern hat die Reihenfolge geändert.");
    // Only a deleted account (I6) leaves an entry without the one who made it.
    expect(line({ kind: "COMMENT_ADDED", actor: null })).toBe(
      "Gelöschtes Konto hat einen Kommentar geschrieben.",
    );
  });
});

const task: TaskDetails = {
  id: ID(9),
  projectId: ID(5),
  columnId: ID(6),
  title: "Router tauschen",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  subtasks: [],
  attachments: [],
  recurrence: null,
  nextTask: null,
  customer: null,
  customerInherited: true,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Kunden-Onboarding",
  role: "OWNER",
};

function historyApi() {
  const first: TaskHistoryPage = {
    entries: [entry(5, { kind: "DONE" }), entry(30, { field: "priority", after: "HIGH" })],
    next: "cursor-1",
  };
  const second: TaskHistoryPage = {
    entries: [entry(90, { kind: "CREATED" })],
    next: null,
  };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method !== "GET") return undefined;
      if (call.path === `/tasks/${task.id}`) return { body: task };
      if (call.path === `/tasks/${task.id}/history`) return { body: first };
      if (call.path === `/tasks/${task.id}/history?before=cursor-1`) return { body: second };
      if (call.path === `/projects/${task.projectId}/board`) {
        return { body: { columns: [], tasks: [] } };
      }
      if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
        return { body: [] };
      }
      return undefined;
    },
  });
}

describe("the history in the foot of a task (A12)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is shown when asked for, newest first, and loads more", async () => {
    const user = userEvent.setup();
    const { calls } = historyApi();
    renderApp(`/tasks/${task.id}`);
    const show = await screen.findByRole("button", { name: "Verlauf anzeigen" });
    // Nothing is asked before the history is wanted.
    expect(calls.some((call) => call.path.includes("/history"))).toBe(false);
    expect(show).toHaveAttribute("aria-expanded", "false");
    await user.click(show);
    const list = within(await screen.findByRole("list", { name: "Verlauf" }));
    expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Anna Kern hat die Aufgabe erledigt. · vor 5 Minuten",
      "Anna Kern hat die Priorität auf Hoch gesetzt. · vor 30 Minuten",
    ]);
    expect(screen.getByRole("button", { name: "Verlauf ausblenden" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Mehr laden" }));
    await waitFor(() => {
      expect(list.getAllByRole("listitem")).toHaveLength(3);
    });
    expect(list.getAllByRole("listitem").at(-1)).toHaveTextContent(
      "Anna Kern hat die Aufgabe angelegt.",
    );
    expect(screen.queryByRole("button", { name: "Mehr laden" })).not.toBeInTheDocument();
  });
});
