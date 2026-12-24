import type { AdminUser, CustomerInfo, SessionInfo, TeamInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

const ADMIN = { ...TEST_USER, role: "ADMIN" } as const;
const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;

const adminUsers: AdminUser[] = [
  {
    id: TEST_USER.id,
    email: "anna@example.com",
    name: "Anna Kern",
    initials: "AK",
    role: "ADMIN",
    disabled: false,
    mustChangePassword: false,
    lockedUntil: null,
    twoFactor: false,
    microsoft: false,
    createdAt: "2026-11-25T10:00:00.000Z",
  },
  {
    id: ID(2),
    email: "max@example.com",
    name: "Max Steiner",
    initials: "MS",
    role: "MEMBER",
    disabled: false,
    mustChangePassword: true,
    lockedUntil: null,
    twoFactor: false,
    microsoft: false,
    createdAt: "2026-11-25T10:00:00.000Z",
  },
  {
    id: ID(3),
    email: "tom@example.com",
    name: "Tom Berger",
    initials: "TB",
    role: "MEMBER",
    disabled: true,
    mustChangePassword: false,
    lockedUntil: null,
    twoFactor: false,
    microsoft: false,
    createdAt: "2026-11-25T10:00:00.000Z",
  },
];

/** Answers the list routes; everything else is recorded and answered with the given body. */
function adminApi(
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  const teams: TeamInfo[] = [
    { id: ID(7), name: "Technik", members: [{ id: ID(2), name: "Max Steiner", initials: "MS" }] },
  ];
  const customers: CustomerInfo[] = [
    { id: ID(8), name: "ACME Handel", code: "ACME", status: "ACTIVE" },
    { id: ID(9), name: "Alt & Söhne", code: "ALT", status: "ARCHIVED" },
  ];
  return mockApi({
    me: ADMIN,
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      if (call.method === "GET" && call.path === "/users") return { body: adminUsers };
      if (call.method === "GET" && call.path === "/teams") return { body: teams };
      if (call.method === "GET" && call.path === "/customers") return { body: customers };
      if (call.method !== "GET") return { body: {} };
      return undefined;
    },
  });
}

