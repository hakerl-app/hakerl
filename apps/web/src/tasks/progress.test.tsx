import type { TaskDetails } from "@hakerl/shared";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose, offered } from "@/test/select";
import { detailRow } from "@/test/task-view";

import { TaskProgress } from "./progress";

// The progress of a task in percent (A18): from the checklist, or set by hand in the task.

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
  dueDate: null,
  dueAt: null,
  startDate: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [],
  subtaskCount: 3,
  subtaskDoneCount: 1,
  progress: 33,
  progressSet: false,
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

function progressApi(current: Partial<TaskDetails> = {}) {
  let stored: TaskDetails = { ...task, ...current };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "PATCH") {
        const { progress } = call.body as { progress?: number | null };
        if (progress !== undefined) {
          stored = {
            ...stored,
            progress: progress ?? 33,
            progressSet: progress !== null,
          };
        }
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

describe("the progress in the task view (A18)", () => {
  it("comes from the checklist, is set by hand in steps of ten, and goes back", async () => {
    const user = userEvent.setup();
    const { calls } = progressApi();
    renderApp(`/tasks/${ID(7)}`);
    const field = await detailRow("Fortschritt");
    expect(field).toHaveTextContent("Fortschritt: Aus Unteraufgaben (33 %)");
    expect(await offered(user, field)).toEqual([
      "Aus Unteraufgaben (33 %)",
      ...Array.from({ length: 11 }, (_, index) => `${String(index * 10)} %`),
    ]);
    await user.keyboard("{Escape}");
    await choose(user, field, "70 %");
    await waitFor(() => {
      expect(field).toHaveTextContent("Fortschritt: 70 %");
    });
    await choose(user, field, "Aus Unteraufgaben (33 %)");
    const patches = calls.filter((call) => call.method === "PATCH").map((call) => call.body);
    await waitFor(() => {
      expect(patches).toEqual([{ progress: 70 }, { progress: null }]);
    });
  });

  it("is a button with a plus while nothing is done and nothing is set", async () => {
    progressApi({ subtaskCount: 0, subtaskDoneCount: 0, progress: 0 });
    renderApp(`/tasks/${ID(7)}`);
    expect(await detailRow("Fortschritt")).toHaveTextContent("Fortschritt hinzufügen");
  });
});

describe("the progress on a card and in a row (A18)", () => {
  it("shows the percent set by hand instead of the checklist, in words for screen readers", () => {
    const { rerender } = render(
      <TaskProgress task={{ ...task, progress: 70, progressSet: true }} />,
    );
    expect(screen.getByText("Fortschritt 70 Prozent")).toBeInTheDocument();
    rerender(<TaskProgress task={task} />);
    expect(screen.queryByText(/Prozent/)).not.toBeInTheDocument();
    expect(screen.getByText("1/3")).toBeInTheDocument();
  });
});
