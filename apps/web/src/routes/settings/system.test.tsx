import type { SystemInfo, UpdateMailSettingsRequest } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Einstellungen → System (D4): the address of the app, the mail server and the test mail.

const ADMIN = { ...TEST_USER, role: "ADMIN" as const };
const empty: SystemInfo = {
  version: "1.3.0",
  publicUrl: null,
  mail: null,
  push: { enabled: false, publicKey: null, subject: null, devices: 0 },
  secretConfigured: true,
};
const stored: SystemInfo = {
  ...empty,
  publicUrl: "https://hakerl.example.at",
  mail: {
    host: "mail.example.at",
    port: 587,
    security: "STARTTLS",
    user: "hakerl@example.at",
    hasPassword: true,
    passwordHint: "1234",
    fromName: "Hakerl",
    fromAddress: "hakerl@example.at",
  },
};

/** The mail server's part of the page: the sign-in with Microsoft has a "Speichern" too. */
const mailSection = () => within(screen.getByRole("region", { name: "E-Mail-Server" }));

/** The server as the page talks to it; PUT stores what it gets. */
function systemApi(
  start: SystemInfo,
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  let info = start;
  return mockApi({
    me: ADMIN,
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      if (call.path === "/system" && call.method === "GET") return { body: info };
      if (call.path === "/system/app" && call.method === "PUT") {
        info = { ...info, publicUrl: (call.body as { publicUrl: string }).publicUrl };
        return { body: info };
      }
      if (call.path === "/system/mail" && call.method === "PUT") {
        const { password, ...mail } = call.body as UpdateMailSettingsRequest;
        info = {
          ...info,
          mail: {
            ...mail,
            hasPassword: password !== undefined || (info.mail?.hasPassword ?? false),
            passwordHint: password?.slice(-4) ?? info.mail?.passwordHint ?? null,
          },
        };
        return { body: info };
      }
      if (call.path === "/system/mail" && call.method === "DELETE") {
        info = { ...info, mail: null };
        return { body: info };
      }
      if (call.path === "/system/mail/test" && call.method === "POST") {
        return { body: { to: ADMIN.email } };
      }
      if (call.path === "/system/push" && call.method === "PUT") {
        const body = call.body as { enabled?: boolean; subject?: string };
        info = {
          ...info,
          push: {
            ...info.push,
            enabled: body.enabled ?? info.push.enabled,
            publicKey: info.push.publicKey ?? "B".repeat(87),
            subject: body.subject ?? info.push.subject ?? `mailto:${ADMIN.email}`,
          },
        };
        return { body: info };
      }
      if (call.path === "/system/push/keys" && call.method === "POST") {
        info = { ...info, push: { ...info.push, publicKey: "C".repeat(87), devices: 0 } };
        return { body: info };
      }
      return undefined;
    },
  });
}

