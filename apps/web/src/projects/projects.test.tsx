import type { ProjectDetails, ProjectInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose, offered } from "@/test/select";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const tom = { id: ID(3), name: "Tom Berger", initials: "TB" };

const base: ProjectInfo = {
  id: ID(5),
  name: "Kunden-Onboarding",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
};

function projectApi(
  project: ProjectDetails,
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  return mockApi({
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [project] };
        if (call.path === `/projects/${project.id}`) return { body: project };
        if (call.path === "/directory/users") return { body: [anna, max, tom] };
        if (call.path === "/teams")
          return { body: [{ id: ID(7), name: "Technik", members: [max] }] };
        if (call.path === "/customers?status=ACTIVE") {
          return { body: [{ id: ID(8), name: "ACME Handel", code: "ACME", status: "ACTIVE" }] };
        }
        return undefined;
      }
      return { body: project };
    },
  });
}

describe("projects in the sidebar", () => {
  it("lists the accessible projects; a new one starts from the plus (U9)", async () => {
    const user = userEvent.setup();
    projectApi({ ...base, shares: [] });
    renderApp("/my-day");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    expect(await within(nav).findByRole("link", { name: "Kunden-Onboarding" })).toHaveAttribute(
      "href",
      `/projects/${ID(5)}`,
    );
    expect(within(nav).queryByText("Noch keine Projekte oder Listen.")).not.toBeInTheDocument();
    await user.click(within(nav).getByRole("button", { name: "Neu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Neues Projekt" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Neues Projekt" }),
    ).toBeInTheDocument();
  });
});

describe("new project (D11, C16)", () => {
  it("asks for the visibility when creating and starts with Privat", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi({ ...base, shares: [] }, (call) =>
      call.method === "POST" && call.path === "/projects" ? { status: 201, body: base } : undefined,
    );
    renderApp("/projects/new");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Neues Projekt" }),
    ).toBeInTheDocument();
    const visibility = screen.getByRole("group", { name: "Sichtbarkeit" });
    expect(within(visibility).getByRole("radio", { name: /Privat/ })).toBeChecked();
    expect(within(visibility).getByRole("radio", { name: /^Team/ })).not.toBeChecked();
    // V1: the button is not locked; without a name a click says so at the field.
    await user.click(screen.getByRole("button", { name: "Projekt anlegen" }));
    const name = screen.getByLabelText("Name des Projekts");
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription("Bitte gib einen Namen ein.");
    expect(name).toHaveFocus();
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    await user.type(screen.getByLabelText("Name des Projekts"), "Kunden-Onboarding");
    await user.click(within(visibility).getByRole("radio", { name: /^Team/ }));
    await choose(user, await screen.findByLabelText("Kunde"), "ACME Handel");
    await user.click(screen.getByRole("button", { name: "Projekt anlegen" }));

    expect(calls).toContainEqual({
      method: "POST",
      path: "/projects",
      body: {
        name: "Kunden-Onboarding",
        visibility: "TEAM",
        customerId: ID(8),
        kind: "PROJECT",
        color: null,
      },
    });
    // Afterwards the new project is shown.
    expect(
      await screen.findByRole("heading", { level: 1, name: "Kunden-Onboarding" }),
    ).toBeInTheDocument();
  });
});

