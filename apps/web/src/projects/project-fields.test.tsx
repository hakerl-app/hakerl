import type { ProjectDetails, ProjectFieldInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// Own fields in the settings of a project (A15): made in a dialog, a choice with its values one
// per line, renamed in the row, ordered and deleted from the menu of the row. The rules:
// apps/api/test/fields.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000003${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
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
const status: ProjectFieldInfo = {
  id: ID(11),
  name: "Status",
  kind: "CHOICE",
  options: [
    { id: ID(21), name: "Offen" },
    { id: ID(22), name: "Zugesagt" },
  ],
  used: 3,
};
const effort: ProjectFieldInfo = {
  id: ID(12),
  name: "Aufwand",
  kind: "NUMBER",
  options: [],
  used: 0,
};

function fieldsApi(start: ProjectFieldInfo[], role: ProjectDetails["role"] = "OWNER") {
  let fields = start;
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [{ ...project, role }] };
        if (call.path === `/projects/${project.id}`) return { body: { ...project, role } };
        if (call.path === `/projects/${project.id}/fields`) return { body: fields };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "POST" && call.path === `/projects/${project.id}/fields`) {
        const body = call.body as {
          name: string;
          kind: ProjectFieldInfo["kind"];
          options?: string[];
        };
        fields = [
          ...fields,
          {
            id: ID(30 + fields.length),
            name: body.name,
            kind: body.kind,
            options: (body.options ?? []).map((name, index) => ({ id: ID(40 + index), name })),
            used: 0,
          },
        ];
        return { status: 201, body: fields };
      }
      if (call.method === "PUT" && call.path === `/projects/${project.id}/fields/order`) {
        const { ids } = call.body as { ids: string[] };
        fields = ids.flatMap((id) => fields.filter((field) => field.id === id));
        return { body: fields };
      }
      if (call.method === "PATCH" && call.path.startsWith("/fields/")) {
        fields = fields.map((field) =>
          call.path.endsWith(field.id) ? { ...field, ...(call.body as object) } : field,
        );
        return { body: fields };
      }
      if (call.method === "DELETE" && call.path.startsWith("/fields/")) {
        fields = fields.filter((field) => !call.path.endsWith(field.id));
        return { status: 204 };
      }
      return undefined;
    },
  });
}
const section = async () => within(await screen.findByRole("region", { name: "Felder" }));

describe("own fields in the settings of a project (A15)", () => {
  it("starts empty, and makes a number and a choice with its values", async () => {
    const user = userEvent.setup();
    const { calls } = fieldsApi([]);
    renderApp(`/projects/${project.id}/settings`);
    const fields = await section();
    expect(await fields.findByRole("heading", { name: "Noch keine Felder" })).toBeVisible();
    await user.click(fields.getByRole("button", { name: "Feld anlegen" }));
    let dialog = await screen.findByRole("dialog", { name: "Feld anlegen" });
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Aufwand");
    await choose(user, within(dialog).getByRole("combobox", { name: "Art" }), "Zahl");
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    await user.click(fields.getByRole("button", { name: "Feld anlegen" }));
    dialog = await screen.findByRole("dialog", { name: "Feld anlegen" });
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Status");
    await choose(user, within(dialog).getByRole("combobox", { name: "Art" }), "Auswahl");
    // Without values: said at the field.
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    expect(within(dialog).getByText("Eine Auswahl braucht mindestens einen Wert.")).toBeVisible();
    await user.type(
      within(dialog).getByRole("textbox", { name: "Werte, je Zeile einer" }),
      "Offen{Enter}Zugesagt{Enter}{Enter}offen",
    );
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([
      { name: "Aufwand", kind: "NUMBER" },
      { name: "Status", kind: "CHOICE", options: ["offen", "Zugesagt"] },
    ]);
    const list = fields.getByRole("list", { name: "Felder" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([
      expect.stringContaining("Zahl"),
      expect.stringContaining("Auswahl: offen, Zugesagt"),
    ]);
  });

  it("orders, changes the values of a choice and deletes, asking with the number of tasks", async () => {
    const user = userEvent.setup();
    const { calls } = fieldsApi([status, effort]);
    renderApp(`/projects/${project.id}/settings`);
    const fields = await section();
    await user.click(await fields.findByRole("button", { name: "Menü für Status" }));
    await user.click(await screen.findByRole("menuitem", { name: "Nach unten" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([
        { ids: [effort.id, status.id] },
      ]);
    });

    await user.click(fields.getByRole("button", { name: "Menü für Status" }));
    await user.click(await screen.findByRole("menuitem", { name: "Werte …" }));
    const values = await screen.findByRole("dialog", { name: "Werte von „Status“" });
    const area = within(values).getByRole("textbox", { name: "Werte, je Zeile einer" });
    expect(area).toHaveValue("Offen\nZugesagt");
    await user.clear(area);
    await user.type(area, "Zugesagt{Enter}Abgelehnt");
    await user.click(within(values).getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
        { options: [{ id: ID(22), name: "Zugesagt" }, { name: "Abgelehnt" }] },
      ]);
    });

    await user.click(fields.getByRole("button", { name: "Menü für Status" }));
    await user.click(await screen.findByRole("menuitem", { name: "Löschen" }));
    const ask = await screen.findByRole("alertdialog", { name: "„Status“ löschen?" });
    expect(ask).toHaveTextContent("3 Aufgaben verlieren ihren Wert in diesem Feld.");
    await user.click(within(ask).getByRole("button", { name: "Löschen" }));
    await waitFor(() => {
      expect(
        calls.some((call) => call.method === "DELETE" && call.path === `/fields/${status.id}`),
      ).toBe(true);
    });
  });

  it("shows readers the fields without anything to change", async () => {
    fieldsApi([status, effort], "READ");
    renderApp(`/projects/${project.id}/settings`);
    const fields = await section();
    await fields.findByText("Auswahl: Offen, Zugesagt");
    expect(fields.queryByRole("button", { name: "Feld anlegen" })).toBeNull();
    expect(fields.queryByRole("button", { name: /^Menü für/ })).toBeNull();
  });
});
