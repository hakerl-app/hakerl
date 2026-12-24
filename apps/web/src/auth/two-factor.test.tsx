import type { AdminUser, TwoFactorPolicy, TwoFactorStatus } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { signOut } from "@/test/sign-out";

// Two-factor sign-in in the interface (I4). The rules (codes, tickets, locks, the public
// mode) are tested in apps/api/test/two-factor.http.spec.ts and public-mode.http.spec.ts.

const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const SETUP = {
  secret: SECRET,
  uri: `otpauth://totp/Hakerl:anna%40example.com?secret=${SECRET}&issuer=Hakerl`,
};
const CODES = ["k7m2p-x9rqa", "b3n8w-t5hjc", "f6d4s-g2vke"];

describe("signing in with a second factor (I4)", () => {
  function loginApi(second: (call: MockCall) => { status?: number; body?: unknown }) {
    const api = mockApi({
      me: null,
      handler: (call) => {
        if (call.path === "/auth/login") return { status: 202, body: { next: "SECOND_FACTOR" } };
        if (call.path === "/auth/login/second-factor") {
          const answer = second(call);
          if ((answer.status ?? 200) === 200) api.setMe(TEST_USER);
          return answer;
        }
        return undefined;
      },
    });
    return api;
  }
  async function enterPassword(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByLabelText("E-Mail-Adresse"), "anna@example.com");
    await user.type(screen.getByLabelText("Passwort"), "ein-langes-passwort");
    await user.click(screen.getByRole("button", { name: "Anmelden" }));
    return screen.findByRole("heading", { level: 1, name: "Zweiter Schritt" });
  }

  it("asks for the code after the right password, and opens the app with it", async () => {
    const user = userEvent.setup();
    const api = loginApi(() => ({ body: TEST_USER }));
    renderApp("/planned");
    await enterPassword(user);
    // Nobody is signed in yet: the app stays closed.
    expect(screen.queryByRole("navigation", { name: "Hauptmenü" })).not.toBeInTheDocument();
    const code = screen.getByLabelText("Code");
    expect(code).toHaveFocus();
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    expect(code).toHaveAccessibleDescription(/Wiederherstellungscodes/);
    // V1: the button is not locked; without a code a click says so at the field.
    await user.click(screen.getByRole("button", { name: "Anmelden" }));
    expect(code).toBeInvalid();
    expect(code).toHaveAccessibleDescription(/Bitte gib den Code ein/);
    expect(code).toHaveFocus();

    await user.type(code, "287 082");
    await user.click(screen.getByRole("button", { name: "Anmelden" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Geplant" })).toBeInTheDocument();
    expect(api.calls).toContainEqual({
      method: "POST",
      path: "/auth/login/second-factor",
      body: { code: "287 082" },
    });
  });

  it("says so when the code is wrong, and lets the user try again", async () => {
    const user = userEvent.setup();
    let tries = 0;
    loginApi(() => {
      tries += 1;
      return tries === 1
        ? { status: 401, body: { statusCode: 401, code: "INVALID_CODE" } }
        : { body: TEST_USER };
    });
    renderApp("/planned");
    await enterPassword(user);
    await user.type(screen.getByLabelText("Code"), "000000");
    await user.click(screen.getByRole("button", { name: "Anmelden" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Der Code stimmt nicht.");
    await user.clear(screen.getByLabelText("Code"));
    // A recovery code works in the same field.
    await user.type(screen.getByLabelText("Code"), "k7m2p-x9rqa");
    await user.click(screen.getByRole("button", { name: "Anmelden" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Geplant" })).toBeInTheDocument();
  });

  it("leads back to e-mail address and password when the sign-in took too long", async () => {
    const user = userEvent.setup();
    loginApi(() => ({ status: 401, body: { statusCode: 401, code: "LOGIN_EXPIRED" } }));
    renderApp("/planned");
    await enterPassword(user);
    await user.type(screen.getByLabelText("Code"), "287082");
    await user.click(screen.getByRole("button", { name: "Anmelden" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Bitte beginne noch einmal/);
    await user.click(screen.getByRole("button", { name: "Zurück zur Anmeldung" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeInTheDocument();
    // The password is not kept on the page.
    expect(screen.getByLabelText("Passwort")).toHaveValue("");
    expect(screen.getByLabelText("E-Mail-Adresse")).toHaveValue("anna@example.com");
  });
});

describe("a second factor that is mandatory (I4)", () => {
  function forcedApi(start: Partial<TwoFactorStatus> = {}) {
    let status: TwoFactorStatus = {
      enabled: false,
      required: true,
      available: true,
      recoveryCodesLeft: 0,
      ...start,
    };
    return mockApi({
      handler: (call) => {
        if (call.path === "/auth/two-factor" && call.method === "GET") return { body: status };
        if (call.path === "/auth/two-factor/setup") return { body: SETUP };
        if (call.path === "/auth/two-factor/enable") {
          const { code } = call.body as { code: string };
          if (code !== "287082") {
            return { status: 400, body: { statusCode: 400, code: "INVALID_CODE" } };
          }
          status = { ...status, enabled: true, recoveryCodesLeft: CODES.length };
          return { body: { recoveryCodes: CODES } };
        }
        return undefined;
      },
    });
  }

  it("keeps the app closed until the second factor is set up", async () => {
    const user = userEvent.setup();
    const { calls } = forcedApi();
    renderApp("/planned");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Zwei-Faktor-Anmeldung einrichten" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Hauptmenü" })).not.toBeInTheDocument();
    // The secret, as a picture for the camera and as text for typing.
    expect(
      await screen.findByRole("img", {
        name: "QR-Code mit dem Geheimnis für die Authenticator-App",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ")).toBeInTheDocument();
    expect(calls.filter((call) => call.path === "/auth/two-factor/setup")).toHaveLength(1);

    const code = screen.getByLabelText("Code");
    await waitFor(() => {
      expect(code).toHaveFocus();
    });
    await user.type(code, "111111");
    await user.click(screen.getByRole("button", { name: "Einschalten" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Der Code stimmt nicht.");
    await user.clear(code);
    await user.type(code, "287082");
    await user.click(screen.getByRole("button", { name: "Einschalten" }));

    // The recovery codes, once; the app opens when the user says they are noted.
    const title = await screen.findByRole("heading", { name: "Deine Wiederherstellungscodes" });
    expect(title).toHaveFocus();
    const list = within(title.closest("section")!).getAllByRole("listitem");
    expect(list.map((item) => item.textContent)).toEqual(CODES);
    expect(screen.queryByRole("navigation", { name: "Hauptmenü" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ich habe die Codes gesichert" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Geplant" })).toBeInTheDocument();
  });

  it("says who can help when the server cannot store a second factor, and offers the way out", async () => {
    const user = userEvent.setup();
    const { calls } = forcedApi({ available: false });
    renderApp("/planned");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Am Server fehlt APP_SECRET/);
    expect(calls.some((call) => call.path === "/auth/two-factor/setup")).toBe(false);
    await signOut(user);
    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeInTheDocument();
  });

  it("does not show the setup page to somebody who needs none", async () => {
    mockApi();
    renderApp("/two-factor-setup");
    expect(await screen.findByRole("navigation", { name: "Hauptmenü" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Zwei-Faktor-Anmeldung einrichten" }),
    ).not.toBeInTheDocument();
  });
});

describe("Einstellungen → Sicherheit: Zwei-Faktor-Anmeldung (I4)", () => {
  function settingsApi(start: Partial<TwoFactorStatus> = {}) {
    let status: TwoFactorStatus = {
      enabled: false,
      required: false,
      available: true,
      recoveryCodesLeft: 0,
      ...start,
    };
    return mockApi({
      handler: (call) => {
        if (call.path === "/auth/sessions") return { body: [] };
        if (call.path === "/auth/two-factor" && call.method === "GET") return { body: status };
        if (call.path === "/auth/two-factor/setup") {
          const { password } = call.body as { password?: string };
          if (status.enabled && password !== "ein-langes-passwort") {
            return { status: 400, body: { statusCode: 400, code: "WRONG_PASSWORD" } };
          }
          return { body: SETUP };
        }
        if (call.path === "/auth/two-factor/enable") {
          status = { ...status, enabled: true, recoveryCodesLeft: CODES.length };
          return { body: { recoveryCodes: CODES } };
        }
        if (call.path === "/auth/two-factor/recovery-codes") {
          status = { ...status, recoveryCodesLeft: CODES.length };
          return { body: { recoveryCodes: CODES } };
        }
        if (call.path === "/auth/two-factor/disable") {
          status = { ...status, enabled: false, recoveryCodesLeft: 0 };
          return { status: 204 };
        }
        return undefined;
      },
    });
  }
  const area = () => screen.findByRole("region", { name: "Zwei-Faktor-Anmeldung" });

  it("sets it up on request: secret, first code, recovery codes", async () => {
    const user = userEvent.setup();
    const { calls } = settingsApi();
    renderApp("/settings/security");
    const section = await area();
    expect(await within(section).findByText("Aus")).toBeVisible();
    // Nothing is asked of the server before the user wants a second factor.
    expect(calls.some((call) => call.path === "/auth/two-factor/setup")).toBe(false);
    await user.click(within(section).getByRole("button", { name: "Einrichten" }));
    // The first second factor needs no password again.
    expect(await within(section).findByRole("img", { name: /QR-Code/ })).toBeInTheDocument();
    expect(calls.find((call) => call.path === "/auth/two-factor/setup")?.body).toEqual({});
    // "Kopieren" for what is handed on (V15): the secret goes to the clipboard as one word,
    // and the button says "Kopiert" for a moment.
    const copySecret = within(section).getByRole("button", { name: "Kopieren: Geheimnis" });
    await user.click(copySecret);
    const secret = within(section)
      .getByText(/^[A-Z2-7 ]{16,}$/)
      .textContent.replaceAll(" ", "");
    expect(secret.length).toBeGreaterThanOrEqual(16);
    expect(await navigator.clipboard.readText()).toBe(secret);
    await waitFor(() => {
      // The name follows what the button says in sight.
      expect(copySecret).toHaveAccessibleName("Kopiert: Geheimnis");
    });
    expect(
      within(section)
        .getAllByRole("status")
        .map((node) => node.textContent),
    ).toContain("Kopiert");
    const tokenReads = () =>
      calls.filter((call) => call.method === "GET" && call.path === "/auth/tokens").length;
    const before = tokenReads();
    await user.type(within(section).getByLabelText("Code"), "287082");
    await user.click(within(section).getByRole("button", { name: "Einschalten" }));
    expect(
      await within(section).findByRole("heading", { name: "Deine Wiederherstellungscodes" }),
    ).toHaveFocus();
    // A new second factor ends every access token (F5): the list below asks anew.
    await waitFor(() => {
      expect(tokenReads()).toBeGreaterThan(before);
    });
    // The second factor counts from here on: the status above the codes says "An" at once,
    // not "Aus" next to the codes of a second factor that is on (V16).
    expect(await within(section).findByText("An")).toBeVisible();
    expect(within(section).queryByText("Aus")).not.toBeInTheDocument();
    expect(
      within(section).queryByText(/Bei der Anmeldung reicht dein Passwort/),
    ).not.toBeInTheDocument();
    // The codes go to the clipboard too, one per line (V15).
    const copyCodes = within(section).getByRole("button", { name: "Kopieren: Codes" });
    await user.click(copyCodes);
    expect(await navigator.clipboard.readText()).toBe(
      within(section)
        .getAllByRole("listitem")
        .map((entry) => entry.textContent)
        .join("\n"),
    );
    await waitFor(() => {
      expect(copyCodes).toHaveAccessibleName("Kopiert: Codes");
    });
    // They can be saved as a file: what they are for, the codes, and nothing on the account.
    const files: File[] = [];
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: (file: File) => {
          files.push(file);
          return "blob:codes";
        },
        revokeObjectURL: () => undefined,
      }),
    );
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockReturnValue();
    await user.click(within(section).getByRole("button", { name: "Herunterladen" }));
    expect(clicked).toHaveBeenCalledOnce();
    expect(files[0]?.name).toBe("hakerl-wiederherstellungscodes.txt");
    const text = (await files[0]?.text()) ?? "";
    for (const code of CODES) expect(text).toContain(`\n${code}\n`);
    expect(text).not.toContain(TEST_USER.email);
    expect(text).not.toContain(SECRET);
    clicked.mockRestore();
    vi.unstubAllGlobals();
    await user.click(within(section).getByRole("button", { name: "Ich habe die Codes gesichert" }));
    // Back at the status, which says "on" now.
    expect(await within(section).findByText("An")).toBeVisible();
    expect(within(section).getByText("Du hast noch 3 Wiederherstellungscodes.")).toBeVisible();
    expect(within(section).queryByRole("heading", { name: /Wiederherstellungscodes/ })).toBeNull();
  });

  it("leaves everything as it was when the setup is cancelled", async () => {
    const user = userEvent.setup();
    const { calls } = settingsApi();
    renderApp("/settings/security");
    const section = await area();
    await user.click(await within(section).findByRole("button", { name: "Einrichten" }));
    await within(section).findByRole("img", { name: /QR-Code/ });
    await user.click(within(section).getByRole("button", { name: "Abbrechen" }));
    expect(within(section).getByRole("button", { name: "Einrichten" })).toHaveFocus();
    expect(within(section).getByText("Aus")).toBeVisible();
    expect(calls.some((call) => call.path === "/auth/two-factor/enable")).toBe(false);
  });

  it("asks for the password before a second factor in use moves or gets new codes", async () => {
    const user = userEvent.setup();
    const { calls } = settingsApi({ enabled: true, recoveryCodesLeft: 1 });
    renderApp("/settings/security");
    const section = await area();
    expect(
      await within(section).findByText("Du hast noch 1 Wiederherstellungscode."),
    ).toBeVisible();

    await user.click(
      within(section).getByRole("button", { name: "Auf ein anderes Gerät umziehen" }),
    );
    expect(calls.some((call) => call.path === "/auth/two-factor/setup")).toBe(false);
    await user.type(within(section).getByLabelText("Aktuelles Passwort"), "falsch-geraten!");
    await user.click(within(section).getByRole("button", { name: "Weiter" }));
    expect(await within(section).findByText("Das aktuelle Passwort ist falsch.")).toBeVisible();
    await user.clear(within(section).getByLabelText("Aktuelles Passwort"));
    await user.type(within(section).getByLabelText("Aktuelles Passwort"), "ein-langes-passwort");
    await user.click(within(section).getByRole("button", { name: "Weiter" }));
    expect(await within(section).findByRole("img", { name: /QR-Code/ })).toBeInTheDocument();
    await user.click(within(section).getByRole("button", { name: "Abbrechen" }));

    await user.click(within(section).getByRole("button", { name: "Neue Wiederherstellungscodes" }));
    const password = within(section).getByLabelText("Aktuelles Passwort");
    expect(password).toHaveFocus();
    expect(password).toHaveAccessibleDescription("Die bisherigen Codes gelten danach nicht mehr.");
    await user.type(password, "ein-langes-passwort");
    await user.click(within(section).getByRole("button", { name: "Neue Wiederherstellungscodes" }));
    expect(
      await within(section).findByRole("heading", { name: "Deine Wiederherstellungscodes" }),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.path === "/auth/two-factor/recovery-codes")?.body).toEqual({
      password: "ein-langes-passwort",
    });
    await user.click(within(section).getByRole("button", { name: "Ich habe die Codes gesichert" }));
    expect(
      await within(section).findByText("Du hast noch 3 Wiederherstellungscodes."),
    ).toBeVisible();
    expect(
      within(section).getByRole("button", { name: "Neue Wiederherstellungscodes" }),
    ).toHaveFocus();
  });

  it("switches it off with password and code where it is voluntary", async () => {
    const user = userEvent.setup();
    const { calls } = settingsApi({ enabled: true, recoveryCodesLeft: 10 });
    renderApp("/settings/security");
    const section = await area();
    await user.click(await within(section).findByRole("button", { name: "Abschalten" }));
    const submit = within(section).getByRole("button", { name: "Abschalten" });
    expect(submit).toBeDisabled();
    await user.type(within(section).getByLabelText("Aktuelles Passwort"), "ein-langes-passwort");
    await user.type(within(section).getByLabelText("Code"), "287082");
    await user.click(submit);
    expect(await within(section).findByText("Aus")).toBeVisible();
    expect(calls.find((call) => call.path === "/auth/two-factor/disable")?.body).toEqual({
      password: "ein-langes-passwort",
      code: "287082",
    });
    await waitFor(() => {
      expect(within(section).getByRole("button", { name: "Einrichten" })).toHaveFocus();
    });
  });

  it("offers no way to switch it off where it is mandatory, and says so", async () => {
    settingsApi({ enabled: true, required: true, recoveryCodesLeft: 10 });
    renderApp("/settings/security");
    const section = await area();
    expect(
      await within(section).findByText(
        "Die Zwei-Faktor-Anmeldung ist hier für alle Pflicht und lässt sich nicht abschalten.",
      ),
    ).toBeVisible();
    expect(within(section).queryByRole("button", { name: "Abschalten" })).not.toBeInTheDocument();
    expect(
      within(section).getByRole("button", { name: "Auf ein anderes Gerät umziehen" }),
    ).toBeInTheDocument();
  });

  it("says why nothing can be set up while the server has no APP_SECRET", async () => {
    settingsApi({ available: false });
    renderApp("/settings/security");
    const section = await area();
    expect(await within(section).findByText(/Am Server fehlt APP_SECRET/)).toBeVisible();
    expect(within(section).queryByRole("button", { name: "Einrichten" })).not.toBeInTheDocument();
  });
});

describe("Einstellungen → Benutzer: Zwei-Faktor (I4)", () => {
  const ADMIN = { ...TEST_USER, role: "ADMIN" as const };
  const account = (n: number, name: string, twoFactor: boolean): AdminUser => ({
    id: n === 1 ? TEST_USER.id : `018f0000-0000-7000-8000-00000000000${String(n)}`,
    email: `${name.split(" ")[0]?.toLowerCase() ?? "x"}@example.com`,
    name,
    initials: "XX",
    role: n === 1 ? "ADMIN" : "MEMBER",
    disabled: false,
    mustChangePassword: false,
    lockedUntil: null,
    twoFactor,
    microsoft: false,
    createdAt: "2026-11-25T09:00:00.000Z",
  });
  function adminApi(start: Partial<TwoFactorPolicy> = {}) {
    let policy: TwoFactorPolicy = {
      required: false,
      requiredBySetting: false,
      publicMode: false,
      ...start,
    };
    let users = [account(1, "Anna Kern", false), account(2, "Max Steiner", true)];
    return mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.path === "/users" && call.method === "GET") return { body: users };
        if (call.path === "/auth/policy" && call.method === "GET") return { body: policy };
        if (call.path === "/auth/policy" && call.method === "PUT") {
          const { twoFactorRequired } = call.body as { twoFactorRequired: boolean };
          policy = {
            ...policy,
            requiredBySetting: twoFactorRequired,
            required: twoFactorRequired || policy.publicMode,
          };
          return { body: policy };
        }
        if (call.method === "DELETE" && call.path.endsWith("/two-factor")) {
          users = users.map((entry) =>
            call.path.includes(entry.id) ? { ...entry, twoFactor: false } : entry,
          );
          return { status: 204 };
        }
        return undefined;
      },
    });
  }

  it("lets an admin make the second factor mandatory for everybody", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi();
    // The rule has its own page under the administration (V26).
    renderApp("/settings/sign-in");
    const box = await screen.findByRole("switch", {
      name: "Zwei-Faktor-Anmeldung für alle zur Pflicht machen",
    });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(/Das gilt auch für dich\./);
    await user.click(box);
    await waitFor(() => {
      expect(box).toBeChecked();
    });
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/auth/policy",
      body: { twoFactorRequired: true },
    });
  });

  it("says that the public mode decides, whatever the switch shows", async () => {
    adminApi({ required: true, publicMode: true });
    renderApp("/settings/sign-in");
    expect(await screen.findByText(/Der öffentliche Modus ist an/)).toBeVisible();
  });

  it("shows who has a second factor and takes it off after a question", async () => {
    const user = userEvent.setup();
    const { calls } = adminApi();
    renderApp("/settings/users");
    const list = within(await screen.findByRole("list", { name: "Benutzer" }));
    const max = list.getByText("Max Steiner").closest("li")!;
    const anna = list.getByText("Anna Kern").closest("li")!;
    expect(within(max).getByText("Zwei-Faktor")).toBeVisible();
    expect(within(anna).queryByText("Zwei-Faktor")).not.toBeInTheDocument();
    // The entry stands in the menu of the row, and only for somebody who has a second factor.
    await user.click(within(anna).getByRole("button", { name: "Menü für Anna Kern" }));
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "Zwei-Faktor zurücksetzen" })).toBeNull();
    await user.keyboard("{Escape}");

    await user.click(within(max).getByRole("button", { name: "Menü für Max Steiner" }));
    await user.click(await screen.findByRole("menuitem", { name: "Zwei-Faktor zurücksetzen" }));
    // Nothing happens before the question is answered.
    const question = await screen.findByRole("alertdialog", {
      name: "Zwei-Faktor-Anmeldung von Max Steiner zurücksetzen?",
    });
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await user.click(within(question).getByRole("button", { name: "Zurücksetzen" }));
    await waitFor(() => {
      expect(within(max).queryByText("Zwei-Faktor")).not.toBeInTheDocument();
    });
    expect(calls).toContainEqual({
      method: "DELETE",
      path: "/users/018f0000-0000-7000-8000-000000000002/two-factor",
      body: undefined,
    });
  });
});
