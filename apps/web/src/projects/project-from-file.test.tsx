import type { ImportPreview, ProjectDetails, ProjectInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const made: ProjectDetails = {
  id: ID(5),
  name: "Website-Relaunch",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  shares: [],
};

const preview: ImportPreview = {
  source: "planner",
  name: "Website-Relaunch",
  columns: ["Planung", "Umsetzung"],
  counts: { tasks: 12, done: 3, subtasks: 5, comments: 0, links: 1 },
  labels: { reused: ["Kunde"], created: ["Dringend"] },
  people: { assigned: ["Anna Kern"], noAccess: ["Max Steiner"], unknown: ["Lea Wolf"] },
  notes: [
    { code: "RECURRENCE_DROPPED", count: 2 },
    { code: "TEXT_SHORTENED", count: 1 },
  ],
};

function importApi(
  answer: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  return mockApi({
    handler: (call) => {
      const custom = answer(call);
      if (custom) return custom;
      if (call.method === "POST" && call.path.startsWith("/import/preview?")) {
        const team = new URLSearchParams(call.path.split("?")[1]).get("visibility") === "TEAM";
        // In a team project the colleague can be responsible.
        return {
          body: team
            ? {
                ...preview,
                people: { ...preview.people, assigned: ["Anna Kern", "Max Steiner"], noAccess: [] },
              }
            : preview,
        };
      }
      if (call.method === "POST" && call.path.startsWith("/import?")) {
        return { status: 201, body: made satisfies ProjectInfo };
      }
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [made] };
        if (call.path === `/projects/${made.id}`) return { body: made };
      }
      return undefined;
    },
  });
}

const xlsx = () =>
  new File(["PK"], "Website-Relaunch.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

async function openFileWay(user: ReturnType<typeof userEvent.setup>) {
  renderApp("/projects/new");
  await user.click(await screen.findByRole("radio", { name: "Aus Datei" }));
  return screen.getByLabelText("Datei wählen");
}

const query = (call: MockCall | undefined) =>
  Object.fromEntries(new URLSearchParams(call?.path.split("?")[1]));

describe('"Aus Datei" on the page Neues Projekt (F3)', () => {
  it("shows what the file would bring, then creates the project from it", async () => {
    const user = userEvent.setup();
    const { calls } = importApi();
    const input = await openFileWay(user);
    expect(screen.getByText("Höchstens 10 MB. Die Datei wird nicht gespeichert.")).toBeVisible();

    await user.upload(input, xlsx());
    const section = await screen.findByRole("region", { name: "Vorschau" });
    // The focus goes to the preview, so that a screen reader reads it next.
    expect(screen.getByRole("heading", { name: "Vorschau" })).toHaveFocus();
    expect(screen.getByText("Website-Relaunch.xlsx · Planner")).toBeVisible();
    expect(query(calls.find((call) => call.path.startsWith("/import/preview?")))).toEqual({
      source: "planner",
      file: "Website-Relaunch.xlsx",
      visibility: "PRIVATE",
    });
    const view = within(section);
    expect(
      view.getByText("12 Aufgaben · davon 3 erledigt · 5 Unteraufgaben · 1 Link"),
    ).toBeVisible();
    expect(view.getByText("Planung · Umsetzung · Erledigt")).toBeVisible();
    expect(view.getByText("vorhanden: Kunde · neu: Dringend")).toBeVisible();
    expect(
      view.getByText(
        "zuständig: Anna Kern · ohne Zugriff, nicht zuständig: Max Steiner · nicht gefunden: Lea Wolf",
      ),
    ).toBeVisible();
    const notes = view.getByRole("list", { name: "Hinweise" });
    expect(
      within(notes)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "2 wiederkehrende Aufgaben kommen ohne Wiederholung.",
      "1 Text war zu lang und ist mit „…“ gekürzt.",
    ]);

    // The name comes from the file; a team project lets the colleague be responsible.
    const name = screen.getByRole("textbox", { name: "Name des Projekts" });
    expect(name).toHaveValue("Website-Relaunch");
    await user.clear(name);
    await user.type(name, "Relaunch 2027");
    await user.click(screen.getByRole("radio", { name: /^Team/ }));
    expect(
      await view.findByText("zuständig: Anna Kern, Max Steiner · nicht gefunden: Lea Wolf"),
    ).toBeVisible();
    // What the user typed stays.
    expect(name).toHaveValue("Relaunch 2027");

    await user.click(screen.getByRole("button", { name: "Projekt anlegen" }));
    expect(query(calls.find((call) => call.path.startsWith("/import?")))).toEqual({
      source: "planner",
      file: "Website-Relaunch.xlsx",
      visibility: "TEAM",
      name: "Relaunch 2027",
    });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Website-Relaunch" }),
    ).toBeInTheDocument();
  });

  it("says why a file is refused, and takes no other kind of file", async () => {
    // As if the file dialog let any kind of file through.
    const user = userEvent.setup({ applyAccept: false });
    const { calls } = importApi((call) =>
      call.path.startsWith("/import/preview?")
        ? {
            status: 400,
            body: {
              statusCode: 400,
              code: "IMPORT_REFUSED",
              message: "Too many tasks",
              reason: "TOO_MANY_TASKS",
              max: 2000,
            },
          }
        : undefined,
    );
    const input = await openFileWay(user);

    // A file of another kind does not even go to the server.
    await user.upload(input, new File(["a;b"], "Liste.csv", { type: "text/csv" }));
    expect(
      await screen.findByText("Bitte eine .xlsx aus Planner oder eine .json aus Trello wählen."),
    ).toBeVisible();
    expect(calls.some((call) => call.path.startsWith("/import"))).toBe(false);

    await user.upload(input, new File(["{}"], "board.json", { type: "application/json" }));
    expect(
      await screen.findByText("Mehr als 2000 Aufgaben sind auf einmal nicht möglich."),
    ).toBeVisible();
    expect(query(calls.find((call) => call.path.startsWith("/import/preview?")))).toMatchObject({
      source: "trello",
    });
    expect(screen.queryByRole("region", { name: "Vorschau" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Projekt anlegen" })).toBeNull();
  });

  it("is not offered for a list", async () => {
    const user = userEvent.setup();
    importApi();
    renderApp("/projects/new");
    expect(await screen.findByRole("radio", { name: "Aus Datei" })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /^Liste/ }));
    await waitFor(() => {
      expect(screen.queryByRole("radio", { name: "Aus Datei" })).toBeNull();
    });
  });
});
