import type { TaskDetails } from "@hakerl/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { detailRow, openDetail } from "@/test/task-view";
import { clearDate } from "@/test/date";
import { choose, offered } from "@/test/select";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const tom = { id: ID(3), name: "Tom Berger", initials: "TB" };
const acme = { id: ID(8), name: "ACME Handel", code: "ACME", status: "ACTIVE" } as const;
const old = { id: ID(9), name: "Alt & Söhne", code: "ALT", status: "ARCHIVED" } as const;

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
  assignees: [max],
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
  customer: acme,
  customerInherited: true,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Kunden-Onboarding",
  role: "OWNER",
};

function fieldsApi(current: Partial<TaskDetails> = {}) {
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(7)}`) return { body: { ...task, ...current } };
        if (call.path === `/projects/${ID(5)}/people`) return { body: [anna, max, tom] };
        if (call.path === "/customers?status=ACTIVE") return { body: [acme] };
        if (call.path === `/projects/${ID(5)}/board`) {
          return {
            body: {
              columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
              tasks: [{ ...task, ...current, priority: "HIGH", starred: true }],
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
              customer: acme,
              role: current.role ?? "OWNER",
              shares: [],
            },
          };
        }
        if (["/directory/users", "/teams"].includes(call.path)) return { body: [] };
        return undefined;
      }
      return { body: { ...task, ...current } };
    },
  });
}

describe("priority and star in the task view (A6)", () => {
  it("offers four levels and toggles the star", async () => {
    const user = userEvent.setup();
    const { calls } = fieldsApi();
    renderApp(`/tasks/${ID(7)}`);
    const patches = () => calls.filter((call) => call.method === "PATCH").map((call) => call.body);

    const priority = await screen.findByRole("combobox", { name: "Priorität" });
    expect(await offered(user, priority)).toEqual(["Keine", "Niedrig", "Mittel", "Hoch"]);
    await choose(user, priority, "Hoch");
    expect(patches().at(-1)).toEqual({ priority: "HIGH" });

    const star = screen.getByRole("button", {
      name: "Als wichtig markieren: Switch-Tausch vorbereiten",
    });
    expect(star).toHaveAttribute("aria-pressed", "false");
    await user.click(star);
    expect(patches().at(-1)).toEqual({ starred: true });
  });

  it("shows a starred task as pressed and in words", async () => {
    fieldsApi({ starred: true });
    renderApp(`/tasks/${ID(7)}`);
    const star = await screen.findByRole("button", {
      name: "Wichtig, Markierung entfernen: Switch-Tausch vorbereiten",
    });
    expect(star).toHaveAttribute("aria-pressed", "true");
    // Not colour alone: the star is filled, and the state is said in words.
    expect(star).toHaveAttribute("title", "Wichtig, Markierung entfernen");
    expect(star.querySelector("svg")).toHaveAttribute("fill", "currentColor");
  });
});

describe("assignment in the task view (A7)", () => {
  it("offers exactly the people with access and replaces the list on change", async () => {
    const user = userEvent.setup();
    const { calls } = fieldsApi();
    renderApp(`/tasks/${ID(7)}`);

    // The closed row names who is responsible; opened, the people can be ticked.
    // (Before the name stand the initials of the person, as a picture.)
    expect(await detailRow("Zuständig")).toHaveTextContent(/^Zuständig: \w*Max Steiner$/);
    await openDetail("Zuständig");
    const group = await screen.findByRole("group", { name: "Zuständige Personen" });
    await within(group).findByRole("checkbox", { name: "Tom Berger" });
    const boxes = within(group).getAllByRole("checkbox");
    expect(boxes.map((box) => box.closest("label")?.textContent)).toEqual([
      "Anna Kern",
      "Max Steiner",
      "Tom Berger",
    ]);
    expect(within(group).getByRole("checkbox", { name: "Max Steiner" })).toBeChecked();

    await user.click(within(group).getByRole("checkbox", { name: "Tom Berger" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { assigneeIds: [max.id, tom.id] },
    });
    await user.click(within(group).getByRole("checkbox", { name: "Max Steiner" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { assigneeIds: [] },
    });
  });

  it("keeps an assigned person without access listed so that they can be removed", async () => {
    fieldsApi({ assignees: [{ id: ID(4), name: "Wanda Weg", initials: "WW" }] });
    renderApp(`/tasks/${ID(7)}`);
    await openDetail("Zuständig");
    const group = await screen.findByRole("group", { name: "Zuständige Personen" });
    expect(await within(group).findByRole("checkbox", { name: "Wanda Weg" })).toBeChecked();
  });
});

describe("customer of a task (C16)", () => {
  it("shows the project's customer as default and sets an own one", async () => {
    const user = userEvent.setup();
    const { calls } = fieldsApi();
    renderApp(`/tasks/${ID(7)}`);

    // The customer of the project counts: a row that says where it comes from (V32).
    const customer = await screen.findByLabelText("Kunde der Aufgabe");
    expect(customer).toHaveTextContent("Kunde: ACME Handel vom Projekt");
    expect(await offered(user, customer)).toContain("Wie das Projekt: ACME Handel");
    await choose(user, customer, "ACME Handel");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { customerId: acme.id },
    });
  });

  it("keeps an archived own customer selected and returns to the project's with the first option", async () => {
    const user = userEvent.setup();
    const { calls } = fieldsApi({ customer: old, customerInherited: false });
    renderApp(`/tasks/${ID(7)}`);

    const customer = await screen.findByLabelText("Kunde der Aufgabe");
    expect(customer).toHaveTextContent("Alt & Söhne (Archiviert)");
    await choose(user, customer, "Wie das Projekt");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { customerId: null },
    });
  });
});

describe("readers", () => {
  it("see priority, people and customer as text", async () => {
    fieldsApi({ role: "READ", priority: "MEDIUM", starred: true });
    renderApp(`/tasks/${ID(7)}`);
    expect(await screen.findByText("Mittel")).toBeInTheDocument();
    const main = within(screen.getByRole("main"));
    expect(main.getByText("Wichtig")).toBeInTheDocument();
    expect(main.getByText("Max Steiner")).toBeInTheDocument();
    expect(main.getByText("ACME Handel")).toBeInTheDocument();
    expect(main.queryByRole("combobox", { name: "Priorität" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Zuständige Personen" })).not.toBeInTheDocument();
  });
});

describe("task list of the project", () => {
  it("shows priority in words, the people and a star toggle per task", async () => {
    const user = userEvent.setup();
    const { calls } = fieldsApi();
    renderApp(`/projects/${ID(5)}`);

    const row = (await screen.findByRole("link", { name: "Switch-Tausch vorbereiten" })).closest(
      "li",
    );
    expect(row).not.toBeNull();
    const inRow = within(row as HTMLElement);
    expect(inRow.getByText("Hoch")).toBeInTheDocument();
    expect(inRow.getByText("Max Steiner")).toBeInTheDocument();
    await user.click(
      inRow.getByRole("button", {
        name: "Wichtig, Markierung entfernen: Switch-Tausch vorbereiten",
      }),
    );
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { starred: false },
    });
  });

  it("shows readers the star without a button", async () => {
    fieldsApi({ role: "READ" });
    renderApp(`/projects/${ID(5)}`);
    const row = (await screen.findByRole("link", { name: "Switch-Tausch vorbereiten" })).closest(
      "li",
    );
    const inRow = within(row as HTMLElement);
    expect(inRow.getByText("Wichtig")).toBeInTheDocument();
    expect(inRow.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("a change that fails says so (review: silent failures)", () => {
  const refuse = (current: Partial<TaskDetails> = {}) =>
    mockApi({
      handler: (call: MockCall) => {
        if (call.method === "GET") {
          if (call.path === `/tasks/${ID(7)}`) return { body: { ...task, ...current } };
          if (call.path === `/projects/${ID(5)}/people`) return { body: [anna, max, tom] };
          if (call.path === "/customers?status=ACTIVE") return { body: [acme] };
          if (call.path === "/labels") {
            return { body: [{ id: ID(4), name: "Netzwerk", color: "blau" }] };
          }
          return undefined;
        }
        return { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "x" } };
      },
    });
  const denied = "Dafür fehlt dir die Berechtigung.";

  it("for the priority", async () => {
    const user = userEvent.setup();
    refuse();
    renderApp(`/tasks/${ID(7)}`);
    const priority = await screen.findByRole("combobox", { name: "Priorität" });
    await choose(user, priority, "Hoch");
    // The message stands in the line of the field.
    const line = priority.closest("[data-detail]");
    expect(await within(line as HTMLElement).findByText(denied)).toBeInTheDocument();
    // The field shows what is stored.
    expect(screen.getByRole("combobox", { name: "Priorität" })).toHaveAttribute(
      "data-value",
      "NONE",
    );
  });

  it("for the due date, and keeps the fields when removing fails", async () => {
    const user = userEvent.setup();
    refuse({ dueDate: "2030-01-15", dueAt: null });
    renderApp(`/tasks/${ID(7)}`);
    const section = await openDetail("Fälligkeit");
    const date = within(section).getByRole("combobox", { name: "Fälligkeit" });
    await clearDate(user, date);
    expect(await within(section).findByText(denied)).toBeInTheDocument();
    expect(date).toHaveAttribute("data-value", "2030-01-15");
  });

  it("for the labels", async () => {
    const user = userEvent.setup();
    refuse();
    renderApp(`/tasks/${ID(7)}`);
    const section = await openDetail("Labels");
    await user.click(await screen.findByRole("checkbox", { name: "Netzwerk" }));
    expect(await within(section).findByText(denied)).toBeInTheDocument();
  });

  it("for a checklist item, and puts its title back", async () => {
    const user = userEvent.setup();
    refuse({
      subtaskCount: 1,
      subtasks: [{ id: ID(1), title: "Gerät bestellen", done: false, position: 0, minutes: null }],
    });
    renderApp(`/tasks/${ID(7)}`);
    const title = await screen.findByRole("textbox", {
      name: "Titel der Unteraufgabe: Gerät bestellen",
    });
    await user.clear(title);
    await user.type(title, "Gerät abholen{Enter}");
    const section = screen.getByRole("region", { name: "Unteraufgaben" });
    expect(await within(section).findByText(denied)).toBeInTheDocument();
    expect(title).toHaveValue("Gerät bestellen");
  });
});

describe("a reader can read the whole title (review: only a shortened heading)", () => {
  it("shows it as text that wraps", async () => {
    const long = `${"Sehr langer Titel ".repeat(12)}Ende`;
    fieldsApi({ title: long, role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    const main = await screen.findByRole("main");
    const text = await within(main).findByText(long, { selector: "p" });
    expect(text).toHaveClass("break-words");
  });
});
