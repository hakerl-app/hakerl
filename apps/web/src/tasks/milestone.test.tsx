import type { TaskDetails } from "@hakerl/shared";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { MilestoneMark } from "./milestone-mark";

// Milestones (C14): marked in the menu of the task, named in a row, a sign with a word.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Livegang",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  dueDate: "2099-12-18",
  dueAt: null,
  startDate: "2099-12-10",
  milestone: false,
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

function milestoneApi() {
  let stored: TaskDetails = { ...task };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "PATCH") {
        const { milestone } = call.body as { milestone?: boolean };
        if (milestone !== undefined) {
          stored = {
            ...stored,
            milestone,
            startDate: milestone ? null : (stored.startDate ?? null),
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

describe("a milestone in the task view (C14)", () => {
  it("is marked in the menu of the task; then a row names it and the start goes", async () => {
    const user = userEvent.setup();
    const { calls } = milestoneApi();
    renderApp(`/tasks/${ID(7)}`);
    expect(await screen.findByRole("combobox", { name: "Start" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Menü der Aufgabe" }));
    await user.click(await screen.findByRole("menuitem", { name: "Als Meilenstein markieren" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: `/tasks/${ID(7)}`,
        body: { milestone: true },
      });
    });
    expect(await screen.findByText("Ein wichtiger Termin, ohne Start")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Start" })).not.toBeInTheDocument();
    // And back.
    await user.click(screen.getByRole("button", { name: "Menü der Aufgabe" }));
    await user.click(await screen.findByRole("menuitem", { name: "Kein Meilenstein mehr" }));
    await waitFor(() => {
      expect(screen.queryByText("Ein wichtiger Termin, ohne Start")).not.toBeInTheDocument();
    });
  });
});

describe("the sign of a milestone (C14)", () => {
  it("says the word, not only the form", () => {
    render(
      <a href="#livegang">
        <MilestoneMark />
        Livegang
      </a>,
    );
    expect(screen.getByRole("link", { name: "Meilenstein: Livegang" })).toBeInTheDocument();
  });
});
