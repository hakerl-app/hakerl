import type { AiCheck, AiSettingsInfo, ProjectDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { formatAmount, formatUsd, parseAmount } from "./amount";
import { choose, offered } from "@/test/select";

// K6 in the interface: Einstellungen → KI for admins, and the AI switch of a project. The
// rules behind it (who may change what, the key never leaves the server) are tested in
// apps/api/test/ai-settings.http.spec.ts.

const ADMIN = { ...TEST_USER, role: "ADMIN" as const };
const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";
const defaults: AiSettingsInfo = {
  enabled: false,
  hasKey: false,
  keyHint: null,
  secretConfigured: true,
  monthlyBudgetUsd: 20,
  dailyLimit: 30,
  perMinuteLimit: 6,
  maxInputChars: 8000,
  allowImages: false,
  allowVoice: false,
  webSearch: { allowed: false, maxSearches: 3, pricePerThousandUsd: 10, domains: [] },
  models: {
    ELABORATE: "claude-sonnet-5-5",
    PROJECT: "claude-sonnet-5-5",
    SUMMARY: "claude-haiku-5-5",
    DAY_PLAN: "claude-haiku-5-5",
    SHRED: "claude-haiku-5-5",
    RISK: "claude-sonnet-5-5",
    TASKS_TEXT: "claude-sonnet-5-5",
    TASKS_IMAGE: "claude-sonnet-5-5",
    MERGE: "claude-sonnet-5-5",
    HANDOVER: "claude-sonnet-5-5",
    PROJECT_EXTEND: "claude-sonnet-5-5",
    PROJECT_STATUS: "claude-sonnet-5-5",
  },
  prices: {
    "claude-sonnet-5-5": { input: 2, output: 10 },
    "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  },
  month: "2026-11",
  spentUsd: 0,
  budgetState: "OK",
};

/** The AI settings as the server keeps them; changes are merged like the API does. */
function aiApi(
  start: Partial<AiSettingsInfo> = {},
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  let settings: AiSettingsInfo = { ...defaults, ...start };
  return mockApi({
    me: ADMIN,
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      if (call.path === "/ai/settings" && call.method === "GET") return { body: settings };
      if (call.path === "/ai/settings" && call.method === "PUT") {
        const { webSearch, ...change } = call.body as Partial<AiSettingsInfo>;
        settings = {
          ...settings,
          ...change,
          webSearch: { ...settings.webSearch, ...webSearch },
        };
        return { body: settings };
      }
      if (call.path === "/ai/settings/key" && call.method === "PUT") {
        const { apiKey } = call.body as { apiKey: string };
        settings = { ...settings, hasKey: true, keyHint: apiKey.slice(-4) };
        return { body: settings };
      }
      if (call.path === "/ai/settings/key" && call.method === "DELETE") {
        settings = { ...settings, hasKey: false, keyHint: null };
        return { body: settings };
      }
      return undefined;
    },
  });
}

const section = (name: string) => screen.findByRole("region", { name });

describe("amounts typed by people (K6)", () => {
  it("reads comma and point alike, and nothing that is no number", () => {
    expect(parseAmount("20")).toBe(20);
    expect(parseAmount(" 12,5 ")).toBe(12.5);
    expect(parseAmount("0.10")).toBe(0.1);
    expect(parseAmount("0")).toBe(0);
    for (const bad of ["", "-1", "1,2,3", "1.000,50", "zwölf", "1e3", "12 $", ","]) {
      expect(parseAmount(bad), bad).toBeNull();
    }
  });

  it("writes amounts the way the language does", () => {
    expect(formatAmount(0.1, "de")).toBe("0,1");
    expect(formatAmount(12.5, "en")).toBe("12.5");
    expect(formatAmount(1000, "de")).toBe("1000");
    expect(formatUsd(3.42, "de")).toMatch(/^3,42\s\$$/);
  });
});

describe("Verbindung prüfen (I12)", () => {
  it("names the result of every model and of the web search, with what to do", async () => {
    const user = userEvent.setup();
    aiApi({ hasKey: true, keyHint: "9f3a" }, (call) =>
      call.path === "/ai/settings/check" && call.method === "POST"
        ? {
            body: {
              models: [
                { model: "claude-haiku-5-5", state: "OK" },
                { model: "claude-sonnet-5-5", state: "REJECTED" },
              ],
              webSearch: "REJECTED",
              costUsd: 0.02,
            } satisfies AiCheck,
          }
        : undefined,
    );
    renderApp("/settings/ai");
    const general = within(await section("Allgemein"));
    await user.click(general.getByRole("button", { name: "Verbindung prüfen" }));
    expect(await general.findByText("claude-haiku-5-5 antwortet.")).toBeVisible();
    expect(general.getByText(/^claude-sonnet-5-5: Anthropic kennt das Modell nicht/)).toBeVisible();
    expect(general.getByText(/^Websuche: Anthropic lehnt die Suche ab/)).toBeVisible();
    expect(general.getByText(/^Die Prüfung hat 0,02\s\$ gekostet/)).toBeVisible();
  });

  it("is offered once a key is stored, and says when it was asked too often", async () => {
    const user = userEvent.setup();
    aiApi({ hasKey: false }, (call) =>
      call.path === "/ai/settings/check"
        ? { status: 429, body: { code: "CHECK_RATE_LIMITED", message: "zu oft" } }
        : undefined,
    );
    renderApp("/settings/ai");
    const general = within(await section("Allgemein"));
    expect(general.queryByRole("button", { name: "Verbindung prüfen" })).toBeNull();
    await user.click(general.getByRole("button", { name: "Schlüssel hinterlegen" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText("Neuer Schlüssel"), "sk-ant-test-9f3a");
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await user.click(await general.findByRole("button", { name: "Verbindung prüfen" }));
    expect(await general.findByText(/^Zu viele Prüfungen in kurzer Zeit/)).toBeVisible();
  });
});

describe("Einstellungen → KI (K6)", () => {
  it("does not exist for a member, and nothing is asked of the server", async () => {
    const { calls } = mockApi();
    renderApp("/settings/ai");
    expect(await screen.findByText("Diese Seite gibt es nicht.")).toBeInTheDocument();
    expect(calls.map((call) => call.path)).not.toContain("/ai/settings");
    const sections = screen.getByRole("navigation", { name: "Bereiche" });
    expect(within(sections).queryByRole("link", { name: "KI" })).not.toBeInTheDocument();
  });

  it("is a section of the settings for admins", async () => {
    aiApi();
    renderApp("/settings/ai");
    expect(await screen.findByRole("heading", { level: 2, name: "KI" })).toBeInTheDocument();
    const sections = screen.getByRole("navigation", { name: "Bereiche" });
    expect(within(sections).getByRole("link", { name: "KI" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("has four sub-pages behind one switch, each with one button „Speichern“ at most (V25, V11)", async () => {
    const user = userEvent.setup();
    aiApi({ enabled: true, hasKey: true, keyHint: "9f3a" }, (call) =>
      call.path.startsWith("/ai/usage")
        ? { body: { month: "2026-11", months: ["2026-11"], total: { calls: 0 } } }
        : undefined,
    );
    renderApp("/settings/ai");
    const tabs = await screen.findByRole("radiogroup", { name: "Unterseite" });
    expect(
      within(tabs)
        .getAllByRole("radio")
        .map((radio) => radio.parentElement?.textContent),
    ).toEqual(["Allgemein", "Budget", "Modelle", "Verbrauch"]);
    // It opens with "Allgemein": the switch, the key and how the budget stands.
    expect(within(tabs).getByRole("radio", { name: "Allgemein" })).toBeChecked();
    const general = await section("Allgemein");
    expect(within(general).getByRole("switch", { name: "KI-Funktionen" })).toBeInTheDocument();
    expect(within(general).getByText("API-Schlüssel")).toBeInTheDocument();
    expect(within(general).getByRole("meter")).toBeInTheDocument();
    expect(within(general).queryByRole("button", { name: "Speichern" })).toBeNull();

    for (const [name, field] of [
      ["Budget", "Monatsbudget in US-Dollar"],
      ["Modelle", "Aufgabe ausarbeiten"],
      ["Verbrauch", "Monat"],
    ] as const) {
      await user.click(within(tabs).getByRole("radio", { name }));
      const page = await section(name);
      expect(await within(page).findByLabelText(field)).toBeInTheDocument();
      // One sub-page at a time, and never more than one button "Speichern".
      expect(screen.queryByRole("region", { name: "Allgemein" })).toBeNull();
      expect(
        within(page).queryAllByRole("button", { name: /speichern/i }).length,
      ).toBeLessThanOrEqual(1);
    }
    // No button names what it saves: there is one form per sub-page.
    expect(screen.queryByRole("button", { name: /\S speichern/i })).toBeNull();
  });

  it("leads from the state of the budget to the sub-page „Budget“, with the focus in its field", async () => {
    const user = userEvent.setup();
    aiApi();
    renderApp("/settings/ai");
    await user.click(await screen.findByRole("button", { name: "Budget ändern" }));
    const page = await section("Budget");
    expect(screen.getByRole("radio", { name: "Budget" })).toBeChecked();
    // The button is gone with its sub-page: the focus goes where the budget is changed
    // (review of step 4).
    await waitFor(() => {
      expect(within(page).getByLabelText("Monatsbudget in US-Dollar")).toHaveFocus();
    });
  });

  it("keeps what was typed on a sub-page when another one is looked at in between (review of step 4)", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/settings/ai?tab=budget");
    const daily = within(await section("Budget")).getByLabelText("Aufrufe je Benutzer und Tag");
    await user.clear(daily);
    await user.type(daily, "12");
    await user.click(screen.getByRole("radio", { name: "Modelle" }));
    await section("Modelle");
    await user.click(screen.getByRole("radio", { name: "Budget" }));
    const again = within(await section("Budget"));
    expect(again.getByLabelText("Aufrufe je Benutzer und Tag")).toHaveValue("12");
    expect(again.getByRole("button", { name: "Speichern" })).toBeEnabled();
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("switches the AI on at once, and says how it stands in words", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/settings/ai");
    const box = await screen.findByRole("switch", { name: "KI-Funktionen" });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription("Die KI ist aus. Niemand sieht einen KI-Knopf.");

    await user.click(box);
    expect(calls).toContainEqual({ method: "PUT", path: "/ai/settings", body: { enabled: true } });
    await waitFor(() => {
      expect(box).toBeChecked();
    });
    // On, but without a key nobody can use it: the page says so.
    expect(box).toHaveAccessibleDescription(/kein Schlüssel gespeichert/);
  });

  it("says that the AI is on once switch and key are there", async () => {
    aiApi({ enabled: true, hasKey: true, keyHint: "9f3a" });
    renderApp("/settings/ai");
    const box = await screen.findByRole("switch", { name: "KI-Funktionen" });
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleDescription("Die KI ist an.");
  });

  it("takes a new key, forgets it at once and shows only its last characters", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/settings/ai");
    const area = await section("Allgemein");
    expect(within(area).getByText("Es ist kein Schlüssel gespeichert.")).toBeInTheDocument();
    // The field opens in a dialog; nothing of a form stands on the page before (V12).
    expect(screen.queryByLabelText("Neuer Schlüssel")).toBeNull();
    const open = within(area).getByRole("button", { name: "Schlüssel hinterlegen" });
    await user.click(open);
    const dialog = await screen.findByRole("dialog", { name: "API-Schlüssel" });
    const field = within(dialog).getByLabelText("Neuer Schlüssel");
    expect(field).toHaveFocus();
    // Typed like a password, and kept away from password managers.
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAttribute("autocomplete", "off");
    const save = within(dialog).getByRole("button", { name: "Speichern" });
    expect(save).toBeDisabled();

    await user.type(field, `  ${KEY} `);
    await user.click(save);
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/ai/settings/key",
      body: { apiKey: KEY },
    });
    expect(
      await within(area).findByText("Gespeichert, endet auf „9f3a“. Er verlässt den Server nicht."),
    ).toBeInTheDocument();
    // The dialog is closed, the focus is back in the row, and the key stands nowhere on the page.
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(within(area).getByRole("button", { name: "Schlüssel ersetzen" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(KEY);
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(await within(area).findByText("Gespeichert")).toBeInTheDocument();
  });

  it("keeps the key nowhere in the page's memory of requests once it is stored (review of step 4)", async () => {
    const user = userEvent.setup();
    aiApi();
    const { queryClient } = renderApp("/settings/ai");
    const area = await section("Allgemein");
    await user.click(within(area).getByRole("button", { name: "Schlüssel hinterlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "API-Schlüssel" });
    await user.type(within(dialog).getByLabelText("Neuer Schlüssel"), KEY);
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await within(area).findByText(/endet auf „9f3a“/);
    await waitFor(() => {
      expect(
        JSON.stringify(
          queryClient
            .getMutationCache()
            .getAll()
            .map((entry) => entry.state),
        ),
      ).not.toContain(KEY);
    });
  });

  it("removes the key in two steps", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi({ enabled: true, hasKey: true, keyHint: "9f3a" });
    renderApp("/settings/ai");
    const area = await section("Allgemein");
    await user.click(within(area).getByRole("button", { name: "Schlüssel löschen" }));
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
    await user.click(within(area).getByRole("button", { name: "Wirklich löschen" }));
    expect(calls).toContainEqual({ method: "DELETE", path: "/ai/settings/key", body: undefined });
    expect(await within(area).findByText("Es ist kein Schlüssel gespeichert.")).toBeInTheDocument();
    expect(
      within(area).queryByRole("button", { name: "Schlüssel löschen" }),
    ).not.toBeInTheDocument();
  });

  it("says so when the server has no APP_SECRET, and takes no key", async () => {
    aiApi({ secretConfigured: false });
    renderApp("/settings/ai");
    const area = await section("Allgemein");
    expect(within(area).getByText(/Am Server fehlt APP_SECRET/)).toBeInTheDocument();
    expect(within(area).getByRole("button", { name: "Schlüssel hinterlegen" })).toBeDisabled();
  });

  it("shows why a key could not be stored", async () => {
    const user = userEvent.setup();
    aiApi({}, (call) =>
      call.path === "/ai/settings/key"
        ? { status: 409, body: { statusCode: 409, code: "AI_SECRET_MISSING" } }
        : undefined,
    );
    renderApp("/settings/ai");
    const area = await section("Allgemein");
    await user.click(within(area).getByRole("button", { name: "Schlüssel hinterlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "API-Schlüssel" });
    const field = within(dialog).getByLabelText("Neuer Schlüssel");
    await user.type(field, KEY);
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("alert")).toHaveTextContent(/Am Server fehlt APP_SECRET/);
    });
    // What was typed is still there for another try, and is not written into the message.
    expect(field).toHaveValue(KEY);
    expect(within(dialog).getByRole("alert")).not.toHaveTextContent(KEY);
    // Closed without saving, the dialog forgets what was typed.
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await user.click(within(area).getByRole("button", { name: "Schlüssel hinterlegen" }));
    expect(within(await screen.findByRole("dialog")).getByLabelText("Neuer Schlüssel")).toHaveValue(
      "",
    );
    expect(within(screen.getByRole("dialog")).queryByText(/Am Server fehlt/)).toBeNull();
  });

  it("shows what the month has cost, in words too", async () => {
    aiApi({ spentUsd: 16, budgetState: "WARNING" });
    renderApp("/settings/ai");
    const area = await section("Budget im November 2026");
    // The number large, then what it is measured against (V18).
    expect(
      within(area).getByText(
        (_text, node) =>
          node?.tagName === "P" && /^16,00\s\$ von 20,00\s\$ verbraucht$/.test(node.textContent),
      ),
    ).toBeInTheDocument();
    const meter = within(area).getByRole("meter", { name: "Verbrauchtes Budget" });
    expect(meter).toHaveAttribute("aria-valuenow", "80");
    expect(meter).toHaveAttribute("aria-valuetext", "80 Prozent des Budgets verbraucht");
    expect(meter.querySelector("[data-fill]")).toHaveStyle({ width: "80%" });
    expect(
      within(area).getByText("Mehr als 80 % des Budgets sind verbraucht."),
    ).toBeInTheDocument();
  });

  it("says that the AI is blocked when the budget is reached", async () => {
    aiApi({ spentUsd: 20.5, budgetState: "REACHED" });
    renderApp("/settings/ai");
    const area = await section("Budget im November 2026");
    expect(
      within(area).getByText("Das Budget ist erreicht. Die KI ist bis zum Monatsende gesperrt."),
    ).toBeInTheDocument();
    expect(within(area).getByRole("meter")).toHaveAttribute("aria-valuenow", "100");
  });

  it("shows no filling while nothing is spent (V18)", async () => {
    aiApi({ spentUsd: 0 });
    renderApp("/settings/ai");
    const area = await section("Budget im November 2026");
    const meter = within(area).getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "0");
    expect(meter.querySelector("[data-fill]")).toHaveStyle({ width: "0%" });
    // The track is the well, the filling the accent.
    expect(meter).toHaveClass("bg-well");
    expect(meter.querySelector("[data-fill]")).toHaveClass("bg-primary");
    expect(within(area).getByText("Das Budget reicht.")).toBeInTheDocument();
  });

  it("saves budget and limits as numbers, with a comma as people type it", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/settings/ai?tab=budget");
    const area = await section("Budget");
    const budget = within(area).getByLabelText("Monatsbudget in US-Dollar");
    const daily = within(area).getByLabelText("Aufrufe je Benutzer und Tag");
    const chars = within(area).getByLabelText("Zeichen je Aufruf");
    expect(budget).toHaveValue("20");
    expect(daily).toHaveValue("30");
    expect(chars).toHaveValue("8000");
    // Nothing is changed yet: the one button of the form is locked (V11).
    const save = within(area).getByRole("button", { name: "Speichern" });
    expect(save).toBeDisabled();

    await user.clear(budget);
    await user.type(budget, "12,5");
    await user.clear(daily);
    await user.type(daily, "5");
    await user.click(save);
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/ai/settings",
      body: { monthlyBudgetUsd: 12.5, dailyLimit: 5, perMinuteLimit: 6, maxInputChars: 8000 },
    });
    expect(await within(area).findByText("Gespeichert")).toBeInTheDocument();
    // Saved: what stands in the fields is what is stored, so the button is locked again.
    await waitFor(() => {
      expect(save).toBeDisabled();
    });
  });

  it("takes every amount with two decimals, whatever the computer makes of it", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/settings/ai?tab=budget");
    const area = await section("Budget");
    const budget = within(area).getByLabelText("Monatsbudget in US-Dollar");
    const save = within(area).getByRole("button", { name: "Speichern" });
    // 19.99 times 100 is 1998.9999999999998 for a computer: still two decimals.
    for (const good of ["19,99", "0,07", "8,95", "1.15", "4,35"]) {
      await user.clear(budget);
      await user.type(budget, good);
      expect(budget, good).toBeValid();
      expect(save, good).toBeEnabled();
    }
    await user.clear(budget);
    await user.type(budget, "19,99");
    await user.click(save);
    expect(
      calls.find((call) => call.method === "PUT" && call.path === "/ai/settings")?.body,
    ).toMatchObject({ monthlyBudgetUsd: 19.99 });
    // Three decimals are still one too many.
    await user.clear(budget);
    await user.type(budget, "19,999");
    expect(budget).toBeInvalid();
  });

  it("names what is wrong with a value at its field and does not send it", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/settings/ai?tab=budget");
    const area = await section("Budget");
    const save = within(area).getByRole("button", { name: "Speichern" });
    const budget = within(area).getByLabelText("Monatsbudget in US-Dollar");
    for (const bad of ["zwanzig", "-5", "1,005"]) {
      await user.clear(budget);
      await user.type(budget, bad);
      expect(budget).toBeInvalid();
      expect(budget).toHaveAccessibleDescription(/höchstens zwei Stellen nach dem Komma/);
      expect(save).toBeDisabled();
    }
    await user.clear(budget);
    await user.type(budget, "20");
    expect(budget).toBeValid();
    const daily = within(area).getByLabelText("Aufrufe je Benutzer und Tag");
    await user.clear(daily);
    await user.type(daily, "0");
    expect(daily).toBeInvalid();
    expect(save).toBeDisabled();
    const chars = within(area).getByLabelText("Zeichen je Aufruf");
    await user.clear(daily);
    await user.type(daily, "30");
    await user.clear(chars);
    await user.type(chars, "100");
    expect(chars).toBeInvalid();
    expect(save).toBeDisabled();
    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
  });

  it("lets a function use only a model of the price list", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/settings/ai?tab=models");
    const area = await section("Modelle");
    const elaborate = within(area).getByLabelText("Aufgabe ausarbeiten");
    expect(elaborate).toHaveAttribute("data-value", "claude-sonnet-5-5");
    expect(await offered(user, elaborate)).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5"]);
    // Both models are in use: they cannot leave the list.
    expect(within(area).getAllByText("wird verwendet")).toHaveLength(2);
    expect(
      within(area).queryByRole("button", { name: /^Aus der Preisliste entfernen/ }),
    ).toBeNull();

    // A new model goes into the price list first, with its prices …
    await user.type(within(area).getByLabelText("Weiteres Modell"), "claude-opus-5-5");
    await user.click(within(area).getByRole("button", { name: "In die Preisliste" }));
    const input = within(area).getByLabelText("Preis der Eingabe für claude-opus-5-5");
    const output = within(area).getByLabelText("Preis der Ausgabe für claude-opus-5-5");
    await user.clear(input);
    await user.type(input, "4");
    await user.clear(output);
    await user.type(output, "20");
    // … and can then be chosen.
    await choose(user, elaborate, "claude-opus-5-5");
    await user.click(within(area).getByRole("button", { name: "Speichern" }));
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/ai/settings",
      body: {
        models: { ...defaults.models, ELABORATE: "claude-opus-5-5" },
        prices: { ...defaults.prices, "claude-opus-5-5": { input: 4, output: 20 } },
      },
    });
    expect(await within(area).findByText("Gespeichert")).toBeInTheDocument();
  });

  it("removes a model that no function uses, and refuses names and prices that are none", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi({
      prices: { ...defaults.prices, "claude-opus-5-5": { input: 4, output: 20 } },
    });
    renderApp("/settings/ai?tab=models");
    const area = await section("Modelle");
    const save = within(area).getByRole("button", { name: "Speichern" });

    // A name that is in the list already, or that is no name.
    const added = within(area).getByLabelText("Weiteres Modell");
    const add = within(area).getByRole("button", { name: "In die Preisliste" });
    await user.type(added, "claude-opus-5-5");
    expect(added).toHaveAccessibleDescription(/steht schon in der Preisliste/);
    expect(add).toBeDisabled();
    await user.clear(added);
    await user.type(added, "claude opus");
    expect(added).toHaveAccessibleDescription(/ohne Leerzeichen/);
    expect(add).toBeDisabled();
    await user.clear(added);

    // A price that is no number blocks saving and is marked at its field.
    const input = within(area).getByLabelText("Preis der Eingabe für claude-haiku-5-5");
    expect(input).toHaveValue("0,1");
    await user.clear(input);
    await user.type(input, "billig");
    expect(input).toBeInvalid();
    expect(save).toBeDisabled();
    expect(within(area).getByText(/Jeder Preis ist eine Zahl ab 0/)).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, "0,25");
    expect(save).toBeEnabled();

    // The model nobody uses leaves the list.
    await user.click(
      within(area).getByRole("button", { name: "Aus der Preisliste entfernen: claude-opus-5-5" }),
    );
    await user.click(save);
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/ai/settings",
      body: {
        models: defaults.models,
        prices: {
          "claude-sonnet-5-5": { input: 2, output: 10 },
          "claude-haiku-5-5": { input: 0.25, output: 0.5 },
        },
      },
    });
  });

  it("shows the answer of the server when a model has no price after all", async () => {
    const user = userEvent.setup();
    aiApi({}, (call) =>
      call.path === "/ai/settings" && call.method === "PUT"
        ? { status: 400, body: { statusCode: 400, code: "AI_PRICE_MISSING" } }
        : undefined,
    );
    renderApp("/settings/ai?tab=models");
    const area = await section("Modelle");
    const save = within(area).getByRole("button", { name: "Speichern" });
    // Nothing is changed yet: the button is locked (V11).
    expect(save).toBeDisabled();
    const input = within(area).getByLabelText("Preis der Eingabe für claude-haiku-5-5");
    await user.clear(input);
    await user.type(input, "0,2");
    await user.click(save);
    await waitFor(() => {
      expect(within(area).getByRole("alert")).toHaveTextContent(/fehlt der Preis/);
    });
  });
});