describe("the settings as a whole (V38)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const asPhone = () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("width <"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  };

  it("names the page „Einstellungen“, the section below it, and the tab after the section", async () => {
    const { router } = renderApp("/settings");
    // In a wide window the first section opens by itself.
    expect(
      await screen.findByRole("heading", { level: 1, name: "Einstellungen" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { level: 2, name: "Darstellung" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/settings/appearance");
    await waitFor(() => {
      expect(document.title).toBe("Darstellung – Hakerl");
    });
  });

  it("groups the sections: „Persönlich“ for everybody, „Verwaltung“ for admins", async () => {
    adminApi();
    renderApp("/settings/profile");
    const sections = await screen.findByRole("navigation", { name: "Bereiche" });
    expect(
      within(sections)
        .getAllByRole("list")
        .map((list) => [list.getAttribute("aria-label"), within(list).getAllByRole("link").length]),
    ).toEqual([
      ["Persönlich", 7],
      ["Verwaltung", 9],
    ]);
  });

  it("shows a member no group „Verwaltung“", async () => {
    renderApp("/settings/profile");
    const sections = await screen.findByRole("navigation", { name: "Bereiche" });
    expect(
      within(sections)
        .getAllByRole("list")
        .map((list) => list.getAttribute("aria-label")),
    ).toEqual(["Persönlich"]);
    expect(within(sections).queryByText("Verwaltung")).not.toBeInTheDocument();
  });

  it("is a list first on a phone; a section opens with one tap and leads back with „Einstellungen“", async () => {
    asPhone();
    const user = userEvent.setup();
    adminApi();
    const { router } = renderApp("/settings");
    // The list of sections, in two groups, and nothing else: no section is open.
    const sections = await screen.findByRole("navigation", { name: "Bereiche" });
    expect(router.state.location.pathname).toBe("/settings");
    expect(
      within(screen.getByRole("main")).queryByRole("heading", { level: 2 }),
    ).not.toBeInTheDocument();
    expect(within(sections).getAllByRole("link")).toHaveLength(16);

    // One tap opens a section; the list is gone, the way back stands above the section.
    await user.click(within(sections).getByRole("link", { name: "Benutzer" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Benutzer" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Bereiche" })).not.toBeInTheDocument();
    // (The menus of the app have a link "Einstellungen" too; this one stands in the page.)
    const back = within(screen.getByRole("main")).getByRole("link", { name: "Einstellungen" });
    expect(back).toHaveAttribute("href", "/settings");

    // The tapped link is gone with the list: the focus waits on the way back (review of step 4).
    await waitFor(() => {
      expect(back).toHaveFocus();
    });

    // Back at the list, every other section is one more tap away; the focus is on the section
    // the user came from.
    await user.click(back);
    const again = await screen.findByRole("navigation", { name: "Bereiche" });
    await waitFor(() => {
      expect(within(again).getByRole("link", { name: "Benutzer" })).toHaveFocus();
    });
    await user.click(within(again).getByRole("link", { name: "Profil" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Profil" })).toBeInTheDocument();
  });
});

describe("settings menu (J5)", () => {
  it("shows a member only the personal sections", async () => {
    renderApp("/settings");
    const sections = await screen.findByRole("navigation", { name: "Bereiche" });
    expect(
      within(sections)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Darstellung",
      "Arbeitsweise",
      "Vorlagen",
      "Profil",
      "Benachrichtigungen",
      "Sicherheit",
      "Export",
    ]);
  });

  it("shows an admin the administration as well", async () => {
    adminApi();
    renderApp("/settings");
    const sections = await screen.findByRole("navigation", { name: "Bereiche" });
    expect(
      within(sections)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Darstellung",
      "Arbeitsweise",
      "Vorlagen",
      "Profil",
      "Benachrichtigungen",
      "Sicherheit",
      "Export",
      "Benutzer",
      "Anmeldung",
      "Teams",
      "Kunden",
      "Labels",
      "KI",
      "Projekte",
      "System",
      "Protokoll",
    ]);
  });

  it.each([
    "/settings/users",
    "/settings/teams",
    "/settings/customers",
    "/settings/labels",
    "/settings/projects",
    "/settings/system",
    "/settings/audit",
  ])("%s does not exist for a member, and nothing is requested", async (path) => {
    const { calls } = mockApi();
    renderApp(path);
    expect(await screen.findByText("Diese Seite gibt es nicht.")).toBeInTheDocument();
    // Only the requests of the shell itself: the user and whether a second factor has to
    // be set up first, for the sidebar the folders, the favorites, the saved filters, the
    // project list and the counters of the views, the counter of the bell, and the inbox,
    // which the bar of the phone needs to know its own pages.
    // What the shell asks on every page; "/ai/status" for the menu of the user (K16).
    expect(calls.map((call) => call.path).sort()).toEqual([
      "/ai/status",
      "/auth/me",
      "/auth/two-factor",
      "/favorites",
      "/folders",
      "/inbox",
      "/notifications/count",
      "/projects",
      "/saved-filters",
      "/views/counts",
      // The settings ask whether webhooks are allowed, for "Schnittstellen" (F5): yes or no.
      "/webhooks/status",
    ]);
  });
});

describe("Profil", () => {
  it("saves name, initials and time zone", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi();
    renderApp("/settings/profile");

    const name = await screen.findByLabelText("Name");
    expect(name).toHaveValue("Anna Kern");
    expect(screen.getByLabelText("E-Mail-Adresse")).toHaveAttribute("readonly");
    await user.clear(name);
    await user.type(name, "Anna Kern-Huber");
    await user.clear(screen.getByLabelText("Kürzel"));
    await user.type(screen.getByLabelText("Kürzel"), "AKH");
    await choose(user, screen.getByLabelText("Zeitzone"), "Europe/Berlin");
    await user.click(screen.getByRole("button", { name: "Speichern" }));

    expect(await screen.findByText("Gespeichert.")).toBeInTheDocument();
    expect(calls).toContainEqual({
      method: "PATCH",
      path: "/profile",
      body: { name: "Anna Kern-Huber", initials: "AKH", timezone: "Europe/Berlin" },
    });
  });

  it("offers the password change with the current password", async () => {
    renderApp("/settings/profile");
    expect(await screen.findByLabelText("Aktuelles Passwort")).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Passwort speichern" })).toBeInTheDocument();
  });
});

describe("Sicherheit", () => {
  const sessions: SessionInfo[] = [
    {
      id: ID(4),
      createdAt: "2026-11-20T08:00:00.000Z",
      lastUsedAt: "2026-11-25T09:30:00.000Z",
      ip: "10.0.0.5",
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/150.0",
      current: true,
    },
    {
      id: ID(5),
      createdAt: "2026-11-10T08:00:00.000Z",
      lastUsedAt: "2026-11-24T18:00:00.000Z",
      ip: null,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0) AppleWebKit/605.1.15 Version/19.0 Mobile Safari/604.1",
      current: false,
    },
  ];

  it("lists the sessions and ends another one, never the current one", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      handler: (call) => {
        if (call.path === "/auth/sessions") return { body: sessions };
        if (call.method === "DELETE") return { status: 204 };
        return undefined;
      },
    });
    renderApp("/settings/security");

    expect(await screen.findByText("Firefox, Windows")).toBeInTheDocument();
    expect(screen.getByText("Diese Sitzung")).toBeInTheDocument();
    expect(screen.getByText(/Adresse: 10\.0\.0\.5/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Sitzung beenden/ })).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Sitzung beenden: Safari, iOS" }));
    expect(calls).toContainEqual({
      method: "DELETE",
      path: `/auth/sessions/${ID(5)}`,
      body: undefined,
    });
  });
});

