import type { AiCallInfo, AiCallPage, AiSettingsInfo, AiUsage } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { formatCost, formatUsdExact } from "./amount";
import { choose, offered } from "@/test/select";

// K7 in the interface: Einstellungen → KI, "Verbrauch". The sums themselves, the months and
// who may see them are tested in apps/api/test/ai-usage.http.spec.ts.

const ADMIN = { ...TEST_USER, role: "ADMIN" as const };
const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const settings: AiSettingsInfo = {
  enabled: true,
  hasKey: true,
  keyHint: "9f3a",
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
  spentUsd: 3.4215,
  budgetState: "OK",
};
const november: AiUsage = {
  month: "2026-11",
  months: ["2026-11", "2026-10"],
  total: { calls: 14, inputTokens: 123_456, outputTokens: 7890, webSearches: 0, costUsd: 3.4215 },
  users: [
    {
      user: max,
      calls: 12,
      inputTokens: 120_000,
      outputTokens: 7000,
      webSearches: 0,
      costUsd: 3.42,
    },
    { user: null, calls: 2, inputTokens: 3456, outputTokens: 890, webSearches: 0, costUsd: 0.0015 },
  ],
  functions: [
    {
      function: "ELABORATE",
      calls: 5,
      inputTokens: 100_000,
      outputTokens: 6000,
      webSearches: 0,
      costUsd: 3.4,
    },
    {
      function: "DAY_PLAN",
      calls: 9,
      inputTokens: 23_456,
      outputTokens: 1890,
      webSearches: 0,
      costUsd: 0.0215,
    },
  ],
};
const october: AiUsage = {
  month: "2026-10",
  months: ["2026-11", "2026-10"],
  total: { calls: 0, inputTokens: 0, outputTokens: 0, webSearches: 0, costUsd: 0 },
  users: [],
  functions: [],
};
const call = (n: number, extra: Partial<AiCallInfo> = {}): AiCallInfo => ({
  id: ID(n),
  at: "2026-11-27T13:05:00.000Z",
  user: max,
  function: "DAY_PLAN",
  model: "claude-haiku-5-5",
  inputTokens: 1234,
  outputTokens: 456,
  webSearches: 0,
  costUsd: 0.00035,
  outcome: "OK",
  ...extra,
});

function usageApi(pages: Record<string, AiCallPage> = {}, delay?: (call: MockCall) => number) {
  return mockApi({
    me: ADMIN,
    ...(delay ? { delay } : {}),
    handler: (request: MockCall) => {
      if (request.method !== "GET") return undefined;
      if (request.path === "/ai/settings") return { body: settings };
      if (request.path === "/ai/usage" || request.path === "/ai/usage?month=2026-11") {
        return { body: november };
      }
      if (request.path === "/ai/usage?month=2026-10") return { body: october };
      if (request.path.startsWith("/ai/usage/calls")) {
        return { body: pages[request.path] ?? { calls: [], next: null } };
      }
      return undefined;
    },
  });
}

const usageSection = () => screen.findByRole("region", { name: "Verbrauch" });

