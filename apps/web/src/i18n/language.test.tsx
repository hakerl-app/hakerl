import type { CurrentUser } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import i18n from "./index";
import { deviceLanguage, storeLanguage } from "./device-language";

// The switch "DE | EN" (J8): on the pages before the app for this device, in the app for the
// account.

const browser = (language: string) => {
  Object.defineProperty(navigator, "language", { value: language, configurable: true });
};
afterEach(() => {
  browser("de-AT");
});

/** A server that keeps the language of the account. */
function server(start: CurrentUser | null) {
  let account = start ?? TEST_USER;
  const api = mockApi({
    me: start,
    handler: (call) => {
      if (call.path === "/auth/login") {
        api.setMe(account);
        return { body: account };
      }
      if (call.path === "/profile") {
        account = { ...account, ...(call.body as Partial<CurrentUser>) };
        api.setMe(account);
        return { body: account };
      }
      return undefined;
    },
  });
  return api;
}
const saved = (api: ReturnType<typeof server>) =>
  api.calls.filter((call) => call.path === "/profile").map((call) => call.body);

describe("the language before the sign-in (J8)", () => {
  it("follows the browser until somebody chooses, then this device", () => {
    expect(deviceLanguage()).toBe("de");
    browser("en-US");
    expect(deviceLanguage()).toBe("en");
    browser("fr");
    expect(deviceLanguage()).toBe("de");
    storeLanguage("en");
    expect(deviceLanguage()).toBe("en");
    localStorage.setItem("hakerl.language", "<script>");
    expect(deviceLanguage()).toBe("de");
  });

  it("changes on the sign-in page and goes into the account with the sign-in", async () => {
    const user = userEvent.setup();
    const api = server(null);
    renderApp("/planned");
    await screen.findByRole("heading", { level: 1, name: "Anmelden" });
    const choice = screen.getByRole("radiogroup", { name: "Sprache" });
    expect(within(choice).getByRole("radio", { name: "Deutsch" })).toBeChecked();

    await user.click(within(choice).getByRole("radio", { name: "English" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en-GB");
    expect(localStorage.getItem("hakerl.language")).toBe("en");

    await user.type(screen.getByLabelText("E-mail address"), "anna@example.com");
    await user.type(screen.getByLabelText("Password"), "ein-langes-passwort");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Planned" })).toBeInTheDocument();
    await waitFor(() => {
      expect(saved(api)).toEqual([{ language: "en" }]);
    });
  });

  it("shows the language of the account when nobody chose on the sign-in page", async () => {
    storeLanguage("en");
    await i18n.changeLanguage("en-GB");
    const api = server(TEST_USER);
    renderApp("/planned");
    expect(await screen.findByRole("heading", { level: 1, name: "Geplant" })).toBeInTheDocument();
    expect(localStorage.getItem("hakerl.language")).toBe("de");
    expect(saved(api)).toEqual([]);
  });
});

describe("the language in the app (J8)", () => {
  it("switches in the sidebar at once and saves it in the account", async () => {
    const user = userEvent.setup();
    const api = server(TEST_USER);
    renderApp("/planned");
    await screen.findByRole("heading", { level: 1, name: "Geplant" });
    await user.click(screen.getByRole("radio", { name: "English" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Planned" })).toBeInTheDocument();
    expect(saved(api)).toEqual([{ language: "en" }]);

    await user.click(screen.getByRole("radio", { name: "Deutsch" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Geplant" })).toBeInTheDocument();
    expect(saved(api)).toEqual([{ language: "en" }, { language: "de" }]);
    // Days, times and numbers follow, English the British way.
    expect(i18n.language).toBe("de");
  });

  it("goes back when the server does not take the change", async () => {
    const user = userEvent.setup();
    mockApi({
      handler: (call) => (call.path === "/profile" ? { status: 500, body: {} } : undefined),
    });
    renderApp("/planned");
    await screen.findByRole("heading", { level: 1, name: "Geplant" });
    await user.click(screen.getByRole("radio", { name: "English" }));
    await waitFor(() => {
      expect(i18n.language).toBe("de");
    });
    expect(screen.getByRole("heading", { level: 1, name: "Geplant" })).toBeInTheDocument();
  });

  it("stands in full under Einstellungen → Darstellung", async () => {
    server(TEST_USER);
    renderApp("/settings");
    await screen.findByRole("heading", { level: 2, name: "Darstellung" });
    const group = screen.getByRole("group", { name: "Sprache" });
    expect(within(group).getByText("English")).toBeVisible();
    expect(within(group).getByText(/auch für E-Mails und Push/)).toBeVisible();
  });
});
