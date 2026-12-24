import type { LabelInfo, TaskDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { detailRow, openDetail } from "@/test/task-view";
import { choose, offered } from "@/test/select";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const urgent: LabelInfo = { id: ID(3), name: "Dringend", color: "rot" };
const network: LabelInfo = { id: ID(4), name: "Netzwerk", color: "blau" };

const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Switch-Tausch vorbereiten",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [urgent],
  subtaskCount: 2,
  subtaskDoneCount: 1,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  subtasks: [
    { id: ID(1), title: "Ersatzgerät bestellen", done: true, position: 0, minutes: null },
    { id: ID(2), title: "Wartungsfenster abstimmen", done: false, position: 1, minutes: null },
  ],
  attachments: [],
  recurrence: null,
  nextTask: null,
  customer: null,
  customerInherited: false,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Kunden-Onboarding",
  role: "OWNER",
};

function taskApi(current: Partial<TaskDetails> = {}, labels: LabelInfo[] = [urgent, network]) {
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(7)}`) return { body: { ...task, ...current } };
        if (call.path === "/labels") return { body: labels };
        if (call.path === `/projects/${ID(5)}/board`) {
          return {
            body: {
              columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
              tasks: [{ ...task, ...current }],
            },
          };
        }
        if (call.path === `/projects/${ID(5)}`) {
          return {
            body: {
              id: ID(5),
              name: "Kunden-Onboarding",
              visibility: "PRIVATE",
              defaultRole: "EDIT",
              owner: anna,
              customer: null,
              role: current.role ?? "OWNER",
              shares: [],
            },
          };
        }
        if (/people|customers|directory|teams/.test(call.path)) return { body: [] };
        return undefined;
      }
      if (call.method === "POST" && call.path === "/labels") {
        return { status: 201, body: { id: ID(9), ...(call.body as object) } };
      }
      return { body: { ...task, ...current } };
    },
  });
}

const sent = (calls: MockCall[]) =>
  calls
    .filter((call) => call.method !== "GET")
    .map((call) => `${call.method} ${call.path} ${JSON.stringify(call.body)}`);

describe("checklist in the task view (A8)", () => {
  it("shows the items with progress in numbers and in words", async () => {
    taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const section = await screen.findByRole("region", { name: "Unteraufgaben" });
    expect(within(section).getByText("1 von 2 erledigt")).toBeInTheDocument();
    expect(within(section).getByText("1/2")).toBeInTheDocument();
    expect(
      within(section).getByRole("checkbox", { name: "Erledigt: Ersatzgerät bestellen" }),
    ).toBeChecked();
    expect(
      within(section).getByRole("checkbox", { name: "Erledigt: Wartungsfenster abstimmen" }),
    ).not.toBeChecked();
  });

  it("sends two items typed one right after the other one at a time, in their order (review of step 3)", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      delay: (call) => (call.method === "POST" ? 600 : 0),
      handler: (call: MockCall) => {
        if (call.method === "GET") {
          if (call.path === `/tasks/${ID(7)}`) return { body: task };
          if (call.path === "/labels") return { body: [] };
          if (call.path === `/projects/${ID(5)}/board`) {
            return {
              body: {
                columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
                tasks: [task],
              },
            };
          }
          if (/people|customers|directory|teams/.test(call.path)) return { body: [] };
          return undefined;
        }
        return { body: task };
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    const add = await screen.findByRole("textbox", { name: "Neue Unteraufgabe" });
    await user.type(add, "Erstens{Enter}Zweitens{Enter}");
    // The first answer is still on its way: the second item waits for it.
    expect(sent(calls)).toEqual([`POST /tasks/${ID(7)}/subtasks {"title":"Erstens"}`]);
    await waitFor(
      () => {
        expect(sent(calls)).toEqual([
          `POST /tasks/${ID(7)}/subtasks {"title":"Erstens"}`,
          `POST /tasks/${ID(7)}/subtasks {"title":"Zweitens"}`,
        ]);
      },
      { timeout: 3000 },
    );
  });

  it("ticks an item off at once while the answer is on its way, and keeps the focus on it (V50)", async () => {
    const user = userEvent.setup();
    mockApi({
      delay: (call) => (call.method === "PATCH" ? 400 : 0),
      handler: (call: MockCall) => {
        if (call.method === "GET") {
          if (call.path === `/tasks/${ID(7)}`) return { body: task };
          if (call.path === "/labels") return { body: [] };
          if (/people|customers|directory|teams|board|projects/.test(call.path))
            return { body: [] };
          return undefined;
        }
        return { body: task };
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    const box = await screen.findByRole("checkbox", {
      name: "Erledigt: Wartungsfenster abstimmen",
    });
    await user.click(box);
    expect(box).toBeChecked();
    // While it is on its way the box waits, but keeps the focus.
    expect(box).toBeEnabled();
    expect(box).toHaveFocus();
  });

  it("adds, checks off, renames and deletes an item", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);

    // No button for a new item (V33): Enter in the line adds it, and the line keeps the
    // focus, empty, for the next one.
    const add = await screen.findByRole("textbox", { name: "Neue Unteraufgabe" });
    expect(screen.queryByRole("button", { name: "Unteraufgabe anlegen" })).not.toBeInTheDocument();
    expect(add).toHaveAttribute("placeholder", "Unteraufgabe anlegen");
    await user.type(add, "Kunden informieren{Enter}");
    expect(add).toHaveFocus();
    expect(add).toHaveValue("");
    await waitFor(() => {
      expect(sent(calls).at(-1)).toBe(
        `POST /tasks/${ID(7)}/subtasks {"title":"Kunden informieren"}`,
      );
    });
    await waitFor(() => {
      expect(add).toHaveValue("");
    });

    await user.click(screen.getByRole("checkbox", { name: "Erledigt: Wartungsfenster abstimmen" }));
    expect(sent(calls).at(-1)).toBe(`PATCH /subtasks/${ID(2)} {"done":true}`);

    const title = screen.getByRole("textbox", {
      name: "Titel der Unteraufgabe: Wartungsfenster abstimmen",
    });
    await user.clear(title);
    await user.type(title, "Wartungsfenster fixieren{Enter}");
    await waitFor(() => {
      expect(sent(calls).at(-1)).toBe(
        `PATCH /subtasks/${ID(2)} {"title":"Wartungsfenster fixieren"}`,
      );
    });

    await user.click(screen.getByRole("button", { name: "Löschen: Ersatzgerät bestellen" }));
    expect(sent(calls).at(-1)).toBe(`DELETE /subtasks/${ID(1)} undefined`);
    // Removed at once; the notice brings it back at its place, with its tick (V52).
    const text = await screen.findByText("„Ersatzgerät bestellen“ gelöscht.");
    const notice = text.closest<HTMLElement>("[data-undo]");
    if (!notice) throw new Error("no notice");
    await user.click(within(notice).getByRole("button", { name: "Rückgängig" }));
    await waitFor(() => {
      expect(sent(calls).at(-1)).toBe(
        `POST /tasks/${ID(7)}/subtasks {"title":"Ersatzgerät bestellen","done":true,"position":0,"minutes":null}`,
      );
    });
  });

  it("keeps the old title when the field is left empty", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const title = await screen.findByRole("textbox", {
      name: "Titel der Unteraufgabe: Ersatzgerät bestellen",
    });
    await user.clear(title);
    await user.tab();
    expect(title).toHaveValue("Ersatzgerät bestellen");
    expect(sent(calls)).toEqual([]);
  });

  it("is read-only for a reader", async () => {
    taskApi({ role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    const section = await screen.findByRole("region", { name: "Unteraufgaben" });
    expect(within(section).getByText("Wartungsfenster abstimmen")).toBeInTheDocument();
    expect(
      within(section).getByRole("checkbox", { name: "Erledigt: Wartungsfenster abstimmen" }),
    ).toBeDisabled();
    expect(within(section).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("labels in the task view (A9)", () => {
  it("toggles the labels of the task", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    // The closed row shows the labels as chips; opened, they can be ticked.
    expect(await detailRow("Labels")).toHaveTextContent("Labels: Dringend");
    await openDetail("Labels");
    const group = await screen.findByRole("group", { name: "Labels der Aufgabe" });
    expect(await within(group).findByRole("checkbox", { name: "Dringend" })).toBeChecked();
    await user.click(within(group).getByRole("checkbox", { name: "Netzwerk" }));
    expect(sent(calls).at(-1)).toBe(
      `PATCH /tasks/${ID(7)} ${JSON.stringify({ labelIds: [ID(3), ID(4)] })}`,
    );
    await user.click(within(group).getByRole("checkbox", { name: "Dringend" }));
    expect(sent(calls).at(-1)).toBe(`PATCH /tasks/${ID(7)} {"labelIds":[]}`);
  });

  it("creates a label with a colour and adds it to the task", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const section = await openDetail("Labels");
    // The form is closed until "Neues Label" asks for it (U12); the focus goes into it.
    expect(
      screen.queryByRole("textbox", { name: "Name des neuen Labels" }),
    ).not.toBeInTheDocument();
    await user.click(within(section).getByRole("button", { name: "Neues Label" }));
    expect(screen.getByRole("textbox", { name: "Name des neuen Labels" })).toHaveFocus();
    // "Abbrechen" closes it and gives the focus back.
    await user.click(within(section).getByRole("button", { name: "Abbrechen" }));
    expect(within(section).getByRole("button", { name: "Neues Label" })).toHaveFocus();
    await user.click(within(section).getByRole("button", { name: "Neues Label" }));
    await user.type(
      await screen.findByRole("textbox", { name: "Name des neuen Labels" }),
      "Vor Ort",
    );
    const color = screen.getByRole("combobox", { name: "Farbe" });
    expect(await offered(user, color)).toEqual(["Blau", "Grün", "Bernstein", "Rot", "Violett"]);
    await choose(user, color, "Violett");
    await user.click(screen.getByRole("button", { name: "Label anlegen" }));
    await waitFor(() => {
      expect(sent(calls)).toEqual([
        'POST /labels {"name":"Vor Ort","color":"violett"}',
        `PATCH /tasks/${ID(7)} ${JSON.stringify({ labelIds: [ID(3), ID(9)] })}`,
      ]);
    });
    // Created: the form closes again and the focus is back on the button.
    await waitFor(() => {
      expect(within(section).getByRole("button", { name: "Neues Label" })).toHaveFocus();
    });
  });

  it("shows a reader the labels as chips only", async () => {
    taskApi({ role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    const details = await screen.findByRole("region", { name: "Angaben" });
    // A neutral chip with a dot in the colour of the label and its name (V29).
    const chip = within(details).getByText("Dringend").closest("[data-label-chip]");
    expect(chip).toHaveClass("bg-well", "text-foreground");
    expect(chip?.querySelector("[data-label-dot]")).toHaveClass("bg-label-rot-foreground");
    // A plain line: nothing to open, nothing to tick, nothing to create.
    expect(within(details).queryByRole("button", { name: /^Labels:/ })).not.toBeInTheDocument();
    expect(within(details).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(details).queryByRole("textbox")).not.toBeInTheDocument();
  });
});

describe("task list row (A8, A9)", () => {
  it("shows the labels and the checklist progress", async () => {
    taskApi();
    renderApp(`/projects/${ID(5)}`);
    const row = (await screen.findByRole("link", { name: /Switch-Tausch vorbereiten/ })).closest(
      "li",
    );
    expect(row).not.toBeNull();
    const inRow = within(row as HTMLElement);
    const chip = inRow.getByText("Dringend").closest("[data-label-chip]");
    expect(chip).toHaveClass("bg-well");
    expect(chip?.querySelector("[data-label-dot]")).toHaveClass("bg-label-rot-foreground");
    expect(inRow.getByText("1/2")).toBeInTheDocument();
    expect(inRow.getByText("1 von 2 erledigt")).toBeInTheDocument();
  });
});

describe("Einstellungen → Labels (A9)", () => {
  const admin = { ...TEST_USER, role: "ADMIN" as const };

  it("shows the list first; a label is created in a dialog, renamed in its row, recoloured at once (V12)", async () => {
    const user = userEvent.setup();
    let stored = [urgent, network];
    const { calls } = mockApi({
      me: admin,
      handler: (call) => {
        if (call.method === "GET" && call.path === "/labels") return { body: stored };
        if (call.method === "POST" && call.path === "/labels") {
          return { status: 201, body: { id: ID(9), ...(call.body as object) } };
        }
        if (call.method === "PATCH") return { body: { ...urgent, ...(call.body as object) } };
        if (call.method === "DELETE") {
          stored = stored.filter((label) => !call.path.endsWith(label.id));
          return { status: 204 };
        }
        return undefined;
      },
    });
    renderApp("/settings/labels");

    expect(await screen.findByRole("heading", { level: 2, name: "Labels" })).toBeInTheDocument();
    // No row is an open form, and no button "Speichern" stands there locked.
    const rename = await screen.findByRole("button", { name: "Name ändern: Dringend" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Speichern/ })).not.toBeInTheDocument();

    // Created in a dialog: a name and a colour.
    await user.click(screen.getByRole("button", { name: "Label anlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "Label anlegen" });
    await user.click(within(dialog).getByRole("button", { name: "Label anlegen" }));
    expect(within(dialog).getByLabelText("Name")).toHaveAccessibleDescription(
      "Bitte gib einen Namen ein.",
    );
    await user.type(within(dialog).getByLabelText("Name"), "Vor Ort");
    await choose(user, within(dialog).getByRole("combobox", { name: "Farbe" }), "Grün");
    await user.click(within(dialog).getByRole("button", { name: "Label anlegen" }));
    expect(sent(calls).at(-1)).toBe(`POST /labels {"name":"Vor Ort","color":"gruen"}`);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    // Renamed right in the row; the colour is a choice and takes effect at once.
    await user.click(rename);
    await user.keyboard("Eilig{Enter}");
    expect(sent(calls).at(-1)).toBe(`PATCH /labels/${ID(3)} {"name":"Eilig"}`);
    await choose(user, screen.getByRole("combobox", { name: "Farbe von Netzwerk" }), "Grün");
    expect(sent(calls).at(-1)).toBe(`PATCH /labels/${ID(4)} {"color":"gruen"}`);

    // Deleting stands in the menu of the row and asks first: it takes the label off every task.
    await user.click(screen.getByRole("button", { name: "Menü für Netzwerk" }));
    await user.click(await screen.findByRole("menuitem", { name: "Löschen" }));
    const question = await screen.findByRole("alertdialog", { name: "Label „Netzwerk“ löschen?" });
    expect(sent(calls).some((entry) => entry.startsWith("DELETE"))).toBe(false);
    await user.click(within(question).getByRole("button", { name: "Löschen" }));
    expect(sent(calls).at(-1)).toBe(`DELETE /labels/${ID(4)} undefined`);
    // The row is gone: the focus goes to „Label anlegen“, not to the page (review of step 4).
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Label anlegen" })).toHaveFocus();
    });
  });
});
