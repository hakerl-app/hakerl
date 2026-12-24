import type { ProjectButtonInfo, ProjectDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { describeStep } from "@/automation/step-text";
import { actionOf, draftOf } from "@/automation/step-draft";
import i18n from "@/i18n";
import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// Buttons in the settings of a project (E4): made in a dialog with up to five steps, each a kind
// and what it needs, changed, ordered and deleted from the menu of the row. The rules:
// apps/api/test/buttons.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000004${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const project: ProjectDetails = {
  id: ID(1),
  name: "Kunden-Onboarding",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  shares: [],
};
const urgent = { id: ID(3), name: "Dringend", color: "red" };
const columns = [
  { id: ID(4), name: "Offen", position: 0, done: false },
  { id: ID(5), name: "Erledigt", position: 1, done: true },
];
const report: ProjectButtonInfo = {
  id: ID(11),
  projectId: ID(1),
  name: "Erledigt melden",
  steps: [{ kind: "CHECK_OFF" }, { kind: "COMMENT", body: "Ist erledigt, bitte prüfen." }],
};
const handOver: ProjectButtonInfo = {
  id: ID(12),
  projectId: ID(1),
  name: "An Max",
  steps: [
    { kind: "ASSIGN", userId: max.id },
    { kind: "SET_DUE", days: 3 },
  ],
};

function buttonsApi(start: ProjectButtonInfo[], role: ProjectDetails["role"] = "OWNER") {
  let buttons = start;
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [{ ...project, role }] };
        if (call.path === `/projects/${project.id}`) return { body: { ...project, role } };
        if (call.path === `/projects/${project.id}/buttons`) return { body: buttons };
        if (call.path === `/projects/${project.id}/people`) return { body: [anna, max] };
        if (call.path === `/projects/${project.id}/board`) return { body: { columns, tasks: [] } };
        if (call.path === "/labels") return { body: [urgent] };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "POST" && call.path === `/projects/${project.id}/buttons`) {
        const body = call.body as Pick<ProjectButtonInfo, "name" | "steps">;
        buttons = [...buttons, { id: ID(30 + buttons.length), projectId: project.id, ...body }];
        return { status: 201, body: buttons };
      }
      if (call.method === "PUT" && call.path === `/projects/${project.id}/buttons/order`) {
        const { ids } = call.body as { ids: string[] };
        buttons = ids.flatMap((id) => buttons.filter((button) => button.id === id));
        return { body: buttons };
      }
      if (call.method === "PATCH" && call.path.startsWith("/buttons/")) {
        buttons = buttons.map((button) =>
          call.path.endsWith(button.id) ? { ...button, ...(call.body as object) } : button,
        );
        return { body: buttons };
      }
      if (call.method === "DELETE" && call.path.startsWith("/buttons/")) {
        buttons = buttons.filter((button) => !call.path.endsWith(button.id));
        return { status: 204 };
      }
      return undefined;
    },
  });
}
const section = async () => within(await screen.findByRole("region", { name: "Buttons" }));

describe("the steps of a button in words (E4)", () => {
  const t = i18n.getFixedT("de");
  const names = {
    person: (id: string) => (id === max.id ? max.name : null),
    label: (id: string) => (id === urgent.id ? urgent.name : null),
    column: (id: string) => (id === ID(5) ? "Erledigt" : null),
  };
  it("says each kind, and what is gone", () => {
    expect(
      [
        { kind: "ASSIGN", userId: max.id },
        { kind: "ASSIGN", userId: ID(99) },
        { kind: "ADD_LABEL", labelId: urgent.id },
        { kind: "REMOVE_LABEL", labelId: ID(99) },
        { kind: "SET_PRIORITY", priority: "HIGH" },
        { kind: "MOVE_TO_COLUMN", columnId: ID(5) },
        { kind: "MOVE_TO_COLUMN", columnId: ID(99) },
        { kind: "SET_DUE", days: 0 },
        { kind: "SET_DUE", days: 1 },
        { kind: "SET_DUE", days: 14 },
        { kind: "CHECK_OFF" },
        { kind: "COMMENT", body: "Bitte  den Vertrag\nprüfen und dann an die Buchhaltung geben." },
      ].map((step) => describeStep(t, step as Parameters<typeof describeStep>[1], names)),
    ).toEqual([
      "Max Steiner zuweisen",
      "Eine Person ohne Zugriff zuweisen",
      "Label „Dringend“ setzen",
      "Ein gelöschtes Label entfernen",
      "Priorität Hoch",
      "In „Erledigt“ legen",
      "In eine gelöschte Spalte legen",
      "Heute fällig",
      "Morgen fällig",
      "In 14 Tagen fällig",
      "Abhaken",
      "Kommentar „Bitte den Vertrag prüfen und dann an di…“",
    ]);
  });

  it("turns a draft into a step, and says what is missing", () => {
    expect(actionOf({ kind: "SET_DUE", value: "3" })).toEqual({
      action: { kind: "SET_DUE", days: 3 },
    });
    expect(actionOf({ kind: "SET_DUE", value: "366" })).toEqual({ problem: "days" });
    expect(actionOf({ kind: "SET_DUE", value: "1.5" })).toEqual({ problem: "days" });
    expect(actionOf({ kind: "SET_DUE", value: "" })).toEqual({ problem: "missing" });
    expect(actionOf({ kind: "ASSIGN", value: "" })).toEqual({ problem: "missing" });
    expect(actionOf({ kind: "COMMENT", value: "  " })).toEqual({ problem: "missing" });
    expect(actionOf({ kind: "CHECK_OFF", value: "" })).toEqual({
      action: { kind: "CHECK_OFF" },
    });
    for (const step of [...report.steps, ...handOver.steps]) {
      expect(actionOf(draftOf(step))).toEqual({ action: step });
    }
  });
});

