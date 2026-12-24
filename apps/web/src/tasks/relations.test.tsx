import type { TaskDetails, TaskRelationInfo, TaskSummary } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { waitingOf } from "@/board/waiting-count";
import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Dependencies in the task view (A14): rows with the kind in words, added in a dialog, taken
// away with the cross; a refusal of the server stands in words.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const summary = (n: number, title: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: ID(n),
  projectId: ID(50),
  columnId: ID(60),
  title,
  done: false,
  position: n,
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
  customer: null,
  ...extra,
});
const task: TaskDetails = {
  ...summary(1, "Umsetzung"),
  description: "",
  doneAt: null,
  subtasks: [],
  attachments: [],
  recurrence: null,
  nextTask: null,
  customerInherited: true,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Website",
  role: "OWNER",
};
const relation = (id: number, kind: TaskRelationInfo["kind"], n: number, title: string) => ({
  id: ID(id),
  kind,
  task: {
    id: ID(n),
    title,
    projectId: ID(50),
    projectName: "Website",
    done: false,
    dueDate: null,
    dueAt: null,
  },
});

function relationsApi(
  initial: TaskRelationInfo[],
  options: { role?: TaskDetails["role"]; refuse?: string } = {},
) {
  let stored = initial;
  return mockApi({
    handler: (call: MockCall) => {
      const path = `/tasks/${ID(1)}/relations`;
      if (call.path === path && call.method === "GET") return { body: stored };
      if (call.path === path && call.method === "POST") {
        if (options.refuse) {
          return { status: 400, body: { statusCode: 400, code: options.refuse, message: "no" } };
        }
        const { kind, taskId } = call.body as { kind: TaskRelationInfo["kind"]; taskId: string };
        stored = [...stored, relation(90, kind, Number(taskId.slice(-2)), "Konzept")];
        return { status: 201, body: stored };
      }
      if (call.method === "DELETE" && call.path.startsWith(`${path}/`)) {
        stored = stored.filter((entry) => !call.path.endsWith(entry.id));
        return { body: stored };
      }
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(1)}`) {
          return { body: { ...task, role: options.role ?? "OWNER" } };
        }
        if (call.path === `/projects/${ID(50)}/board`) {
          return {
            body: {
              columns: [{ id: ID(60), name: "Offen", position: 0, done: false }],
              tasks: [summary(1, "Umsetzung"), summary(2, "Konzept"), summary(3, "Test")],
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

describe("dependencies in the task view (A14)", () => {
  it("are added in a dialog: the kind, then the task", async () => {
    const user = userEvent.setup();
    const { calls } = relationsApi([]);
    renderApp(`/tasks/${ID(1)}`);
    await user.click(await screen.findByRole("button", { name: "Abhängigkeit hinzufügen" }));
    const dialog = await screen.findByRole("dialog", { name: "Abhängigkeit hinzufügen" });
    expect(within(dialog).getByRole("combobox", { name: "Art" })).toHaveTextContent("Wartet auf");
    // Without a search the open tasks of the same board are offered, not the task itself.
    const choices = within(dialog).getByRole("list", { name: "Aufgaben zur Wahl" });
    await waitFor(() => {
      expect(
        within(choices)
          .getAllByRole("button")
          .map((entry) => entry.textContent),
      ).toEqual(["KonzeptWebsite", "TestWebsite"]);
    });
    await user.click(within(choices).getByRole("button", { name: /Konzept/ }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/tasks/${ID(1)}/relations`,
        body: { kind: "WAITS_FOR", taskId: ID(2) },
      });
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Abhängigkeiten" });
    expect(within(list).getByRole("listitem")).toHaveTextContent("Wartet aufKonzeptWebsite");
  });

  it("say a refusal in words, for example a circle", async () => {
    const user = userEvent.setup();
    relationsApi([], { refuse: "DEPENDENCY_CYCLE" });
    renderApp(`/tasks/${ID(1)}`);
    await user.click(await screen.findByRole("button", { name: "Abhängigkeit hinzufügen" }));
    const dialog = await screen.findByRole("dialog", { name: "Abhängigkeit hinzufügen" });
    await user.click(await within(dialog).findByRole("button", { name: /Test/ }));
    expect(await within(dialog).findByText(/ergäbe einen Kreis/)).toBeVisible();
  });

  it("are taken away with the cross of their row; readers only see them", async () => {
    const user = userEvent.setup();
    const { calls } = relationsApi([
      relation(80, "BLOCKS", 3, "Test"),
      relation(81, "WAITS_FOR", 2, "Konzept"),
    ]);
    renderApp(`/tasks/${ID(1)}`);
    const list = await screen.findByRole("list", { name: "Abhängigkeiten" });
    // In the order of the kinds: "Wartet auf" before "Blockiert".
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["KonzeptWebsite", "TestWebsite"]);
    await user.click(screen.getByRole("button", { name: "Abhängigkeit entfernen: Test" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "DELETE",
        path: `/tasks/${ID(1)}/relations/${ID(80)}`,
        body: undefined,
      });
    });
    await waitFor(() => {
      expect(within(list).getAllByRole("link")).toHaveLength(1);
    });
  });

  it("stand without controls for who may only read", async () => {
    relationsApi([relation(81, "WAITS_FOR", 2, "Konzept")], { role: "READ" });
    renderApp(`/tasks/${ID(1)}`);
    const list = await screen.findByRole("list", { name: "Abhängigkeiten" });
    expect(within(list).getByRole("link", { name: /^Konzept/ })).toBeInTheDocument();
    expect(within(list).queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Abhängigkeit hinzufügen" }),
    ).not.toBeInTheDocument();
  });
});

describe("„Wartet auf“ on the board (A14)", () => {
  it("counts the open predecessors of a task on the same board", () => {
    const counts = waitingOf({
      tasks: [summary(1, "A"), summary(2, "B", { done: true }), summary(3, "C")],
      dependencies: [
        { fromId: ID(1), toId: ID(3) },
        { fromId: ID(2), toId: ID(3) },
        { fromId: ID(9), toId: ID(1) },
      ],
    });
    // B is done; a predecessor that is not on the board does not count.
    expect(counts.get(ID(3))).toBe(1);
    expect(counts.get(ID(1))).toBeUndefined();
    expect(counts.get(ID(2))).toBeUndefined();
  });
});