describe("Einstellungen → KI: Verbrauch (K7)", () => {
  it("shows the month in all, per person and per function, written out", async () => {
    const user = userEvent.setup();
    usageApi();
    renderApp("/settings/ai?tab=usage");
    const area = await usageSection();
    expect(await within(area).findByLabelText("Monat")).toHaveAttribute("data-value", "2026-11");
    expect(await offered(user, within(area).getByLabelText("Monat"))).toEqual([
      "November 2026",
      "Oktober 2026",
    ]);
    // The sum of the month: cost, calls, tokens.
    expect(
      within(area).getByText(
        (_text, node) =>
          node?.tagName === "P" &&
          /^3,42\s\$ · 14 Aufrufe · 123\.456 Token Eingabe, 7\.890 Token Ausgabe$/.test(
            node.textContent,
          ),
      ),
    ).toBeVisible();
    const rows = within(area).getAllByRole("listitem");
    // A person, an account that is gone, then the functions.
    expect(rows[0]).toHaveTextContent(
      /^Max Steiner12 Aufrufe · 120\.000 Token Eingabe, 7\.000 Token Ausgabe3,42\s\$$/,
    );
    expect(rows[1]).toHaveTextContent(/^Gelöschtes Konto2 Aufrufe · .*0,0015\s\$$/);
    expect(rows[2]).toHaveTextContent(/^Aufgabe ausarbeiten5 Aufrufe/);
    expect(rows[3]).toHaveTextContent(/^Tagesplan9 Aufrufe · .*0,0215\s\$$/);
  });

  it("lists the calls with time, model, tokens, cost and how they ended, and loads more", async () => {
    const user = userEvent.setup();
    const { calls } = usageApi({
      "/ai/usage/calls?month=2026-11": {
        calls: [
          call(11),
          call(10, { function: "SUMMARY", user: null, outcome: "TIMEOUT", costUsd: 0.00008 }),
        ],
        next: ID(10),
      },
      [`/ai/usage/calls?month=2026-11&before=${ID(10)}`]: {
        calls: [call(9, { function: "PROJECT", model: "claude-sonnet-5-5", outcome: "INVALID" })],
        next: null,
      },
    });
    renderApp("/settings/ai?tab=usage");
    const area = await usageSection();
    const first = await within(area).findByText(/^Tagesplan · Max Steiner$/);
    const row = first.closest("li");
    // 13:05 UTC is 14:05 in Vienna, the time zone of the user.
    expect(row).toHaveTextContent(
      /27\.11\.26, 14:05 · claude-haiku-5-5 · 1\.234 Token Eingabe, 456 Token Ausgabe · Fertig/,
    );
    expect(row).toHaveTextContent(/0,00035\s\$/);
    expect(
      within(area)
        .getByText(/^Zusammenfassen · Gelöschtes Konto$/)
        .closest("li"),
    ).toHaveTextContent(/Zeitüberschreitung/);
    expect(within(area).queryByText(/^Projekt erzeugen · /)).not.toBeInTheDocument();

    await user.click(within(area).getByRole("button", { name: "Weitere laden" }));
    expect(
      (await within(area).findByText(/^Projekt erzeugen · Max Steiner$/)).closest("li"),
    ).toHaveTextContent(/claude-sonnet-5-5 · .* · Ungültige Antwort/);
    // The log has ended: nothing more to load.
    await waitFor(() => {
      expect(within(area).queryByRole("button", { name: "Weitere laden" })).not.toBeInTheDocument();
    });
    expect(calls.filter((request) => request.path.startsWith("/ai/usage/calls"))).toHaveLength(2);
  });

  it("shows another month on request, and says so when nothing was used", async () => {
    const user = userEvent.setup();
    const { calls } = usageApi();
    renderApp("/settings/ai?tab=usage");
    const area = await usageSection();
    await choose(user, await within(area).findByLabelText("Monat"), "Oktober 2026");
    expect(await within(area).findByText("In diesem Monat gab es keine KI-Aufrufe.")).toBeVisible();
    expect(within(area).queryByText("Je Benutzer")).not.toBeInTheDocument();
    expect(calls.map((request) => request.path)).toContain("/ai/usage?month=2026-10");
  });

  it("keeps the choice of the month in place, and in focus, while another month loads", async () => {
    const user = userEvent.setup();
    usageApi({}, (call) => (call.path === "/ai/usage?month=2026-10" ? 150 : 0));
    renderApp("/settings/ai?tab=usage");
    const area = await usageSection();
    const select = await within(area).findByLabelText("Monat");
    await choose(user, select, "Oktober 2026");
    // The answer is on its way: the choice shows what was chosen and stays where it is.
    expect(within(area).getByLabelText("Monat")).toBe(select);
    expect(select).toHaveAttribute("data-value", "2026-10");
    expect(select).toHaveFocus();
    expect(await within(area).findByText("In diesem Monat gab es keine KI-Aufrufe.")).toBeVisible();
    expect(within(area).getByLabelText("Monat")).toBe(select);
    expect(select).toHaveFocus();
  });

  it("writes small amounts to the last place the log keeps", () => {
    expect(formatUsdExact(0.00035, "de")).toMatch(/^0,00035\s\$$/);
    expect(formatUsdExact(3.42, "de")).toMatch(/^3,42\s\$$/);
    expect(formatUsdExact(0, "de")).toMatch(/^0,00\s\$$/);
    expect(formatUsdExact(0.00035, "en")).toBe("$0.00035");
    // From one dollar on cents are enough; below that a sum must not read "0,00 $".
    expect(formatCost(3.4215, "de")).toMatch(/^3,42\s\$$/);
    expect(formatCost(0.004442, "de")).toMatch(/^0,004442\s\$$/);
    expect(formatCost(0, "de")).toMatch(/^0,00\s\$$/);
  });
});