describe("settings of a project: sharing (D1, D2, U4)", () => {
  it("lets the owner share with a person and a team, change roles and remove shares", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi({
      ...base,
      shares: [{ type: "user", id: max.id, name: "Max Steiner", role: "READ" }],
    });
    renderApp(`/projects/${ID(5)}/settings`);

    // The settings of the project: its own page, named after it (U4).
    expect(
      await screen.findByRole("heading", { level: 1, name: "Einstellungen" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "Zurück zu Kunden-Onboarding" }),
    ).toHaveAttribute("href", `/projects/${ID(5)}`);
    await waitFor(() => {
      expect(document.title).toBe("Einstellungen – Kunden-Onboarding – Hakerl");
    });
    const puts = () => calls.filter((call) => call.method === "PUT").map((call) => call.body);

    await choose(user, screen.getByRole("combobox", { name: "Rolle von Max Steiner" }), "EDIT");
    expect(puts().at(-1)).toEqual({ users: [{ userId: max.id, role: "EDIT" }], teams: [] });

    // Only people without a share (and not the owner) are offered.
    const person = screen.getByLabelText("Person");
    expect(person).toHaveTextContent("Bitte wählen");
    expect(await offered(user, person)).toEqual(["Tom Berger"]);
    await choose(user, person, "Tom Berger");
    await user.click(
      within(screen.getByRole("group", { name: "Person hinzufügen" })).getByRole("button", {
        name: "Hinzufügen",
      }),
    );
    expect(puts().at(-1)).toEqual({
      users: [
        { userId: max.id, role: "READ" },
        { userId: tom.id, role: "EDIT" },
      ],
      teams: [],
    });

    await choose(user, screen.getByRole("combobox", { name: "Team" }), "Technik");
    await user.click(
      within(screen.getByRole("group", { name: "Team hinzufügen" })).getByRole("button", {
        name: "Hinzufügen",
      }),
    );
    expect(puts().at(-1)).toEqual({
      users: [{ userId: max.id, role: "READ" }],
      teams: [{ teamId: ID(7), role: "EDIT" }],
    });

    await user.click(screen.getByRole("button", { name: "Entfernen: Max Steiner" }));
    expect(puts().at(-1)).toEqual({ users: [], teams: [] });
  });

  it("lets the owner change visibility, default role and hand the project over", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi({ ...base, visibility: "TEAM", shares: [] });
    renderApp(`/projects/${ID(5)}/settings`);

    await choose(user, await screen.findByLabelText("Rolle für alle Benutzer"), "READ");
    await user.click(screen.getByRole("radio", { name: "Privat" }));
    await choose(user, screen.getByLabelText("Neuer Besitzer"), "Max Steiner");
    await user.click(screen.getByRole("button", { name: "Übergeben" }));

    const sent = calls.filter((call) => call.method !== "GET");
    expect(sent).toEqual([
      { method: "PATCH", path: `/projects/${ID(5)}`, body: { defaultRole: "READ" } },
      { method: "PATCH", path: `/projects/${ID(5)}`, body: { visibility: "PRIVATE" } },
      { method: "POST", path: `/projects/${ID(5)}/owner`, body: { userId: max.id } },
    ]);
  });

  it("saves the name when the field is left or with Enter; there is no button for it (V11)", async () => {
    const user = userEvent.setup();
    let stored: ProjectDetails = { ...base, shares: [] };
    const { calls } = projectApi(stored, (call) => {
      if (call.method === "PATCH") {
        stored = { ...stored, ...(call.body as Partial<ProjectDetails>) };
        return { body: stored };
      }
      if (call.method === "GET" && call.path === `/projects/${ID(5)}`) return { body: stored };
      return undefined;
    });
    renderApp(`/projects/${ID(5)}/settings`);
    const name = await screen.findByLabelText("Name des Projekts");
    expect(name).toHaveValue("Kunden-Onboarding");
    expect(screen.queryByRole("button", { name: /Name speichern/ })).not.toBeInTheDocument();
    const patches = () => calls.filter((call) => call.method === "PATCH").map((call) => call.body);

    // Enter saves, and "Gespeichert" says so for a moment.
    await user.clear(name);
    await user.type(name, "Onboarding neu{Enter}");
    expect(patches()).toEqual([{ name: "Onboarding neu" }]);
    expect(await screen.findByText("Gespeichert")).toBeInTheDocument();
    // Leaving the field saves as well.
    await user.type(name, " 2");
    await user.tab();
    await waitFor(() => {
      expect(patches()).toEqual([{ name: "Onboarding neu" }, { name: "Onboarding neu 2" }]);
    });
    // Nothing changed, or nothing left of the name: nothing is sent, the stored name stands.
    await user.click(name);
    await user.tab();
    await user.clear(name);
    await user.tab();
    await waitFor(() => {
      expect(name).toHaveValue("Onboarding neu 2");
    });
    expect(patches()).toHaveLength(2);
  });

  it("keeps the old name and says why at the field when the name cannot be saved (V11)", async () => {
    const user = userEvent.setup();
    projectApi({ ...base, shares: [] }, (call) =>
      call.method === "PATCH"
        ? { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } }
        : undefined,
    );
    renderApp(`/projects/${ID(5)}/settings`);
    const name = await screen.findByLabelText("Name des Projekts");
    await user.clear(name);
    await user.type(name, "Geht nicht{Enter}");
    await waitFor(() => {
      expect(name).toHaveAccessibleDescription("Dafür fehlt dir die Berechtigung.");
    });
    expect(name).toBeInvalid();
    // The old value stands again, and the message is said once, at the field.
    expect(name).toHaveValue("Kunden-Onboarding");
    expect(screen.getAllByText("Dafür fehlt dir die Berechtigung.")).toHaveLength(1);
  });

  it("names every detail once: „Sichtbarkeit“ stands where it is changed, or where it is read (V17)", async () => {
    projectApi({ ...base, shares: [] });
    const first = renderApp(`/projects/${ID(5)}/settings`);
    // The owner changes it under "Freigabe"; the list of details does not repeat it.
    expect(await screen.findByRole("group", { name: "Sichtbarkeit" })).toBeInTheDocument();
    expect(screen.getAllByText("Sichtbarkeit")).toHaveLength(1);
    // Every label of the page stands once. (A value or a choice may read the same as a
    // label: the role "Besitzer", the visibility "Team".)
    const labels = [...document.querySelectorAll("main dt, main legend, main .field-label")].map(
      (node) => node.textContent,
    );
    expect(labels).toContain("Name des Projekts");
    expect(labels.filter((label, place) => labels.indexOf(label) !== place)).toEqual([]);
    first.unmount();

    // Somebody who cannot change it reads it in the list of details, once.
    projectApi({ ...base, owner: max, role: "READ", shares: [] });
    renderApp(`/projects/${ID(5)}/settings`);
    await screen.findByText("Nur lesen");
    expect(screen.getAllByText("Sichtbarkeit")).toHaveLength(1);
    expect(screen.queryByRole("group", { name: "Sichtbarkeit" })).not.toBeInTheDocument();
  });

  it("shows a member with Bearbeiten the shares but no sharing controls", async () => {
    projectApi({
      ...base,
      owner: max,
      role: "EDIT",
      shares: [{ type: "team", id: ID(7), name: "Technik", role: "EDIT" }],
    });
    renderApp(`/projects/${ID(5)}/settings`);

    expect(await screen.findByText("Nur der Besitzer ändert die Freigabe.")).toBeInTheDocument();
    expect(screen.getByText("Technik")).toBeInTheDocument();
    expect(screen.getByLabelText("Name des Projekts")).toBeInTheDocument();
    for (const name of ["Rolle von Technik", "Person", "Neuer Besitzer"]) {
      expect(screen.queryByLabelText(name)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /Entfernen/ })).not.toBeInTheDocument();
  });

  it("gives a reader no way to change anything", async () => {
    projectApi({ ...base, owner: max, role: "READ", shares: [] });
    renderApp(`/projects/${ID(5)}/settings`);
    expect(await screen.findByText("Nur lesen")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name des Projekts")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Kunde")).not.toBeInTheDocument();
  });

  it("treats the settings of a project without access like a page that does not exist", async () => {
    mockApi({
      handler: (call) =>
        call.path === `/projects/${ID(6)}`
          ? { status: 404, body: { statusCode: 404, code: "NOT_FOUND" } }
          : undefined,
    });
    renderApp(`/projects/${ID(6)}/settings`);
    expect(
      await screen.findByText("Dieses Projekt gibt es nicht, oder du hast keinen Zugriff darauf."),
    ).toBeInTheDocument();
  });

  it("treats a project without access like one that does not exist", async () => {
    mockApi({
      handler: (call) =>
        call.path === `/projects/${ID(6)}`
          ? { status: 404, body: { statusCode: 404, code: "NOT_FOUND" } }
          : undefined,
    });
    renderApp(`/projects/${ID(6)}`);
    expect(
      await screen.findByText("Dieses Projekt gibt es nicht, oder du hast keinen Zugriff darauf."),
    ).toBeInTheDocument();
  });

  it("keeps an archived customer selected but does not offer it anew", async () => {
    const user = userEvent.setup();
    projectApi({
      ...base,
      customer: { id: ID(9), name: "Alt & Söhne", code: "ALT", status: "ARCHIVED" },
      shares: [],
    });
    renderApp(`/projects/${ID(5)}/settings`);
    const customer = await screen.findByLabelText("Kunde");
    expect(customer).toHaveTextContent("Alt & Söhne (Archiviert)");
    expect(await offered(user, customer, "ACME Handel")).toEqual([
      "Kein Kunde",
      "Alt & Söhne (Archiviert)",
      "ACME Handel",
    ]);
  });
});