describe("Einstellungen → System (D4)", () => {
  it("is a section of the settings for admins only", async () => {
    systemApi(empty);
    renderApp("/settings/appearance");
    const sections = await screen.findByRole("navigation", { name: "Bereiche" });
    expect(within(sections).getByRole("link", { name: "System" })).toHaveAttribute(
      "href",
      "/settings/system",
    );
  });

  it("shows the version and stores the address of the app as typed", async () => {
    const user = userEvent.setup();
    const { calls } = systemApi(empty);
    renderApp("/settings/system");
    expect(await screen.findByText("Hakerl 1.3.0")).toBeInTheDocument();
    const address = screen.getByRole("textbox", { name: "Adresse" });
    // One field: it saves with Enter and when it is left; no button.
    await user.type(address, "hakerl.example.at{Enter}");
    // Without https:// it is refused here, with words.
    expect(address).toHaveAccessibleDescription(/https:\/\/ oder http:\/\//);
    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
    await user.clear(address);
    await user.type(address, "https://hakerl.example.at");
    await user.tab();
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: "/system/app",
        body: { publicUrl: "https://hakerl.example.at" },
      });
    });
    expect(await screen.findByText("Gespeichert")).toBeInTheDocument();
  });

  it("stores the mail server; the password shows only how it ends", async () => {
    const user = userEvent.setup();
    const { calls } = systemApi(empty);
    renderApp("/settings/system");
    expect(
      await screen.findByText("Es ist noch kein E-Mail-Server eingerichtet."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test-E-Mail an mich senden" })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Server" }), "mail.example.at");
    await user.click(mailSection().getByRole("radio", { name: "TLS" }));
    // The usual port goes along with the encryption.
    expect(mailSection().getByRole("textbox", { name: "Port" })).toHaveValue("465");
    await user.type(mailSection().getByRole("textbox", { name: "Benutzer" }), "hakerl@example.at");
    await user.type(mailSection().getByLabelText("Passwort"), "geheim-5678");
    await user.type(
      screen.getByRole("textbox", { name: "Adresse des Absenders" }),
      "hakerl@example.at",
    );
    await user.click(mailSection().getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: "/system/mail",
        body: {
          host: "mail.example.at",
          port: 465,
          security: "TLS",
          user: "hakerl@example.at",
          password: "geheim-5678",
          fromName: "Hakerl",
          fromAddress: "hakerl@example.at",
        },
      });
    });
    // The field is empty again; below it stands how the stored password ends.
    expect(mailSection().getByLabelText("Passwort")).toHaveValue("");
    expect(mailSection().getByLabelText("Passwort")).toHaveAccessibleDescription(
      "Gespeichert, endet auf …5678. Leer lassen, um es zu behalten.",
    );
  });

  it("keeps the stored password when the field stays empty, and refuses wrong fields", async () => {
    const user = userEvent.setup();
    const { calls } = systemApi(stored);
    renderApp("/settings/system");
    const host = await screen.findByRole("textbox", { name: "Server" });
    await user.clear(host);
    await user.type(host, "mail example");
    const port = mailSection().getByRole("textbox", { name: "Port" });
    await user.clear(port);
    await user.type(port, "99999");
    await user.click(mailSection().getByRole("button", { name: "Speichern" }));
    expect(host).toHaveAccessibleDescription(/ohne Leerzeichen/);
    expect(port).toHaveAccessibleDescription("Gib eine Zahl von 1 bis 65535 ein.");
    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
    await user.clear(host);
    await user.type(host, "mail.example.at");
    await user.clear(port);
    await user.type(port, "587");
    // The same server with another sender: the stored password stays.
    const name = screen.getByRole("textbox", { name: "Name des Absenders" });
    await user.clear(name);
    await user.type(name, "Hakerl Büro");
    await user.click(mailSection().getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(calls.find((call) => call.path === "/system/mail")?.body).toEqual({
        host: "mail.example.at",
        port: 587,
        security: "STARTTLS",
        user: "hakerl@example.at",
        fromName: "Hakerl Büro",
        fromAddress: "hakerl@example.at",
      });
    });
  });

  it("asks for the password again for another server, as the server insists", async () => {
    const user = userEvent.setup();
    const { calls } = systemApi(stored);
    renderApp("/settings/system");
    const host = await screen.findByRole("textbox", { name: "Server" });
    await user.clear(host);
    await user.type(host, "smtp.example.at");
    await user.click(mailSection().getByRole("button", { name: "Speichern" }));
    const password = mailSection().getByLabelText("Passwort");
    expect(password).toHaveAccessibleDescription(
      /Der Server oder die Anmeldung hat sich geändert. Gib das Passwort neu ein./,
    );
    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
    await user.type(password, "ein-neues-passwort-9876");
    await user.click(mailSection().getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(calls.find((call) => call.path === "/system/mail")?.body).toMatchObject({
        host: "smtp.example.at",
        password: "ein-neues-passwort-9876",
      });
    });
  });

  it("names no end of a short stored password", async () => {
    systemApi({ ...stored, mail: stored.mail && { ...stored.mail, passwordHint: null } });
    renderApp("/settings/system");
    await screen.findByRole("region", { name: "E-Mail-Server" });
    expect(await mailSection().findByLabelText("Passwort")).toHaveAccessibleDescription(
      "Gespeichert. Leer lassen, um es zu behalten.",
    );
  });

  it("sends the test mail and says where it went, or why it did not go out", async () => {
    const user = userEvent.setup();
    let fail = false;
    systemApi(stored, (call) =>
      call.path === "/system/mail/test" && fail
        ? {
            status: 502,
            body: { statusCode: 502, code: "MAIL_TEST_FAILED", reason: "SMTP 535" },
          }
        : undefined,
    );
    renderApp("/settings/system");
    const test = await screen.findByRole("button", { name: "Test-E-Mail an mich senden" });
    // Nothing changed yet: "Speichern" is locked.
    expect(mailSection().getByRole("button", { name: "Speichern" })).toBeDisabled();
    await user.click(test);
    expect(
      await screen.findByText(
        `Test-E-Mail an ${ADMIN.email} gesendet. Sie sollte in wenigen Minuten ankommen.`,
      ),
    ).toBeInTheDocument();
    fail = true;
    await user.click(test);
    expect(
      await screen.findByText(/^Die Test-E-Mail ging nicht hinaus \(SMTP 535\)\./),
    ).toBeInTheDocument();
    // The sentence of the earlier success is gone.
    expect(screen.queryByText(/gesendet\. Sie sollte/)).not.toBeInTheDocument();
  });

  it("removes the mail server in two steps", async () => {
    const user = userEvent.setup();
    const { calls } = systemApi(stored);
    renderApp("/settings/system");
    await user.click(await screen.findByRole("button", { name: "E-Mail-Server entfernen" }));
    await user.click(screen.getByRole("button", { name: "Wirklich entfernen" }));
    await waitFor(() => {
      expect(calls).toContainEqual({ method: "DELETE", path: "/system/mail", body: undefined });
    });
    expect(
      await screen.findByText("Es ist noch kein E-Mail-Server eingerichtet."),
    ).toBeInTheDocument();
  });

  it("asks for a password only with a user, and says that none can be stored without APP_SECRET", async () => {
    systemApi({ ...empty, secretConfigured: false });
    renderApp("/settings/system");
    expect(await screen.findByText(/lässt sich kein Passwort speichern/)).toBeInTheDocument();
    expect(mailSection().queryByLabelText("Passwort")).not.toBeInTheDocument();
    await userEvent.setup().type(mailSection().getByRole("textbox", { name: "Benutzer" }), "x");
    expect(mailSection().queryByLabelText("Passwort")).not.toBeInTheDocument();
  });
});

describe("push under Einstellungen → System (D5)", () => {
  it("switches push on; then the contact and new keys after a question", async () => {
    const user = userEvent.setup();
    const { calls } = systemApi(empty);
    renderApp("/settings/system");
    const push = await screen.findByRole("switch", { name: "Push-Nachrichten" });
    expect(push).toHaveAccessibleDescription(
      "Aus. Beim ersten Einschalten erzeugt der Server seine Schlüssel.",
    );
    expect(screen.queryByRole("textbox", { name: "Kontakt für die Push-Dienste" })).toBeNull();
    await user.click(push);
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: "/system/push",
        body: { enabled: true },
      });
    });
    const contact = await screen.findByRole("textbox", { name: "Kontakt für die Push-Dienste" });
    expect(contact).toHaveValue(`mailto:${ADMIN.email}`);
    await user.click(screen.getByRole("button", { name: "Neue Schlüssel erzeugen" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Neue Schlüssel erzeugen?" });
    // "Abbrechen" has the focus: Enter answers no.
    expect(within(dialog).getByRole("button", { name: "Abbrechen" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Neu erzeugen" }));
    await waitFor(() => {
      expect(calls).toContainEqual({ method: "POST", path: "/system/push/keys", body: undefined });
    });
  });
});
