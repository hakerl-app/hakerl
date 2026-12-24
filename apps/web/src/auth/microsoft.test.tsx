import type {
  AdminUser,
  MicrosoftLink,
  MicrosoftCheck,
  MicrosoftLoginInfo,
  SignInEntry,
  SystemInfo,
  UpdateMicrosoftLoginRequest,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Signing in with a Microsoft account (F2): the login page, Einstellungen → Sicherheit,
// Einstellungen → System and Einstellungen → Benutzer.

const ADMIN = { ...TEST_USER, role: "ADMIN" as const };
const TENANT = "8f3a2b1c-0d4e-4f5a-9b6c-7d8e9f0a1b2c";
const CLIENT = "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9";

describe("login page: Mit Microsoft anmelden (F2)", () => {
  it("offers the button only where the sign-in with Microsoft is switched on", async () => {
    mockApi({ me: null });
    renderApp("/login");
    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: "Mit Microsoft anmelden" })).toBeNull();
    });
  });

  it("sends the browser to Microsoft and names the page to open afterwards", async () => {
    mockApi({
      me: null,
      handler: (call) =>
        call.path === "/auth/options"
          ? { body: { microsoft: true, passkeyOrigin: null } }
          : undefined,
    });
    renderApp("/planned");
    const link = await screen.findByRole("link", { name: "Mit Microsoft anmelden" });
    expect(link).toHaveAttribute("href", "/api/auth/microsoft/start?from=%2Fplanned");
    // The password form stays above it.
    expect(screen.getByLabelText("Passwort")).toBeVisible();
  });

  it.each([
    ["MICROSOFT_NO_ACCOUNT", "Zu diesem Microsoft-Konto gibt es kein Konto in Hakerl."],
    ["MICROSOFT_OTHER_ACCOUNT", "mit einem anderen Microsoft-Konto verbunden"],
    ["MICROSOFT_FAILED", "Die Anmeldung mit Microsoft hat nicht geklappt."],
    ["LOGIN_EXPIRED", "begann in einem anderen Browser"],
    ["MICROSOFT_DISABLED", "Die Anmeldung mit Microsoft ist ausgeschaltet."],
    ["ACCOUNT_DISABLED", "Dieses Konto ist gesperrt."],
    ["ACCOUNT_LOCKED", "Zu viele Fehlversuche."],
  ])("explains why Microsoft did not sign in (%s)", async (code, message) => {
    mockApi({ me: null });
    renderApp(`/login?microsoft=${code}`);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });

  it("shows nothing for an outcome it does not know", async () => {
    mockApi({ me: null });
    renderApp("/login?microsoft=%3Cb%3EHallo%3C%2Fb%3E");
    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    // The place for a message stays empty.
    expect(screen.queryByRole("alert")?.textContent ?? "").toBe("");
  });

  it("asks for the second factor after Microsoft and opens the page named before", async () => {
    const user = userEvent.setup();
    const api = mockApi({
      me: null,
      handler: (call) => {
        if (call.path === "/auth/login/second-factor") {
          api.setMe(TEST_USER);
          return { body: TEST_USER };
        }
        return undefined;
      },
    });
    renderApp("/login?microsoft=second-factor&from=%2Fplanned");
    expect(await screen.findByRole("heading", { level: 1, name: "Zweiter Schritt" })).toBeVisible();
    expect(screen.getByText(/Microsoft hat dich erkannt/)).toBeVisible();
    await waitFor(() => {
      expect(screen.getByLabelText("Code")).toHaveFocus();
    });
    await user.keyboard("123456{Enter}");
    expect(await screen.findByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
    expect(api.calls).toContainEqual({
      method: "POST",
      path: "/auth/login/second-factor",
      body: { code: "123456" },
    });
  });

  it("starts again at Microsoft when the second step took too long", async () => {
    const user = userEvent.setup();
    mockApi({
      me: null,
      handler: (call) =>
        call.path === "/auth/login/second-factor"
          ? { status: 401, body: { statusCode: 401, code: "LOGIN_EXPIRED" } }
          : undefined,
    });
    renderApp("/login?microsoft=second-factor");
    await user.type(await screen.findByLabelText("Code"), "123456{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Die Anmeldung mit Microsoft hat zu lange gedauert",
    );
    await user.click(screen.getByRole("button", { name: "Zurück zur Anmeldung" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
  });

  it("goes nowhere outside the app after the sign-in", async () => {
    const user = userEvent.setup();
    const api = mockApi({
      me: null,
      handler: (call) => {
        if (call.path === "/auth/login") {
          api.setMe(TEST_USER);
          return { body: TEST_USER };
        }
        return undefined;
      },
    });
    renderApp("/login?from=%2F%2Fexample.com");
    await user.type(await screen.findByLabelText("E-Mail-Adresse"), "anna@example.com");
    await user.type(screen.getByLabelText("Passwort"), "ein-langes-passwort");
    await user.click(screen.getByRole("button", { name: "Anmelden" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  });
});

describe("Einstellungen → Sicherheit: Microsoft-Konto (F2)", () => {
  function linkApi(start: MicrosoftLink, microsoft = true, signIns: SignInEntry[] = []) {
    let link = start;
    return mockApi({
      handler: (call) => {
        if (call.path === "/auth/options") return { body: { microsoft } };
        if (call.path === "/auth/sign-ins") return { body: signIns };
        if (call.path === "/auth/microsoft" && call.method === "GET") return { body: link };
        if (call.path === "/auth/microsoft" && call.method === "DELETE") {
          link = { name: null, linkedAt: null };
          return { body: link };
        }
        return undefined;
      },
    });
  }

  it("shows the connected account and undoes the connection in two steps", async () => {
    const user = userEvent.setup();
    const { calls } = linkApi({ name: "anna@firma.at", linkedAt: "2026-12-18T09:00:00.000Z" });
    renderApp("/settings/security");
    const section = within(await screen.findByRole("region", { name: "Microsoft-Konto" }));
    expect(await section.findByText("Verbunden mit anna@firma.at")).toBeVisible();
    expect(section.getByText(/Seit 18\.12\.2026/)).toBeVisible();
    await user.click(section.getByRole("button", { name: "Trennen" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await user.click(section.getByRole("button", { name: "Wirklich trennen" }));
    expect(await section.findByText("Nicht verbunden")).toBeVisible();
    await waitFor(() => {
      expect(section.getByText("Nicht verbunden")).toHaveFocus();
    });
    expect(calls).toContainEqual({ method: "DELETE", path: "/auth/microsoft", body: undefined });
  });

  it("says how to connect while the account is not connected", async () => {
    linkApi({ name: null, linkedAt: null });
    renderApp("/settings/security");
    const section = within(await screen.findByRole("region", { name: "Microsoft-Konto" }));
    expect(await section.findByText(/Melde dich einmal mit Microsoft an/)).toBeVisible();
    expect(section.queryByRole("button", { name: "Trennen" })).toBeNull();
  });

  it("leaves the section out where nobody signs in with Microsoft", async () => {
    linkApi({ name: null, linkedAt: null }, false);
    renderApp("/settings/security");
    await screen.findByRole("region", { name: "Letzte Anmeldungen" });
    expect(screen.queryByRole("region", { name: "Microsoft-Konto" })).toBeNull();
  });

  it("names the sign-ins with Microsoft in the list of sign-ins", async () => {
    linkApi({ name: null, linkedAt: null }, false, [
      {
        id: "1",
        kind: "LOGIN_SUCCEEDED",
        reason: null,
        method: "MICROSOFT",
        at: "2026-12-18T09:00:00.000Z",
        ip: null,
        userAgent: null,
      },
      {
        id: "2",
        kind: "LOGIN_FAILED",
        reason: "MICROSOFT_NO_ACCOUNT",
        method: "MICROSOFT",
        at: "2026-12-18T08:00:00.000Z",
        ip: null,
        userAgent: null,
      },
    ]);
    renderApp("/settings/security");
    const list = within(await screen.findByRole("list", { name: "Letzte Anmeldungen" }));
    expect(list.getByText("Angemeldet mit Microsoft")).toBeVisible();
    expect(list.getByText("Fehlversuch: kein Konto zum Microsoft-Konto")).toBeVisible();
  });
});

describe("Einstellungen → System: Anmeldung mit Microsoft (F2)", () => {
  const system: SystemInfo = {
    version: "1.10.0",
    publicUrl: "https://hakerl.example.at",
    mail: null,
    push: { enabled: false, publicKey: null, subject: null, devices: 0 },
    secretConfigured: true,
  };
  const none: MicrosoftLoginInfo = {
    enabled: false,
    tenantId: null,
    clientId: null,
    hasSecret: false,
    secretHint: null,
    redirectUri: "https://hakerl.example.at/api/auth/microsoft/callback",
  };
  function settingsApi(start: MicrosoftLoginInfo, info: SystemInfo = system) {
    let settings = start;
    return mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.path === "/system" && call.method === "GET") return { body: info };
        if (call.path === "/system/microsoft" && call.method === "GET") return { body: settings };
        if (call.path === "/system/microsoft" && call.method === "PUT") {
          const { clientSecret, ...rest } = call.body as UpdateMicrosoftLoginRequest;
          settings = {
            ...settings,
            ...rest,
            hasSecret: clientSecret !== undefined || settings.hasSecret,
            secretHint: clientSecret?.slice(-4) ?? settings.secretHint,
          };
          return { body: settings };
        }
        if (call.path === "/system/microsoft" && call.method === "DELETE") {
          settings = { ...none };
          return { body: settings };
        }
        return undefined;
      },
    });
  }

  it("checks the stored settings, before the sign-in is switched on (I12)", async () => {
    const user = userEvent.setup();
    const answers: MicrosoftCheck[] = [
      { state: "SECRET_EXPIRED", code: "AADSTS7000222" },
      { state: "OK", code: null },
    ];
    const stored = {
      ...none,
      tenantId: "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f",
      clientId: "0b9e8d7c-6b5a-4f3e-9d2c-1b0a9f8e7d6c",
      hasSecret: true,
      secretHint: "abcd",
    };
    mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.path === "/system") return { body: system };
        if (call.path === "/system/microsoft") return { body: stored };
        if (call.path === "/system/microsoft/check") return { body: answers.shift() };
        return undefined;
      },
    });
    renderApp("/settings/system");
    const section = within(await screen.findByRole("region", { name: "Anmeldung mit Microsoft" }));
    const button = await section.findByRole("button", { name: "Verbindung prüfen" });
    await user.click(button);
    expect(
      await section.findByText(/^Der Clientschlüssel ist abgelaufen.*\(AADSTS7000222\)$/),
    ).toBeVisible();
    await user.click(button);
    expect(await section.findByText(/^Verzeichnis, App und Clientschlüssel passen/)).toBeVisible();
    // What is typed and not saved yet cannot be checked.
    await user.type(section.getByLabelText("Clientschlüssel"), "neu");
    expect(button).toBeDisabled();
  });

  it("sets up the app of Entra ID and then switches the sign-in on", async () => {
    const user = userEvent.setup();
    const { calls } = settingsApi(none);
    renderApp("/settings/system");
    const section = within(await screen.findByRole("region", { name: "Anmeldung mit Microsoft" }));
    // The way back to register in Entra ID, ready to copy.
    expect(
      await section.findByText("https://hakerl.example.at/api/auth/microsoft/callback"),
    ).toBeVisible();
    expect(section.getByRole("button", { name: "Kopieren: Umleitungs-URI" })).toBeVisible();
    const toggle = section.getByRole("switch", { name: "Anmeldung mit Microsoft" });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAccessibleDescription(/Speichere zuerst Verzeichnis-ID/);

    // A wrong id is named at its field; nothing goes to the server.
    await user.type(section.getByLabelText("Verzeichnis-ID (Mandant)"), "nicht-gültig");
    await user.type(section.getByLabelText("Anwendungs-ID (Client)"), CLIENT);
    await user.click(section.getByRole("button", { name: "Speichern" }));
    expect(section.getByLabelText("Verzeichnis-ID (Mandant)")).toHaveAccessibleDescription(
      /im Format 00000000/,
    );
    expect(section.getByLabelText("Clientschlüssel")).toHaveAccessibleDescription(
      "Bitte den Clientschlüssel eingeben.",
    );
    expect(calls.some((call) => call.method === "PUT")).toBe(false);

    await user.clear(section.getByLabelText("Verzeichnis-ID (Mandant)"));
    await user.type(section.getByLabelText("Verzeichnis-ID (Mandant)"), TENANT.toUpperCase());
    await user.type(section.getByLabelText("Clientschlüssel"), "geheimer-wert-abcd");
    await user.click(section.getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(section.getByLabelText("Clientschlüssel")).toHaveAccessibleDescription(
        /endet auf …abcd/,
      );
    });
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/system/microsoft",
      body: {
        enabled: false,
        tenantId: TENANT,
        clientId: CLIENT,
        clientSecret: "geheimer-wert-abcd",
      },
    });
    expect(section.getByLabelText("Clientschlüssel")).toHaveValue("");

    await waitFor(() => {
      expect(section.getByRole("switch", { name: "Anmeldung mit Microsoft" })).toBeEnabled();
    });
    await user.click(section.getByRole("switch", { name: "Anmeldung mit Microsoft" }));
    await waitFor(() => {
      expect(section.getByRole("switch", { name: "Anmeldung mit Microsoft" })).toBeChecked();
    });
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/system/microsoft",
      body: { enabled: true, tenantId: TENANT, clientId: CLIENT },
    });
  });

  it("asks for the secret again for another app", async () => {
    const user = userEvent.setup();
    const { calls } = settingsApi({
      ...none,
      enabled: true,
      tenantId: TENANT,
      clientId: CLIENT,
      hasSecret: true,
      secretHint: "abcd",
    });
    renderApp("/settings/system");
    const section = within(await screen.findByRole("region", { name: "Anmeldung mit Microsoft" }));
    const client = await section.findByLabelText("Anwendungs-ID (Client)");
    await user.clear(client);
    await user.type(client, "2b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9");
    await user.click(section.getByRole("button", { name: "Speichern" }));
    expect(section.getByLabelText("Clientschlüssel")).toHaveAccessibleDescription(
      /gib den Clientschlüssel neu ein/,
    );
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("needs the address of the app before the switch goes on", async () => {
    settingsApi(
      { ...none, tenantId: TENANT, clientId: CLIENT, hasSecret: true, redirectUri: null },
      { ...system, publicUrl: null },
    );
    renderApp("/settings/system");
    const section = within(await screen.findByRole("region", { name: "Anmeldung mit Microsoft" }));
    expect(await section.findByRole("switch", { name: "Anmeldung mit Microsoft" })).toBeDisabled();
    expect(section.getAllByText(/Trage zuerst oben die Adresse/).length).toBeGreaterThan(0);
  });

  it("removes the settings after a second step", async () => {
    const user = userEvent.setup();
    const { calls } = settingsApi({
      ...none,
      tenantId: TENANT,
      clientId: CLIENT,
      hasSecret: true,
      secretHint: "abcd",
    });
    renderApp("/settings/system");
    const section = within(await screen.findByRole("region", { name: "Anmeldung mit Microsoft" }));
    await user.click(
      await section.findByRole("button", { name: "Anmeldung mit Microsoft entfernen" }),
    );
    await user.click(section.getByRole("button", { name: "Wirklich entfernen" }));
    await waitFor(() => {
      expect(section.getByLabelText("Verzeichnis-ID (Mandant)")).toHaveValue("");
    });
    expect(calls).toContainEqual({ method: "DELETE", path: "/system/microsoft", body: undefined });
  });

  it("says that APP_SECRET is missing and offers no field for the secret", async () => {
    settingsApi(none, { ...system, secretConfigured: false });
    renderApp("/settings/system");
    const section = within(await screen.findByRole("region", { name: "Anmeldung mit Microsoft" }));
    expect(section.getByText(/Am Server fehlt APP_SECRET/)).toBeVisible();
    await section.findByLabelText("Verzeichnis-ID (Mandant)");
    expect(section.queryByLabelText("Clientschlüssel")).toBeNull();
  });
});

