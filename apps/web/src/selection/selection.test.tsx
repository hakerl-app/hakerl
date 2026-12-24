import type { BulkTaskState, ViewTask } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Choosing many tasks at once (G4) in the interface. The rules (all or nothing, rights, the
// way back) are tested in apps/api/test/bulk.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;

const task = (n: number, title: string, extra: Partial<ViewTask> = {}): ViewTask => ({
  id: ID(n),
  projectId: ID(90),
  columnId: ID(91),
  title,
  done: false,
  position: n,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: true,
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  customer: null,
  projectName: "Kunden-Onboarding",
  role: "EDIT",
  ...extra,
});

const important = [
  task(1, "Router tauschen"),
  task(2, "Switch prüfen"),
  task(3, "Nur zum Lesen", { role: "READ", projectName: "Intern" }),
  task(4, "Lizenzen zählen"),
];

const state = (n: number): BulkTaskState => ({
  id: ID(n),
  projectId: ID(90),
  columnId: ID(91),
  position: n,
  done: false,
  due: null,
  priority: "NONE",
  assigneeIds: [],
  labelIds: [],
  trashed: false,
});

function selectionApi() {
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === "/views/important") return { body: important };
        if (call.path.startsWith("/views/")) return { body: [] };
        if (call.path === "/directory/users") return { body: [] };
        return undefined;
      }
      if (call.method === "POST" && call.path === "/tasks/bulk") {
        const body = call.body as { taskIds?: string[]; restore?: BulkTaskState[] };
        const ids = body.taskIds ?? body.restore?.map((entry) => entry.id) ?? [];
        return { body: { before: ids.map((id) => state(Number(id.slice(-2)))) } };
      }
      return undefined;
    },
  });
}

const box = (title: string) => screen.getByRole("checkbox", { name: `„${title}“ auswählen` });

describe("choosing many tasks (G4)", () => {
  it("puts a box in front of every row the user may change, ticks ranges and changes all", async () => {
    const user = userEvent.setup();
    const { calls } = selectionApi();
    renderApp("/important");
    expect(await screen.findByText("Router tauschen")).toBeInTheDocument();
    // Before choosing there are no boxes and no bar.
    expect(screen.queryByRole("checkbox", { name: /auswählen$/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Auswählen" }));

    // Only rows the user may change have a box.
    expect(screen.getAllByRole("checkbox", { name: /auswählen$/ })).toHaveLength(3);
    expect(
      screen.queryByRole("checkbox", { name: "„Nur zum Lesen“ auswählen" }),
    ).not.toBeInTheDocument();
    const bar = within(screen.getByRole("region", { name: "Auswahl" }));
    expect(bar.getByText("0 ausgewählt")).toBeInTheDocument();
    expect(bar.getByRole("button", { name: /^Priorität/ })).toBeDisabled();

    // A click ticks one; Shift with a click ticks the rows between.
    await user.click(box("Router tauschen"));
    await user.keyboard("{Shift>}");
    await user.click(box("Lizenzen zählen"));
    await user.keyboard("{/Shift}");
    expect(box("Switch prüfen")).toBeChecked();
    expect(bar.getByText("3 ausgewählt")).toBeInTheDocument();
    await user.click(box("Switch prüfen"));
    expect(bar.getByText("2 ausgewählt")).toBeInTheDocument();

    // One change for all of them, then "Rückgängig" for all together.
    await user.click(bar.getByRole("button", { name: /^Priorität/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Hoch" }));
    await waitFor(() => {
      expect(calls.find((call) => call.path === "/tasks/bulk")?.body).toEqual({
        taskIds: [ID(1), ID(4)],
        change: { kind: "priority", priority: "HIGH" },
      });
    });
    expect(await screen.findByText("2 Aufgaben geändert.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rückgängig" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.path === "/tasks/bulk")[1]?.body).toEqual({
        restore: [state(1), state(4)],
      });
    });

    // "Fertig" ends choosing: no boxes, no bar.
    await user.click(bar.getByRole("button", { name: "Fertig" }));
    expect(screen.queryByRole("region", { name: "Auswahl" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /auswählen$/ })).not.toBeInTheDocument();
  });

  it("ticks every row on the page with Ctrl+A, and moves them to the trash", async () => {
    const user = userEvent.setup();
    const { calls } = selectionApi();
    renderApp("/important");
    await user.click(await screen.findByRole("button", { name: "Auswählen" }));
    box("Router tauschen").focus();
    await user.keyboard("{Control>}a{/Control}");
    const bar = within(screen.getByRole("region", { name: "Auswahl" }));
    expect(bar.getByText("3 ausgewählt")).toBeInTheDocument();
    await user.click(bar.getByRole("button", { name: "In den Papierkorb" }));
    await waitFor(() => {
      expect(calls.find((call) => call.path === "/tasks/bulk")?.body).toEqual({
        taskIds: [ID(1), ID(2), ID(4)],
        change: { kind: "trash" },
      });
    });
    // What went into the trash is no longer ticked.
    expect(await bar.findByText("0 ausgewählt")).toBeInTheDocument();
  });
});