describe("buttons in the settings of a project (E4)", () => {
  it("starts empty and makes a button with steps, saying what a step still needs", async () => {
    const user = userEvent.setup();
    const { calls } = buttonsApi([]);
    renderApp(`/projects/${project.id}/settings`);
    const buttons = await section();
    expect(await buttons.findByRole("heading", { name: "Noch keine Buttons" })).toBeVisible();
    await user.click(buttons.getByRole("button", { name: "Button anlegen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Button anlegen" }));
    await user.type(dialog.getByRole("textbox", { name: "Name" }), "An Max");
    // The first step is there; without a person it says so at the step.
    await user.click(dialog.getByRole("button", { name: "Anlegen" }));
    expect(dialog.getByText("Dieser Schritt braucht noch eine Angabe.")).toBeVisible();
    await waitFor(() => {
      expect(dialog.getByRole("combobox", { name: "Person für Schritt 1" })).toHaveFocus();
    });
    await choose(
      user,
      dialog.getByRole("combobox", { name: "Person für Schritt 1" }),
      "Max Steiner",
    );

    await user.click(dialog.getByRole("button", { name: "Schritt hinzufügen" }));
    const second = dialog.getByRole("combobox", { name: "Aktion von Schritt 2" });
    await waitFor(() => {
      expect(second).toHaveFocus();
    });
    await choose(user, second, "Fälligkeit setzen");
    const days = dialog.getByRole("spinbutton", { name: "Fällig in Tagen" });
    await user.clear(days);
    await user.type(days, "3");

    await user.click(dialog.getByRole("button", { name: "Schritt hinzufügen" }));
    await choose(user, dialog.getByRole("combobox", { name: "Aktion von Schritt 3" }), "Abhaken");
    // A step goes again with its X.
    await user.click(dialog.getByRole("button", { name: "Schritt 3 entfernen" }));
    expect(dialog.queryByRole("combobox", { name: "Aktion von Schritt 3" })).toBeNull();

    await user.click(dialog.getByRole("button", { name: "Anlegen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([
      {
        name: "An Max",
        steps: [
          { kind: "ASSIGN", userId: max.id },
          { kind: "SET_DUE", days: 3 },
        ],
      },
    ]);
    const row = within(buttons.getByRole("list", { name: "Buttons" })).getByRole("listitem");
    expect(row).toHaveTextContent("An Max");
    expect(row).toHaveTextContent("Max Steiner zuweisen · In 3 Tagen fällig");
  });

  it("changes, orders and deletes a button from the menu of its row", async () => {
    const user = userEvent.setup();
    const { calls } = buttonsApi([report, handOver]);
    renderApp(`/projects/${project.id}/settings`);
    const buttons = await section();
    expect(
      await buttons.findByText("Abhaken · Kommentar „Ist erledigt, bitte prüfen.“"),
    ).toBeVisible();

    await user.click(buttons.getByRole("button", { name: "Menü für An Max" }));
    await user.click(await screen.findByRole("menuitem", { name: "Nach oben" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([
        { ids: [handOver.id, report.id] },
      ]);
    });

    await user.click(buttons.getByRole("button", { name: "Menü für Erledigt melden" }));
    await user.click(await screen.findByRole("menuitem", { name: "Bearbeiten" }));
    const dialog = within(
      await screen.findByRole("dialog", { name: "„Erledigt melden“ bearbeiten" }),
    );
    expect(dialog.getByRole("textbox", { name: "Kommentar für Schritt 2" })).toHaveValue(
      "Ist erledigt, bitte prüfen.",
    );
    await choose(
      user,
      dialog.getByRole("combobox", { name: "Aktion von Schritt 2" }),
      "Label setzen",
    );
    await choose(user, dialog.getByRole("combobox", { name: "Label für Schritt 2" }), "Dringend");
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
        {
          name: "Erledigt melden",
          steps: [{ kind: "CHECK_OFF" }, { kind: "ADD_LABEL", labelId: urgent.id }],
        },
      ]);
    });
    expect(await buttons.findByText("Abhaken · Label „Dringend“ setzen")).toBeVisible();

    await user.click(buttons.getByRole("button", { name: "Menü für Erledigt melden" }));
    await user.click(await screen.findByRole("menuitem", { name: "Löschen" }));
    const ask = await screen.findByRole("alertdialog", { name: "„Erledigt melden“ löschen?" });
    expect(ask).toHaveTextContent("Der Verlauf der Aufgaben behält, was der Button getan hat.");
    await user.click(within(ask).getByRole("button", { name: "Löschen" }));
    await waitFor(() => {
      expect(
        calls.some((call) => call.method === "DELETE" && call.path === `/buttons/${report.id}`),
      ).toBe(true);
    });
  });

  it("shows readers the buttons without anything to change", async () => {
    buttonsApi([report, handOver], "READ");
    renderApp(`/projects/${project.id}/settings`);
    const buttons = await section();
    await buttons.findByText("Max Steiner zuweisen · In 3 Tagen fällig");
    expect(buttons.queryByRole("button", { name: "Button anlegen" })).toBeNull();
    expect(buttons.queryByRole("button", { name: /^Menü für/ })).toBeNull();
  });
});
