import type { TimeReport } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

const ACME = "019a0000-0000-7000-8000-000000000001";
const report: TimeReport = {
  from: "2026-12-01",
  to: "2026-12-31",
  groupBy: "customer",
  minutes: 200,
  entries: 4,
  rows: [
    { id: ACME, name: "ACME", minutes: 150, entries: 3 },
    { id: null, name: null, minutes: 50, entries: 1 },
  ],
  choices: {
    customers: [{ id: ACME, name: "ACME" }],
    projects: [],
    people: [{ id: "p1", name: "Anna Kern" }],
  },
};

function reportApi(answer: (params: URLSearchParams) => TimeReport) {
  const asked: URLSearchParams[] = [];
  mockApi({
    handler: (call: MockCall) => {
      if (!call.path.startsWith("/reports/time")) return undefined;
      const params = new URLSearchParams(call.path.split("?")[1]);
      asked.push(params);
      return { body: answer(params) };
    },
  });
  return asked;
}

describe("Auswertung → Zeit (A19)", () => {
  it("shows the sum and each row with its time and share in words", async () => {
    reportApi(() => report);
    renderApp("/reports/time");
    const part = within(await screen.findByRole("region", { name: "Insgesamt 3 Std. 20 Min." }));
    const [first, second] = part.getAllByRole("listitem");
    expect(first).toHaveTextContent(/ACME2 Std\. 30 Min\.75\s%, 3 Einträge/);
    expect(second).toHaveTextContent(/Ohne Kunde50 Min\.25\s%, 1 Eintrag/);
  });

  it("asks for what is chosen, and the export follows the filters", async () => {
    const user = userEvent.setup();
    const asked = reportApi(() => report);
    renderApp("/reports/time?von=2026-11-01&bis=2026-11-30");
    await screen.findByText("ACME");
    expect(asked[0]?.get("from")).toBe("2026-11-01");
    expect(asked[0]?.get("groupBy")).toBe("customer");

    await choose(user, screen.getByRole("combobox", { name: "Kunde" }), "ACME");
    await choose(user, screen.getByRole("combobox", { name: "Zusammenfassen nach" }), "Person");
    await waitFor(() => {
      expect(asked.at(-1)?.get("groupBy")).toBe("person");
    });
    expect(asked.at(-1)?.get("customerId")).toBe(ACME);
    const file = screen.getByRole("link", { name: "Als Tabelle herunterladen (CSV)" });
    expect(file).toHaveAttribute(
      "href",
      `/api/reports/time/export?from=2026-11-01&to=2026-11-30&customerId=${ACME}`,
    );
  });

  it("offers two dates for an own period", async () => {
    const user = userEvent.setup();
    reportApi(() => report);
    renderApp("/reports");
    const period = await screen.findByRole("combobox", { name: "Zeitraum" });
    expect(period).toHaveTextContent("Dieser Monat");
    expect(screen.queryByLabelText("Von")).toBeNull();
    await choose(user, period, "Eigener Zeitraum");
    expect(await screen.findByLabelText("Von")).toBeVisible();
    expect(screen.getByLabelText("Bis")).toBeVisible();
  });

  it("says what to do when there is no time", async () => {
    reportApi(() => ({ ...report, minutes: 0, entries: 0, rows: [] }));
    renderApp("/reports/time");
    expect(
      await screen.findByRole("heading", { name: "Keine Zeit in diesem Zeitraum" }),
    ).toBeVisible();
    expect(screen.queryByRole("link", { name: /herunterladen/ })).toBeNull();
  });
});