/** Opens the menu of a row and chooses an entry. */
async function pick(user: ReturnType<typeof userEvent.setup>, menu: string, entry: string) {
  await user.click(await screen.findByRole("button", { name: menu }));
  await user.click(await screen.findByRole("menuitem", { name: entry }));
}

describe("Benutzer (I1)", () => {
  it("shows the list first, with the state as text, and protects the own account (V12, V26)", async () => {
    const user = userEvent.setup();
    adminApi();
    renderApp("/settings/users");

    expect(await screen.findByRole("heading", { level: 2, name: "Benutzer" })).toBeInTheDocument();
    expect(await screen.findByText("3 Benutzer, 1 gesperrt")).toBeInTheDocument();
    // No form is open on the page: creating happens in a dialog.
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    // The page shows users only: the rule for the sign-in has its own page (V26).
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "Benutzer" })).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getAllByRole("button")[0]?.textContent)).toEqual([
      "Anna Kern(du)",
      "Max Steiner",
      "Tom Berger",
    ]);
    expect(within(rows[1]!).getByText("Vorläufiges Passwort")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Gesperrt")).toBeInTheDocument();
    // What is as it should be carries no mark.
    expect(screen.queryByText("Aktiv")).not.toBeInTheDocument();
    // The own account cannot be blocked or demoted.
    expect(screen.getByRole("combobox", { name: "Rolle von Anna Kern" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Menü für Anna Kern" }));
    expect(await screen.findByRole("menuitem", { name: "Sperren" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");
    // Rare things stand in the menu of the row; for a blocked account it offers "Entsperren".
    await user.click(screen.getByRole("button", { name: "Menü für Tom Berger" }));
    expect((await screen.findAllByRole("menuitem")).map((entry) => entry.textContent)).toEqual([
      "Passwort zurücksetzen",
      "Entsperren",
      "Endgültig löschen",
    ]);
  });

  it("opens a dialog to create a user; an empty form says at the fields what is missing (V12, V1)", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi(() => undefined);
    renderApp("/settings/users");
    const open = await screen.findByRole("button", { name: "Benutzer anlegen" });
    await user.click(open);
    const dialog = await screen.findByRole("dialog", { name: "Benutzer anlegen" });
    const name = within(dialog).getByLabelText("Name");
    expect(name).toHaveFocus();
    const submit = within(dialog).getByRole("button", { name: "Benutzer anlegen" });
    expect(submit).toBeEnabled();

    await user.click(submit);
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription("Bitte gib einen Namen ein.");
    expect(name).toHaveFocus();
    expect(within(dialog).getByLabelText("E-Mail-Adresse")).toHaveAccessibleDescription(
      "Bitte gib eine E-Mail-Adresse ein.",
    );
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    // "Abbrechen" closes the dialog and gives the focus back to the button.
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(open).toHaveFocus();
  });

  it("creates a user and shows the temporary password once, to copy (V12, V15)", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi((call) =>
      call.method === "POST" && call.path === "/users"
        ? {
            status: 201,
            body: {
              user: { ...adminUsers[1], name: "Nora Neu" },
              temporaryPassword: "Vorlaeufig2345678901",
              mail: "sent",
            },
          }
        : undefined,
    );
    renderApp("/settings/users");

    await user.click(await screen.findByRole("button", { name: "Benutzer anlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "Benutzer anlegen" });
    await user.type(within(dialog).getByLabelText("Name"), "Nora Neu");
    await user.type(within(dialog).getByLabelText("E-Mail-Adresse"), "nora@example.com");
    await user.click(within(dialog).getByRole("radio", { name: "Admin" }));
    await user.click(within(dialog).getByRole("button", { name: "Benutzer anlegen" }));

    expect(calls).toContainEqual({
      method: "POST",
      path: "/users",
      body: { email: "nora@example.com", name: "Nora Neu", role: "ADMIN", language: "de" },
    });
    // The form is gone; the password stands in a dialog of its own, with "Kopieren".
    const handover = await screen.findByRole("dialog", {
      name: "Vorläufiges Passwort für Nora Neu",
    });
    expect(screen.queryByRole("dialog", { name: "Benutzer anlegen" })).not.toBeInTheDocument();
    expect(handover).toHaveTextContent("Vorlaeufig2345678901");
    // Whether the new user has it by e-mail already (I1).
    expect(handover).toHaveTextContent(/per E-Mail an .+@.+ unterwegs/);
    const copy = within(handover).getByRole("button", { name: "Kopieren: Passwort" });
    await user.click(copy);
    expect(await navigator.clipboard.readText()).toBe("Vorlaeufig2345678901");
    await waitFor(() => {
      expect(copy).toHaveAccessibleName("Kopiert: Passwort");
    });
    // The button below and the X at the top right (V73).
    const [close] = within(handover).getAllByRole("button", { name: "Schließen" });
    await user.click(close!);
    await waitFor(() => {
      expect(screen.queryByText("Vorlaeufig2345678901")).not.toBeInTheDocument();
    });
    // The next dialog starts empty.
    await user.click(screen.getByRole("button", { name: "Benutzer anlegen" }));
    expect(
      within(await screen.findByRole("dialog", { name: "Benutzer anlegen" })).getByLabelText(
        "Name",
      ),
    ).toHaveValue("");
  });

  it("renames a user right in the row: Enter saves, Escape gives up (V12)", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi();
    renderApp("/settings/users");
    const name = await screen.findByRole("button", { name: "Name ändern: Max Steiner" });
    await user.click(name);
    const field = screen.getByRole("textbox", { name: "Name von Max Steiner" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("Max Steiner");
    // The whole name is marked: typing replaces it.
    await user.keyboard("Max Steiner-Huber{Enter}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/users/${ID(2)}`,
      body: { name: "Max Steiner-Huber" },
    });
    await waitFor(() => {
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    });
    // Escape gives the change up: nothing more is sent, and the focus is back on the name.
    const again = screen.getByRole("button", { name: /^Name ändern: Max/ });
    await waitFor(() => {
      expect(again).toHaveFocus();
    });
    await user.click(again);
    await user.keyboard("Ganz anders{Escape}");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
  });

  it("blocks after a question, changes the role at once and resets the password from the menu", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi((call) =>
      call.path.endsWith("/reset-password")
        ? {
            body: {
              user: adminUsers[1],
              temporaryPassword: "Zurueckgesetzt234567",
              mail: "failed",
            },
          }
        : undefined,
    );
    renderApp("/settings/users");

    // Blocking an account is final enough to ask (V52): "Abbrechen" has the focus.
    await pick(user, "Menü für Max Steiner", "Sperren");
    const question = await screen.findByRole("alertdialog", {
      name: "Konto von Max Steiner sperren?",
    });
    expect(within(question).getByRole("button", { name: "Abbrechen" })).toHaveFocus();
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    await user.click(within(question).getByRole("button", { name: "Sperren" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/users/${ID(2)}`,
      body: { disabled: true },
    });
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    // Unblocking needs no question.
    await pick(user, "Menü für Tom Berger", "Entsperren");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/users/${ID(3)}`,
      body: { disabled: false },
    });

    await choose(user, screen.getByRole("combobox", { name: "Rolle von Max Steiner" }), "ADMIN");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/users/${ID(2)}`,
      body: { role: "ADMIN" },
    });

    await pick(user, "Menü für Max Steiner", "Passwort zurücksetzen");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/users/${ID(2)}/reset-password`,
      body: undefined,
    });
    const handover = await screen.findByRole("dialog", {
      name: "Vorläufiges Passwort für Max Steiner",
    });
    expect(handover).toHaveTextContent("Zurueckgesetzt234567");
  });

  it("deletes a blocked account for good once its name is typed (I6)", async () => {
    const user = userEvent.setup();
    let refuse = true;
    const { calls } = adminApi((call) => {
      if (call.method !== "POST" || call.path !== `/users/${ID(3)}/delete`) return undefined;
      if (!refuse) return { status: 204 };
      refuse = false;
      return {
        status: 409,
        body: {
          statusCode: 409,
          code: "USER_HAS_SHARED_PROJECTS",
          message: "Shared projects need a new owner first",
          projects: [{ id: ID(5), name: "Kunden-Onboarding" }],
        },
      };
    });
    const deletions = () => calls.filter((call) => call.path.endsWith("/delete"));
    renderApp("/settings/users");

    // Only a blocked account can be deleted.
    await user.click(await screen.findByRole("button", { name: "Menü für Max Steiner" }));
    expect(await screen.findByRole("menuitem", { name: "Sperren" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Endgültig löschen" })).toBeNull();
    await user.keyboard("{Escape}");

    await pick(user, "Menü für Tom Berger", "Endgültig löschen");
    const dialog = await screen.findByRole("dialog", { name: "„Tom Berger“ endgültig löschen?" });
    const field = within(dialog).getByRole("textbox", {
      name: "Zum Bestätigen „Tom Berger“ eingeben",
    });
    const confirm = within(dialog).getByRole("button", { name: "Endgültig löschen" });
    await user.click(confirm);
    expect(field).toHaveAccessibleDescription("Bitte gib den Namen des Kontos ein.");
    await user.type(field, "Tom");
    await user.click(confirm);
    expect(field).toHaveAccessibleDescription("Der Name stimmt nicht mit dem Konto überein.");
    expect(deletions()).toEqual([]);

    // A project others see stops it, and the dialog names it.
    await user.type(field, " Berger");
    await user.click(confirm);
    const refusal = (await within(dialog).findByText("Kunden-Onboarding")).closest("[role=alert]");
    expect(refusal).toHaveTextContent("Sie brauchen zuerst einen neuen Besitzer");
    expect(refusal).toHaveTextContent("Einstellungen → Projekte");

    await user.click(confirm);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(deletions()).toEqual([
      { method: "POST", path: `/users/${ID(3)}/delete`, body: { name: "Tom Berger" } },
      { method: "POST", path: `/users/${ID(3)}/delete`, body: { name: "Tom Berger" } },
    ]);
  });

  it("explains a taken address in the dialog, which stays open", async () => {
    const user = userEvent.setup();
    adminApi((call) =>
      call.method === "POST" && call.path === "/users"
        ? { status: 409, body: { statusCode: 409, code: "EMAIL_TAKEN" } }
        : undefined,
    );
    renderApp("/settings/users");
    await user.click(await screen.findByRole("button", { name: "Benutzer anlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "Benutzer anlegen" });
    await user.type(within(dialog).getByLabelText("Name"), "Max");
    await user.type(within(dialog).getByLabelText("E-Mail-Adresse"), "max@example.com");
    await user.click(within(dialog).getByRole("button", { name: "Benutzer anlegen" }));
    expect(
      await within(dialog).findByText("Diese E-Mail-Adresse wird schon verwendet."),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("E-Mail-Adresse")).toHaveValue("max@example.com");
  });
});

describe("focus and dialogs of the administration (review of step 4)", () => {
  it("keeps the dialog for a new user open while it is sent; the password shows afterwards", async () => {
    const user = userEvent.setup();
    mockApi({
      me: ADMIN,
      delay: (call) => (call.method === "POST" ? 300 : 0),
      handler: (call) => {
        if (call.method === "GET" && call.path === "/users") return { body: adminUsers };
        if (call.method === "POST" && call.path === "/users") {
          return {
            status: 201,
            body: {
              user: { ...adminUsers[1], name: "Nora Neu" },
              temporaryPassword: "Vorlaeufig2345678901",
            },
          };
        }
        return undefined;
      },
    });
    renderApp("/settings/users");
    const open = await screen.findByRole("button", { name: "Benutzer anlegen" });
    await user.click(open);
    const dialog = await screen.findByRole("dialog", { name: "Benutzer anlegen" });
    await user.type(within(dialog).getByLabelText("Name"), "Nora Neu");
    await user.type(within(dialog).getByLabelText("E-Mail-Adresse"), "nora@example.com");
    await user.click(within(dialog).getByRole("button", { name: "Benutzer anlegen" }));
    // Escape while it is on its way: the dialog stays, nothing is lost.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Benutzer anlegen" })).toBeInTheDocument();
    const handover = await screen.findByRole("dialog", {
      name: "Vorläufiges Passwort für Nora Neu",
    });
    // Closed, the focus goes back to the button that started it all.
    // The button below and the X at the top right (V73).
    const [close] = within(handover).getAllByRole("button", { name: "Schließen" });
    await user.click(close!);
    await waitFor(() => {
      expect(open).toHaveFocus();
    });
  });

  it("keeps the focus on the menu of the row while a password is reset, also when it fails", async () => {
    const user = userEvent.setup();
    adminApi((call) =>
      call.path.endsWith("/reset-password")
        ? { status: 500, body: { statusCode: 500, code: "INTERNAL", message: "x" } }
        : undefined,
    );
    renderApp("/settings/users");
    await pick(user, "Menü für Max Steiner", "Passwort zurücksetzen");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü für Max Steiner" })).toHaveFocus();
    });
    expect(await screen.findAllByRole("alert")).not.toHaveLength(0);
    expect(screen.getByRole("button", { name: "Menü für Max Steiner" })).toHaveFocus();
  });

  it("says „Gespeichert“ at a name changed in its row, and why at the row when it is refused (V11)", async () => {
    const user = userEvent.setup();
    let taken = false;
    mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.method === "GET" && call.path === "/teams") {
          return { body: [{ id: ID(7), name: "Technik", members: [] }] };
        }
        if (call.method === "GET" && call.path === "/users") return { body: adminUsers };
        if (call.method === "PATCH") {
          return taken
            ? { status: 409, body: { statusCode: 409, code: "NAME_TAKEN", message: "taken" } }
            : { body: { id: ID(7), name: "Haustechnik", members: [] } };
        }
        return undefined;
      },
    });
    renderApp("/settings/teams");
    await user.click(await screen.findByRole("button", { name: "Name ändern: Technik" }));
    await user.keyboard("Haustechnik{Enter}");
    const row = screen.getByRole("list", { name: "Teams" });
    expect(await within(row).findByText("Gespeichert")).toBeInTheDocument();

    taken = true;
    await user.click(screen.getByRole("button", { name: "Name ändern: Technik" }));
    await user.keyboard("Vertrieb{Enter}");
    // The reason stands at the row, tied to the name; the stored name stays.
    const name = await screen.findByRole("button", { name: "Name ändern: Technik" });
    await waitFor(() => {
      expect(name).toHaveAccessibleDescription(
        "Dieser Name oder dieses Kürzel wird schon verwendet.",
      );
    });
    expect(
      within(row).getByText("Dieser Name oder dieses Kürzel wird schon verwendet."),
    ).toBeInTheDocument();
    // Not twice on the page: the message stands at the row only.
    expect(
      screen.getAllByText("Dieser Name oder dieses Kürzel wird schon verwendet."),
    ).toHaveLength(1);
  });

  it("gives the focus to „Team anlegen“ when the team whose menu asked is deleted", async () => {
    const user = userEvent.setup();
    let teams = [{ id: ID(7), name: "Technik", members: [] }];
    mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.method === "GET" && call.path === "/teams") return { body: teams };
        if (call.method === "GET" && call.path === "/users") return { body: adminUsers };
        if (call.method === "DELETE") {
          teams = [];
          return { status: 204 };
        }
        return undefined;
      },
    });
    renderApp("/settings/teams");
    await pick(user, "Menü für Technik", "Löschen");
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "Löschen" }));
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Team anlegen" })[0]).toHaveFocus();
    });
  });

  it("gives the focus to „Kunde anlegen“ after the first customer was created from the empty list", async () => {
    const user = userEvent.setup();
    let customers: CustomerInfo[] = [];
    mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.method === "GET" && call.path === "/customers") return { body: customers };
        if (call.method === "POST" && call.path === "/customers") {
          customers = [{ id: ID(8), name: "Zeller GmbH", code: "ZEL", status: "ACTIVE" }];
          return { status: 201, body: customers[0] };
        }
        return undefined;
      },
    });
    renderApp("/settings/customers");
    await screen.findByRole("heading", { level: 3, name: "Noch keine Kunden" });
    // The button of the empty state opens the dialog; it is gone once the list is there.
    await user.click(screen.getAllByRole("button", { name: "Kunde anlegen" })[1]!);
    const dialog = await screen.findByRole("dialog", { name: "Kunde anlegen" });
    await user.type(within(dialog).getByLabelText("Name"), "Zeller GmbH");
    await user.type(within(dialog).getByLabelText("Kürzel"), "ZEL");
    await user.click(within(dialog).getByRole("button", { name: "Kunde anlegen" }));
    await screen.findByRole("list", { name: "Kunden" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Kunde anlegen" })).toHaveFocus();
    });
  });
});