describe("Einstellungen → Benutzer: Microsoft-Verbindung (F2)", () => {
  const account = (n: number, name: string, microsoft: boolean): AdminUser => ({
    id: n === 1 ? TEST_USER.id : `018f0000-0000-7000-8000-00000000000${String(n)}`,
    email: `${name.split(" ")[0]?.toLowerCase() ?? "x"}@example.com`,
    name,
    initials: "XX",
    role: n === 1 ? "ADMIN" : "MEMBER",
    disabled: false,
    mustChangePassword: false,
    lockedUntil: null,
    twoFactor: false,
    microsoft,
    createdAt: "2026-11-25T09:00:00.000Z",
  });

  it("marks who is connected and undoes the connection after a question", async () => {
    const user = userEvent.setup();
    let users = [account(1, "Anna Kern", false), account(2, "Max Steiner", true)];
    const { calls } = mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.path === "/users" && call.method === "GET") return { body: users };
        if (call.method === "DELETE" && call.path.endsWith("/microsoft")) {
          users = users.map((entry) =>
            call.path.includes(entry.id) ? { ...entry, microsoft: false } : entry,
          );
          return { body: { name: null, linkedAt: null } };
        }
        return undefined;
      },
    });
    renderApp("/settings/users");
    const list = within(await screen.findByRole("list", { name: "Benutzer" }));
    const max = list.getByText("Max Steiner").closest("li")!;
    const anna = list.getByText("Anna Kern").closest("li")!;
    expect(within(max).getByText("Microsoft")).toBeVisible();
    expect(within(anna).queryByText("Microsoft")).toBeNull();
    await user.click(within(anna).getByRole("button", { name: "Menü für Anna Kern" }));
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "Microsoft-Verbindung lösen" })).toBeNull();
    await user.keyboard("{Escape}");

    await user.click(within(max).getByRole("button", { name: "Menü für Max Steiner" }));
    await user.click(await screen.findByRole("menuitem", { name: "Microsoft-Verbindung lösen" }));
    const question = await screen.findByRole("alertdialog", {
      name: "Microsoft-Verbindung von Max Steiner lösen?",
    });
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await user.click(within(question).getByRole("button", { name: "Verbindung lösen" }));
    await waitFor(() => {
      expect(within(max).queryByText("Microsoft")).toBeNull();
    });
    expect(calls).toContainEqual({
      method: "DELETE",
      path: "/users/018f0000-0000-7000-8000-000000000002/microsoft",
      body: undefined,
    });
  });
});