describe("the AI switch in the settings of a project (K6)", () => {
  const ID = "018f0000-0000-7000-8000-000000000005";
  const project: ProjectDetails = {
    id: ID,
    name: "Kunden-Onboarding",
    kind: "PROJECT",
    visibility: "PRIVATE",
    defaultRole: "EDIT",
    owner: { id: TEST_USER.id, name: TEST_USER.name, initials: TEST_USER.initials },
    customer: null,
    role: "OWNER",
    archivedAt: null,
    shares: [],
  };
  function projectApi(options: {
    blockedBy?: "OFF" | null;
    canChange?: boolean;
    enabled?: boolean;
    archived?: boolean;
  }) {
    let enabled = options.enabled ?? true;
    return mockApi({
      handler: (call) => {
        if (call.path === `/projects/${ID}/ai` && call.method === "PUT") {
          enabled = (call.body as { enabled: boolean }).enabled;
          return { body: { enabled, canChange: true } };
        }
        if (call.method !== "GET") return undefined;
        if (call.path === `/projects/${ID}`) {
          return {
            body: { ...project, archivedAt: options.archived ? "2026-11-20T08:00:00.000Z" : null },
          };
        }
        if (call.path === "/projects") return { body: [project] };
        if (call.path === "/ai/status") {
          const blockedBy = options.blockedBy ?? null;
          return { body: { available: blockedBy === null, blockedBy, remainingToday: 30 } };
        }
        if (call.path === `/projects/${ID}/ai`) {
          return { body: { enabled, canChange: options.canChange ?? true } };
        }
        if (
          ["/directory/users", "/teams", "/customers?status=ACTIVE", "/folders"].includes(call.path)
        ) {
          return { body: [] };
        }
        return undefined;
      },
    });
  }

  it("is not shown while the AI is off for everybody, and is not asked for", async () => {
    const { calls } = projectApi({ blockedBy: "OFF" });
    renderApp(`/projects/${ID}/settings`);
    await screen.findByRole("region", { name: "Freigabe" });
    await waitFor(() => {
      expect(calls.map((call) => call.path)).toContain("/ai/status");
    });
    expect(screen.queryByRole("region", { name: "KI" })).not.toBeInTheDocument();
    expect(calls.map((call) => call.path)).not.toContain(`/projects/${ID}/ai`);
  });

  it("lets the owner switch the AI off for the project, at once", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi({});
    renderApp(`/projects/${ID}/settings`);
    const area = await screen.findByRole("region", { name: "KI" });
    const box = within(area).getByRole("switch", { name: "KI für dieses Projekt erlauben" });
    expect(box).toBeChecked();
    await user.click(box);
    expect(calls).toContainEqual({
      method: "PUT",
      path: `/projects/${ID}/ai`,
      body: { enabled: false },
    });
    await waitFor(() => {
      expect(box).not.toBeChecked();
    });
  });

  it("tells somebody who may not change it how it stands", async () => {
    projectApi({ canChange: false, enabled: false });
    renderApp(`/projects/${ID}/settings`);
    const area = await screen.findByRole("region", { name: "KI" });
    expect(within(area).queryByRole("switch")).not.toBeInTheDocument();
    expect(area).toHaveTextContent("Die KI ist für dieses Projekt ausgeschaltet.");
    expect(area).toHaveTextContent("Das ändert der Besitzer oder ein Admin.");
  });

  it("is not offered in an archived project", async () => {
    projectApi({ archived: true });
    renderApp(`/projects/${ID}/settings`);
    await screen.findByRole("region", { name: "Freigabe" });
    expect(screen.queryByRole("region", { name: "KI" })).not.toBeInTheDocument();
  });
});

