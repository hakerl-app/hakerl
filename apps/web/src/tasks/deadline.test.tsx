import type { TaskDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { setDate } from "@/test/date";
import { renderApp } from "@/test/render";
import { detailRow, openDetail } from "@/test/task-view";

// The hard deadline of a task (A20) in the task view: any day, beside the due date.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Angebot",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  dueDate: "2099-12-15",
  dueAt: null,
  startDate: null,
  deadline: null,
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
  creator: { id: TEST_USER.id, name: "Anna Kern", initials: "AK" },
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Website",
  role: "OWNER",
};

function startApi(current: Partial<TaskDetails> = {}) {
  let stored: TaskDetails = { ...task, ...current };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "PATCH") {
        stored = { ...stored, ...(call.body as Partial<TaskDetails>) };
        return { body: stored };
      }
      if (call.path === `/tasks/${task.id}`) return { body: stored };
      if (call.path === `/projects/${task.projectId}/board`) {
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
      return undefined;
    },
  });
}

describe("the hard deadline in the task view (A20)", () => {
  it("is added from „Mehr hinzufügen“, also before the due date, with a word about it", async () => {
    const user = userEvent.setup();
    const api = startApi();
    renderApp(`/tasks/${task.id}`);
    const area = await openDetail("Harter Termin");
    await setDate(
      user,
      within(area).getByRole("combobox", { name: "Harter Termin" }),
      "2099-12-10",
    );
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === "PATCH")?.body).toEqual({
        deadline: "2099-12-10",
      });
    });
    await waitFor(async () => {
      expect(await detailRow("Harter Termin")).toHaveTextContent("Do., 10. Dez. 2099");
    });
    expect(screen.getByText("Die Fälligkeit liegt nach dem harten Termin.")).toBeVisible();
  });

  it("says in words that it was missed, and is only text for readers", async () => {
    startApi({ deadline: "2020-01-07", dueDate: null, role: "READ" });
    renderApp(`/tasks/${task.id}`);
    expect(await screen.findByText(/7\. Jan\. 2020, verpasst/)).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Harter Termin" })).toBeNull();
  });
});
