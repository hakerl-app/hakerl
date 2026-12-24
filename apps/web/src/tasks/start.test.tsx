import type { TaskDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { setDate } from "@/test/date";
import { renderApp } from "@/test/render";
import { detailRow, openDetail } from "@/test/task-view";

// The start of a task (A3) in the task view: a day without a time, never after the due date.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Website texten",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  dueDate: "2099-12-15",
  dueAt: null,
  startDate: null,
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
  projectName: "Website",
  role: "OWNER",
};

function startApi(current: Partial<TaskDetails> = {}, refuse = false) {
  let stored: TaskDetails = { ...task, ...current };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "PATCH") {
        if (refuse) {
          return {
            status: 400,
            body: { statusCode: 400, code: "START_AFTER_DUE", message: "no" },
          };
        }
        const body = call.body as { start?: string | null };
        if ("start" in body) stored = { ...stored, startDate: body.start ?? null };
        return { body: stored };
      }
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(7)}`) return { body: stored };
        if (call.path === `/projects/${ID(5)}/board`) {
          return {
            body: {
              columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
              tasks: [],
            },
          };
        }
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
      }
      return undefined;
    },
  });
}

describe("the start of a task in the task view (A3)", () => {
  it("is set from the calendar at once, and days after the due date cannot be chosen", async () => {
    const user = userEvent.setup();
    const { calls } = startApi();
    renderApp(`/tasks/${ID(7)}`);
    const row = await detailRow("Start");
    expect(row).toHaveTextContent("Start hinzufügen");
    const area = await openDetail("Start");
    const field = within(area).getByRole("combobox", { name: "Start" });
    await user.click(field);
    const popup = await waitFor(() => {
      const found = document.getElementById(field.getAttribute("aria-controls") ?? "");
      if (!found) throw new Error("The calendar is not open");
      return found;
    });
    // The page keys go to the month of the due date first.
    await setDate(user, field, "2099-12-01");
    expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
      { start: "2099-12-01" },
    ]);
    await waitFor(() => {
      expect(row).toHaveTextContent("Start: Di., 1. Dez. 2099");
    });
    await user.click(field);
    expect(popup.querySelector('[data-date="2099-12-15"]')).not.toBeDisabled();
    expect(popup.querySelector('[data-date="2099-12-16"]')).toBeDisabled();
  });

  it("says a refusal of the server in words", async () => {
    const user = userEvent.setup();
    startApi({ dueDate: null }, true);
    renderApp(`/tasks/${ID(7)}`);
    const area = await openDetail("Start");
    await setDate(user, within(area).getByRole("combobox", { name: "Start" }), "2099-12-01");
    expect(await within(area).findByText(/Der Start liegt nach der Fälligkeit/)).toBeVisible();
  });

  it("stands as a line for who may only read", async () => {
    startApi({ role: "READ", startDate: "2099-12-01" });
    renderApp(`/tasks/${ID(7)}`);
    const value = await screen.findByText("Di., 1. Dez. 2099");
    const row = value.closest<HTMLElement>("[data-detail]");
    expect(row).toHaveTextContent("Start");
    expect(row && within(row).queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Start" })).not.toBeInTheDocument();
  });
});
