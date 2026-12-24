import type { ProjectFieldInfo, TaskDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";
import { detailRow, openDetail } from "@/test/task-view";

// Own fields of the project in the task view (A15): a row each, with the value in words; its
// popup sets or clears it. Readers see what has a value. The rules: field-values.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000004${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const fields: ProjectFieldInfo[] = [
  { id: ID(11), name: "Aufwand", kind: "NUMBER", options: [], used: 1 },
  {
    id: ID(12),
    name: "Status",
    kind: "CHOICE",
    options: [
      { id: ID(21), name: "Offen" },
      { id: ID(22), name: "Zugesagt" },
    ],
    used: 1,
  },
  { id: ID(13), name: "Notiz", kind: "TEXT", options: [], used: 0 },
  { id: ID(14), name: "Termin", kind: "DATE", options: [], used: 0 },
];
const task: TaskDetails = {
  id: ID(7),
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
  fields: { [ID(11)]: 2.5, [ID(12)]: ID(22) },
};

function fieldsApi(start: Partial<TaskDetails> = {}) {
  let stored: TaskDetails = { ...task, ...start };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "PATCH" && call.path === `/tasks/${ID(7)}`) {
        const changes = (call.body as { fields: Record<string, string | number | null> }).fields;
        const next = Object.fromEntries(
          Object.entries({ ...stored.fields, ...changes }).filter(
            (entry): entry is [string, string | number] => entry[1] !== null,
          ),
        );
        stored = { ...stored, fields: next };
        return { body: stored };
      }
      if (call.method === "GET" && call.path === `/tasks/${ID(7)}`) return { body: stored };
      if (call.method === "GET" && call.path === `/projects/${ID(5)}/fields`)
        return { body: fields };
      return undefined;
    },
  });
}
const patches = (calls: readonly MockCall[]) =>
  calls.filter((call) => call.method === "PATCH").map((call) => call.body);

describe("own fields in the task view (A15)", () => {
  it("shows each field with its value in words, and buttons for the empty ones", async () => {
    fieldsApi();
    renderApp(`/tasks/${ID(7)}`);
    expect(await detailRow("Aufwand")).toHaveTextContent("Aufwand: 2,5");
    expect(await detailRow("Status")).toHaveTextContent("Status: Zugesagt");
    expect(screen.getByRole("button", { name: "Notiz hinzufügen" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Termin hinzufügen" })).toBeVisible();
  });

  it("sets a number with a comma, refuses words, and clears a value", async () => {
    const user = userEvent.setup();
    const { calls } = fieldsApi();
    renderApp(`/tasks/${ID(7)}`);
    const popup = await openDetail("Aufwand");
    const input = within(popup).getByRole("textbox", { name: "Aufwand" });
    expect(input).toHaveValue("2,5");
    await user.clear(input);
    await user.type(input, "drei");
    await user.click(within(popup).getByRole("button", { name: "Speichern" }));
    expect(within(popup).getByText("Das ist keine Zahl. Zum Beispiel 3 oder 2,5.")).toBeVisible();
    await user.clear(input);
    await user.type(input, "3,75");
    await user.click(within(popup).getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(patches(calls)).toEqual([{ fields: { [ID(11)]: 3.75 } }]);
    });
    expect(await detailRow("Aufwand")).toHaveTextContent("Aufwand: 3,75");

    const status = await openDetail("Status");
    await user.click(within(status).getByRole("button", { name: "Wert entfernen" }));
    await waitFor(() => {
      expect(patches(calls)[1]).toEqual({ fields: { [ID(12)]: null } });
    });
  });

  it("chooses a value of a choice and writes a text", async () => {
    const user = userEvent.setup();
    const { calls } = fieldsApi({ fields: {} });
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("button", { name: "Mehr hinzufügen" }));
    await user.click(await screen.findByRole("button", { name: "Status hinzufügen" }));
    const status = await screen.findByRole("dialog", { name: "Status" });
    await choose(user, within(status).getByRole("combobox", { name: "Status" }), "Offen");
    await waitFor(() => {
      expect(patches(calls)).toEqual([{ fields: { [ID(12)]: ID(21) } }]);
    });
    await user.click(await screen.findByRole("button", { name: "Notiz hinzufügen" }));
    const note = await screen.findByRole("dialog", { name: "Notiz" });
    await user.type(within(note).getByRole("textbox", { name: "Notiz" }), "  Vorher anrufen ");
    await user.click(within(note).getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(patches(calls)[1]).toEqual({ fields: { [ID(13)]: "Vorher anrufen" } });
    });
  });

  it("shows readers only what has a value", async () => {
    fieldsApi({ role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    await screen.findByText("Zugesagt");
    expect(screen.getByText("2,5")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Notiz hinzufügen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Termin hinzufügen" })).toBeNull();
    expect(screen.queryByText("Notiz")).toBeNull();
  });
});