describe("Einstellungen → Projekte (admins: hand over projects of blocked owners)", () => {
  it("shows name and owner only and hands the project to the chosen person", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      me: { ...TEST_USER, role: "ADMIN" },
      handler: (call) => {
        if (call.path === "/admin/projects/ownerless") {
          return { body: [{ id: ID(5), name: "Geheim", owner: tom }] };
        }
        if (call.path === "/directory/users") return { body: [anna, max] };
        if (call.method === "POST") return { body: { id: ID(5), name: "Geheim", owner: max } };
        return undefined;
      },
    });
    renderApp("/settings/projects");

    expect(await screen.findByText("Geheim")).toBeInTheDocument();
    expect(screen.getByText("Besitzer: Tom Berger")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Übergeben: Geheim" });
    expect(button).toBeDisabled();
    await choose(
      user,
      await screen.findByRole("combobox", { name: "Neuer Besitzer für Geheim" }),
      "Max Steiner",
    );
    await user.click(button);
    expect(calls).toContainEqual({
      method: "POST",
      path: `/admin/projects/${ID(5)}/owner`,
      body: { userId: max.id },
    });
  });
});

describe("settings of a project: the Teams channel (D10)", () => {
  const WEBHOOK = "https://prod-1.westeurope.logic.azure.com/workflows/abc/invoke?sig=x1234";
  /** The server of the channel: PUT stores, DELETE removes, the address never comes back. */
  function teamsApi(role: "OWNER" | "EDIT" | "READ", configured = false) {
    let info = configured
      ? { configured: true, hint: "1234", setAt: "2026-11-20T08:00:00.000Z" }
      : { configured: false, hint: null, setAt: null };
    return projectApi({ ...base, role, shares: [] }, (call) => {
      if (
        call.path !== `/projects/${ID(5)}/teams` &&
        call.path !== `/projects/${ID(5)}/teams/test`
      ) {
        return undefined;
      }
      if (call.path.endsWith("/test")) return { body: { sent: true } };
      if (call.method === "PUT") {
        info = { configured: true, hint: "1234", setAt: "2026-11-29T08:00:00.000Z" };
      }
      if (call.method === "DELETE") info = { configured: false, hint: null, setAt: null };
      return { body: info };
    });
  }

  it("lets the owner store an address with Enter, test and remove it", async () => {
    const user = userEvent.setup();
    const { calls } = teamsApi("OWNER");
    renderApp(`/projects/${ID(5)}/settings`);
    const section = await screen.findByRole("region", { name: "Teams-Kanal" });
    expect(await within(section).findByText("Kein Teams-Kanal eingerichtet.")).toBeInTheDocument();
    expect(section).toHaveTextContent("Alle im Kanal sehen Titel, Projekt und Fälligkeit.");
    const field = within(section).getByRole("textbox", { name: "Adresse des Teams-Workflows" });
    await user.type(field, "https://boese.example/x{Enter}");
    expect(field).toHaveAccessibleDescription(/logic\.azure\.com/);
    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
    await user.clear(field);
    await user.type(field, `${WEBHOOK}{Enter}`);
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: `/projects/${ID(5)}/teams`,
        body: { url: WEBHOOK },
      });
    });
    expect(await within(section).findByText(/endet auf …1234/)).toBeInTheDocument();
    // The field is empty again: the address is not shown.
    expect(
      within(section).getByRole("textbox", { name: "Neue Adresse des Teams-Workflows" }),
    ).toHaveValue("");
    await user.click(within(section).getByRole("button", { name: "Test-Nachricht senden" }));
    expect(
      await within(section).findByText(/Die Test-Nachricht ist unterwegs/),
    ).toBeInTheDocument();
    await user.click(within(section).getByRole("button", { name: "Teams-Kanal entfernen" }));
    await user.click(within(section).getByRole("button", { name: "Wirklich entfernen" }));
    expect(await within(section).findByText("Kein Teams-Kanal eingerichtet.")).toBeInTheDocument();
  });

  it("shows who may edit only whether there is a channel, and hides it from who reads", async () => {
    teamsApi("EDIT", true);
    const first = renderApp(`/projects/${ID(5)}/settings`);
    const section = await screen.findByRole("region", { name: "Teams-Kanal" });
    expect(
      await within(section).findByText("Ein Teams-Kanal ist eingerichtet."),
    ).toBeInTheDocument();
    expect(within(section).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
    first.unmount();

    teamsApi("READ", true);
    renderApp(`/projects/${ID(5)}/settings`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Einstellungen" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Teams-Kanal" })).not.toBeInTheDocument();
  });
});
