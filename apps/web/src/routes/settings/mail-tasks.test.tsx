import type {
  MailInboxInfo,
  MailInboxSettings,
  MailInboxStatus,
  SystemInfo,
  UpdateMailInboxRequest,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Tasks by e-mail (F6): the own address under Einstellungen → Arbeitsweise and the mailbox
// for tasks under Einstellungen → System.

const ADMIN = { ...TEST_USER, role: "ADMIN" as const };
const ADDRESS = "aufgaben+k3y8x2m4q7ab@example.at";

describe("Einstellungen → Arbeitsweise: Aufgaben per E-Mail (F6)", () => {
  it("says so while no mailbox is set up", async () => {
    mockApi({});
    renderApp("/settings/work");
    const section = within(await screen.findByRole("region", { name: "Aufgaben per E-Mail" }));
    expect(
      await section.findByText("Der Admin hat noch kein Postfach für Aufgaben eingerichtet."),
    ).toBeVisible();
    expect(section.queryByRole("button", { name: "Neue Adresse" })).toBeNull();
  });

  it("shows the own address to copy and from where mails are taken", async () => {
    mockApi({
      handler: (call) =>
        call.path === "/me/mail-address" ? { body: { address: ADDRESS } } : undefined,
    });
    renderApp("/settings/work");
    const section = within(await screen.findByRole("region", { name: "Aufgaben per E-Mail" }));
    expect(await section.findByText(ADDRESS)).toBeVisible();
    expect(
      section.getByRole("button", { name: "Kopieren: Adresse für Aufgaben per E-Mail" }),
    ).toBeVisible();
    expect(section.getByText(new RegExp(`von ${TEST_USER.email} kommen`))).toBeVisible();
  });

  it("makes a new address only after a second click and moves the focus to it", async () => {
    const user = userEvent.setup();
    const next = "aufgaben+n3wk3y5a7b9c@example.at";
    const { calls } = mockApi({
      handler: (call) => {
        if (call.path === "/me/mail-address") return { body: { address: ADDRESS } };
        if (call.path === "/me/mail-address/renew") return { body: { address: next } };
        return undefined;
      },
    });
    renderApp("/settings/work");
    const section = within(await screen.findByRole("region", { name: "Aufgaben per E-Mail" }));
    await user.click(await section.findByRole("button", { name: "Neue Adresse" }));
    expect(calls.some((call) => call.path === "/me/mail-address/renew")).toBe(false);
    await user.click(section.getByRole("button", { name: "Wirklich neue Adresse" }));
    expect(await section.findByText(next)).toHaveFocus();
    expect(section.queryByText(ADDRESS)).toBeNull();
    expect(calls).toContainEqual({ method: "POST", path: "/me/mail-address/renew" });
  });
});

describe("Einstellungen → System: Postfach für Aufgaben (F6)", () => {
  const system: SystemInfo = {
    version: "1.10.0",
    publicUrl: "https://hakerl.example.at",
    mail: null,
    push: { enabled: false, publicKey: null, subject: null, devices: 0 },
    secretConfigured: true,
  };
  const quiet: MailInboxStatus = {
    lastRunAt: null,
    lastError: null,
    lastErrorAt: null,
    day: null,
    created: 0,
    dropped: {},
  };
  const stored: MailInboxSettings = {
    enabled: true,
    address: "aufgaben@example.at",
    host: "imap.example.at",
    port: 993,
    security: "TLS",
    user: "aufgaben@example.at",
    hasPassword: true,
    passwordHint: "wort",
    folder: "INBOX",
    requireKey: true,
  };

  function inboxApi(
    start: MailInboxInfo,
    options: { info?: SystemInfo; test?: () => { status?: number; body: unknown } } = {},
  ) {
    let current = start;
    return mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.path === "/system" && call.method === "GET") {
          return { body: options.info ?? system };
        }
        if (call.path === "/system/mail-inbox" && call.method === "GET") return { body: current };
        if (call.path === "/system/mail-inbox" && call.method === "PUT") {
          const { password, ...rest } = call.body as UpdateMailInboxRequest;
          const before = current.settings;
          current = {
            ...current,
            settings: {
              ...rest,
              hasPassword: password !== undefined || (before?.hasPassword ?? false),
              passwordHint: password?.slice(-4) ?? before?.passwordHint ?? null,
            },
          };
          return { body: current };
        }
        if (call.path === "/system/mail-inbox" && call.method === "DELETE") {
          current = { settings: null, status: quiet };
          return { body: current };
        }
        if (call.path === "/system/mail-inbox/test") {
          return options.test?.() ?? { body: { messages: 0 } };
        }
        return undefined;
      },
    });
  }

  async function section() {
    return within(await screen.findByRole("region", { name: "Postfach für Aufgaben" }));
  }

  it("sets up a new mailbox switched off, with the personal address required", async () => {
    const user = userEvent.setup();
    const { calls } = inboxApi({ settings: null, status: quiet });
    renderApp("/settings/system");
    const box = await section();
    expect(await box.findByText(/Es ist noch kein Postfach eingerichtet/)).toBeVisible();
    // No switches and no test before there is a mailbox.
    expect(box.queryByRole("switch")).toBeNull();
    expect(box.queryByRole("button", { name: "Verbindung prüfen" })).toBeNull();

    // Wrong entries are named at their fields; nothing goes to the server.
    await user.type(box.getByLabelText("Adresse des Postfachs"), "kein-mail");
    await user.type(box.getByLabelText("IMAP-Server"), "imap example");
    await user.click(box.getByRole("button", { name: "Speichern" }));
    expect(box.getByLabelText("Adresse des Postfachs")).toHaveAccessibleDescription(
      /gültige E-Mail-Adresse/,
    );
    expect(box.getByLabelText("IMAP-Server")).toHaveAccessibleDescription(/ohne Leerzeichen/);
    expect(box.getByLabelText("Benutzer")).toHaveAccessibleDescription("Bitte ausfüllen.");
    expect(box.getByLabelText("Passwort")).toHaveAccessibleDescription(
      /Gib das Passwort des Postfachs ein/,
    );
    expect(calls.some((call) => call.method === "PUT")).toBe(false);

    await user.clear(box.getByLabelText("Adresse des Postfachs"));
    await user.type(box.getByLabelText("Adresse des Postfachs"), "aufgaben@example.at");
    await user.clear(box.getByLabelText("IMAP-Server"));
    await user.type(box.getByLabelText("IMAP-Server"), "imap.example.at");
    // STARTTLS takes its usual port along.
    await user.click(box.getByRole("radio", { name: "STARTTLS" }));
    expect(box.getByLabelText("Port")).toHaveValue("143");
    await user.type(box.getByLabelText("Benutzer"), "aufgaben@example.at");
    await user.type(box.getByLabelText("Passwort"), "geheimes-passwort");
    await user.click(box.getByRole("button", { name: "Speichern" }));

    await waitFor(() => {
      expect(box.getByLabelText("Passwort")).toHaveAccessibleDescription(/endet auf …wort/);
    });
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/system/mail-inbox",
      body: {
        enabled: false,
        address: "aufgaben@example.at",
        host: "imap.example.at",
        port: 143,
        security: "STARTTLS",
        user: "aufgaben@example.at",
        password: "geheimes-passwort",
        folder: "INBOX",
        requireKey: true,
      },
    });
    expect(box.getByLabelText("Passwort")).toHaveValue("");
    expect(box.getByRole("switch", { name: "Mails abrufen" })).not.toBeChecked();
    expect(box.getByRole("switch", { name: "Persönliche Adresse verlangen" })).toBeChecked();
  });

  it("switches the fetching on without the password", async () => {
    const user = userEvent.setup();
    const { calls } = inboxApi({ settings: { ...stored, enabled: false }, status: quiet });
    renderApp("/settings/system");
    const box = await section();
    await user.click(await box.findByRole("switch", { name: "Mails abrufen" }));
    await waitFor(() => {
      expect(box.getByRole("switch", { name: "Mails abrufen" })).toBeChecked();
    });
    const { hasPassword: _has, passwordHint: _hint, ...kept } = stored;
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/system/mail-inbox",
      body: { ...kept, enabled: true },
    });
  });

  it("keeps the stored password for the same server and asks again for another", async () => {
    const user = userEvent.setup();
    const { calls } = inboxApi({ settings: stored, status: quiet });
    renderApp("/settings/system");
    const box = await section();
    const folder = await box.findByLabelText("Ordner");
    // Nothing changed yet: nothing to save.
    expect(box.getByRole("button", { name: "Speichern" })).toBeDisabled();
    await user.clear(folder);
    await user.type(folder, "Hakerl");
    await user.click(box.getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "PUT")).toBe(true);
    });
    const saved = calls.find((call) => call.method === "PUT");
    expect(saved?.body).toMatchObject({ folder: "Hakerl" });
    expect(saved?.body).not.toHaveProperty("password");

    // Another server: the stored password does not go along.
    const host = box.getByLabelText("IMAP-Server");
    await user.clear(host);
    await user.type(host, "imap.anders.at");
    await user.click(box.getByRole("button", { name: "Speichern" }));
    expect(box.getByLabelText("Passwort")).toHaveAccessibleDescription(/Gib das Passwort neu ein/);
    expect(calls.filter((call) => call.method === "PUT")).toHaveLength(1);
  });

  it("removes the mailbox only after a second click", async () => {
    const user = userEvent.setup();
    const { calls } = inboxApi({ settings: stored, status: quiet });
    renderApp("/settings/system");
    const box = await section();
    await user.click(await box.findByRole("button", { name: "Postfach für Aufgaben entfernen" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await user.click(box.getByRole("button", { name: "Wirklich entfernen" }));
    expect(await box.findByText(/Es ist noch kein Postfach eingerichtet/)).toBeVisible();
    expect(calls).toContainEqual({ method: "DELETE", path: "/system/mail-inbox" });
    expect(box.queryByRole("switch")).toBeNull();
  });

  it("tests the connection and names the waiting mails", async () => {
    const user = userEvent.setup();
    inboxApi({ settings: stored, status: quiet }, { test: () => ({ body: { messages: 3 } }) });
    renderApp("/settings/system");
    const box = await section();
    await user.click(await box.findByRole("button", { name: "Verbindung prüfen" }));
    expect(await box.findByText("Verbunden. 3 Mails warten im Postfach.")).toBeVisible();
  });

  it("says why the test failed, in the words of the mail server", async () => {
    const user = userEvent.setup();
    inboxApi(
      { settings: stored, status: quiet },
      {
        test: () => ({
          status: 502,
          body: {
            statusCode: 502,
            code: "MAIL_INBOX_TEST_FAILED",
            message: "Mailbox test failed",
            reason: "Authentication failed.",
          },
        }),
      },
    );
    renderApp("/settings/system");
    const box = await section();
    await user.click(await box.findByRole("button", { name: "Verbindung prüfen" }));
    await waitFor(() => {
      expect(
        box
          .getAllByRole("alert")
          .some((alert) => alert.textContent.includes("Authentication failed.")),
      ).toBe(true);
    });
  });

  it("shows what the fetching did today and the last error", async () => {
    const today = new Date().toISOString().slice(0, 10);
    inboxApi({
      settings: stored,
      status: {
        lastRunAt: "2026-12-19T08:15:00.000Z",
        lastError: "Connection timed out",
        lastErrorAt: "2026-12-19T08:16:00.000Z",
        day: today,
        created: 4,
        dropped: { AUTOMATIC: 2, KEY: 1 },
      },
    });
    renderApp("/settings/system");
    const box = await section();
    const status = within(await box.findByRole("group", { name: "Stand des Abrufs" }));
    expect(status.getByText("Letzter Abruf")).toBeVisible();
    expect(status.getByText(/Fehler beim letzten Versuch/)).toBeVisible();
    expect(status.getByText("Connection timed out")).toBeVisible();
    expect(
      status.getByText(
        "4 Aufgaben angelegt. Verworfen: automatisch 2, Schlüssel fehlt oder falsch 1.",
      ),
    ).toBeVisible();
  });

  it("counts nothing for an older day", async () => {
    inboxApi({
      settings: stored,
      status: { ...quiet, day: "2026-01-02", created: 9, dropped: { OWN: 3 } },
    });
    renderApp("/settings/system");
    const box = await section();
    const status = within(await box.findByRole("group", { name: "Stand des Abrufs" }));
    expect(status.getByText("Noch kein Abruf.")).toBeVisible();
    expect(status.getByText("0 Aufgaben angelegt. Keine Mail verworfen.")).toBeVisible();
  });

  it("warns that the password cannot be stored without APP_SECRET", async () => {
    inboxApi({ settings: null, status: quiet }, { info: { ...system, secretConfigured: false } });
    renderApp("/settings/system");
    const box = await section();
    expect(await box.findByText(/Am Server fehlt APP_SECRET/)).toBeVisible();
    expect(box.queryByLabelText("Passwort")).toBeNull();
    expect(box.getByRole("button", { name: "Speichern" })).toBeDisabled();
  });
});