describe("Anmeldung (V26)", () => {
  it("is a page of its own under the administration, with the rule as a switch", async () => {
    adminApi();
    renderApp("/settings/sign-in");
    expect(await screen.findByRole("heading", { level: 2, name: "Anmeldung" })).toBeInTheDocument();
    const sections = screen.getByRole("navigation", { name: "Bereiche" });
    expect(within(sections).getByRole("link", { name: "Anmeldung" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // What the switch does is tested in src/auth/two-factor.test.tsx.
    expect(
      await screen.findByRole("switch", {
        name: "Zwei-Faktor-Anmeldung für alle zur Pflicht machen",
      }),
    ).not.toBeChecked();
  });

  it("does not exist for a member", async () => {
    mockApi();
    renderApp("/settings/sign-in");
    expect(await screen.findByText("Diese Seite gibt es nicht.")).toBeInTheDocument();
  });
});

describe("Teams (D1)", () => {
  it("shows the list first; a team is created in a dialog and renamed in its row (V12)", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi();
    renderApp("/settings/teams");

    expect(await screen.findByRole("heading", { level: 2, name: "Teams" })).toBeInTheDocument();
    expect(await screen.findByText("1 Team")).toBeInTheDocument();
    // No form on the page, and no boxes to tick: both open on request.
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    const open = screen.getByRole("button", { name: "Team anlegen" });
    await user.click(open);
    const dialog = await screen.findByRole("dialog", { name: "Team anlegen" });
    // An empty form says at the field what is missing.
    await user.click(within(dialog).getByRole("button", { name: "Team anlegen" }));
    expect(within(dialog).getByLabelText("Name des Teams")).toHaveAccessibleDescription(
      "Bitte gib einen Namen ein.",
    );
    await user.type(within(dialog).getByLabelText("Name des Teams"), "Außendienst");
    await user.click(within(dialog).getByRole("button", { name: "Team anlegen" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: "/teams",
      body: { name: "Außendienst", memberIds: [] },
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Name ändern: Technik" }));
    await user.keyboard("Haustechnik{Enter}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/teams/${ID(7)}`,
      body: { name: "Haustechnik" },
    });
  });

  it("chooses the members in a popup at the row and deletes after a question", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi();
    renderApp("/settings/teams");

    const members = await screen.findByRole("button", {
      name: "Mitglieder von Technik: 1 Mitglied",
    });
    expect(members).toHaveTextContent("1 Mitglied");
    await user.click(members);
    const popup = await screen.findByRole("dialog", { name: "Mitglieder von Technik" });
    expect(await within(popup).findByRole("checkbox", { name: "Max Steiner" })).toBeChecked();
    // A box takes effect at once.
    await user.click(within(popup).getByRole("checkbox", { name: "Tom Berger" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/teams/${ID(7)}`,
      body: { memberIds: [ID(2), ID(3)] },
    });
    await user.keyboard("{Escape}");

    await pick(user, "Menü für Technik", "Löschen");
    const question = await screen.findByRole("alertdialog", { name: "Team „Technik“ löschen?" });
    expect(within(question).getByText(/verlieren diese Freigabe/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await user.click(within(question).getByRole("button", { name: "Löschen" }));
    expect(calls).toContainEqual({ method: "DELETE", path: `/teams/${ID(7)}`, body: undefined });
  });
});

describe("Kunden (C16)", () => {
  it("shows the list first; a customer is created in a dialog and renamed in its row (V12)", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi();
    renderApp("/settings/customers");

    expect(await screen.findByRole("heading", { level: 2, name: "Kunden" })).toBeInTheDocument();
    expect(await screen.findByText("2 Kunden, 1 archiviert")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    // Only what is not as usual carries a mark.
    expect(screen.getByText("Archiviert")).toBeInTheDocument();
    expect(screen.queryByText("Aktiv")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Kunde anlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "Kunde anlegen" });
    await user.click(within(dialog).getByRole("button", { name: "Kunde anlegen" }));
    expect(within(dialog).getByLabelText("Name")).toBeInvalid();
    expect(within(dialog).getByLabelText("Kürzel")).toHaveAccessibleDescription(
      "Bitte gib ein Kürzel ein.",
    );
    await user.type(within(dialog).getByLabelText("Name"), "Zeller GmbH");
    await user.type(within(dialog).getByLabelText("Kürzel"), "ZEL");
    await user.click(within(dialog).getByRole("button", { name: "Kunde anlegen" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: "/customers",
      body: { name: "Zeller GmbH", code: "ZEL" },
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Name ändern: ACME Handel" }));
    await user.keyboard("ACME Handel GmbH{Enter}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/customers/${ID(8)}`,
      body: { name: "ACME Handel GmbH" },
    });
  });

  it("archives and reactivates from the menu of the row", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi();
    renderApp("/settings/customers");
    await pick(user, "Menü für ACME Handel", "Archivieren");
    await pick(user, "Menü für Alt & Söhne", "Wieder aktivieren");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/customers/${ID(8)}`,
      body: { status: "ARCHIVED" },
    });
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/customers/${ID(9)}`,
      body: { status: "ACTIVE" },
    });
  });

  it("offers the dialog from the empty list as well", async () => {
    const user = userEvent.setup();
    adminApi((call) =>
      call.method === "GET" && call.path === "/customers" ? { body: [] } : undefined,
    );
    renderApp("/settings/customers");
    expect(
      await screen.findByRole("heading", { level: 3, name: "Noch keine Kunden" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Kunden" })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Kunde anlegen" })[1]!);
    expect(await screen.findByRole("dialog", { name: "Kunde anlegen" })).toBeInTheDocument();
  });
});

describe("Export (F1)", () => {
  it("offers everything the user can read as a table and as JSON, as plain downloads", async () => {
    mockApi();
    renderApp("/settings/export");
    expect(await screen.findByRole("heading", { level: 2, name: "Export" })).toBeInTheDocument();
    const csv = screen.getByRole("link", { name: "Als CSV herunterladen" });
    expect(csv).toHaveAttribute("href", "/api/export?format=csv");
    expect(csv).toHaveAttribute("download");
    const json = screen.getByRole("link", { name: "Als JSON herunterladen" });
    expect(json).toHaveAttribute("href", "/api/export?format=json");
    expect(json).toHaveAttribute("download");
    // What is in it, and what is not.
    expect(screen.getByText(/Aufgaben im Papierkorb sind nicht dabei/)).toBeVisible();
    expect(screen.getByText(/Dateien aus Anhängen sind nicht enthalten/)).toBeVisible();
  });

  it("points to the import, which opens right at „Aus Datei“ (V62)", async () => {
    const user = userEvent.setup();
    mockApi();
    renderApp("/settings/export");
    expect(
      await screen.findByRole("heading", { level: 3, name: "Importieren" }),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Projekt aus Datei anlegen" });
    expect(link).toHaveAttribute("href", "/projects/new?weg=datei");
    await user.click(link);
    expect(await screen.findByRole("radio", { name: "Aus Datei" })).toBeChecked();
    expect(screen.getByLabelText("Datei wählen")).toBeInTheDocument();
  });
});