describe("more than text: images and speech input (K12, K13)", () => {
  it("are off, say where things go, and switch at once for the admin", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/settings/ai");
    const group = within(await screen.findByRole("group", { name: "Mehr als Text" }));
    const images = group.getByRole("switch", { name: "Bilder an die KI erlauben" });
    const voice = group.getByRole("switch", { name: "Spracheingabe erlauben" });
    expect(images).not.toBeChecked();
    expect(voice).not.toBeChecked();
    expect(images).toHaveAccessibleDescription(/geht an Anthropic\. Anhänge gehen nie an die KI\./);
    expect(voice).toHaveAccessibleDescription(/Die Spracherkennung macht der Browser/);
    await user.click(images);
    await user.click(voice);
    await waitFor(() => {
      expect(
        calls
          .filter((call) => call.method === "PUT" && call.path === "/ai/settings")
          .map((call) => call.body),
      ).toEqual([{ allowImages: true }, { allowVoice: true }]);
    });
    expect(images).toBeChecked();
    expect(voice).toBeChecked();
  });
});

describe("web search (K10)", () => {
  it("is off; allowed, its limits appear and are saved together", async () => {
    const user = userEvent.setup();
    const { calls } = aiApi();
    renderApp("/settings/ai");
    const group = within(await screen.findByRole("group", { name: "Mehr als Text" }));
    const web = group.getByRole("switch", { name: "Websuche erlauben" });
    expect(web).not.toBeChecked();
    expect(web).toHaveAccessibleDescription(/Suchwörter gehen über Anthropic/);
    expect(group.queryByRole("form")).not.toBeInTheDocument();
    await user.click(web);
    const form = within(await group.findByRole("form", { name: "Grenzen der Websuche" }));
    const save = form.getByRole("button", { name: "Speichern" });
    expect(save).toBeDisabled();

    const searches = form.getByLabelText("Suchen je Aufruf, höchstens");
    await user.clear(searches);
    await user.type(searches, "11");
    expect(searches).toHaveAccessibleDescription("Bitte eine ganze Zahl von 1 bis 10 eingeben.");
    await user.clear(searches);
    await user.type(searches, "2");
    const sites = form.getByLabelText("Nur auf diesen Seiten suchen");
    await user.type(sites, "https://Learn.Microsoft.com/{enter}unsinn");
    expect(sites).toHaveAccessibleDescription(/„unsinn“ ist keine Adresse/);
    expect(save).toBeDisabled();
    await user.type(sites, ".example");
    await user.click(save);
    await waitFor(() => {
      expect(
        calls
          .filter((call) => call.method === "PUT" && call.path === "/ai/settings")
          .map((call) => call.body),
      ).toEqual([
        { webSearch: { allowed: true } },
        {
          webSearch: {
            maxSearches: 2,
            pricePerThousandUsd: 10,
            domains: ["learn.microsoft.com", "unsinn.example"],
          },
        },
      ]);
    });
  });
});
