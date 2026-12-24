import type { WeekReport, WeekReportTask } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import i18n from "@/i18n";
import { type MockCall, mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { weekName, weekReportText } from "./week-report-text";

const PROJECT = { id: "p1", name: "Kunden-Onboarding" };
const OTHER = { id: "p2", name: "Büro" };
const ACME = { id: "c1", name: "ACME" };
const task = (id: string, changes: Partial<WeekReportTask> = {}): WeekReportTask => ({
  id,
  title: `Aufgabe ${id}`,
  project: PROJECT,
  customer: null,
  day: "2025-12-22",
  people: [],
  ...changes,
});
const report: WeekReport = {
  from: "2025-12-22",
  to: "2025-12-28",
  done: {
    total: 3,
    tasks: [
      task("1", { customer: ACME, people: ["Anna Kern", "Max Steiner"] }),
      task("2", { project: OTHER, day: "2025-12-23" }),
    ],
  },
  overdue: { total: 0, tasks: [] },
  next: { total: 1, tasks: [task("3", { day: "2025-12-31" })] },
};

function reportApi() {
  const asked: string[] = [];
  mockApi({
    handler: (call: MockCall) => {
      if (!call.path.startsWith("/reports/week")) return undefined;
      asked.push(call.path);
      return { body: report };
    },
  });
  return asked;
}

describe("Auswertung → Woche (D12)", () => {
  it("shows the three parts in their groups", async () => {
    reportApi();
    renderApp("/reports/week?woche=2025-12-24");
    const done = within(await screen.findByRole("region", { name: "Erledigt 3 Aufgaben" }));
    expect(screen.getByRole("heading", { name: /22\.–28\. Dezember 2025/ })).toBeVisible();
    expect(done.getAllByRole("heading", { level: 3 }).map((entry) => entry.textContent)).toEqual([
      "Büro",
      "Kunden-Onboarding",
    ]);
    const link = done.getByRole("link", { name: /Aufgabe 1/ });
    expect(link).toHaveAttribute("href", "/tasks/1");
    expect(link).toHaveTextContent(/22\. Dez\. 2025 · Anna Kern · Max Steiner/);
    expect(done.getByText(/2 von 3/)).toBeVisible();
    expect(screen.getByText("Nichts ist überfällig.")).toBeVisible();
  });

  it("asks for another week and scope, and groups by customer without asking", async () => {
    const user = userEvent.setup();
    const asked = reportApi();
    renderApp("/reports/week?woche=2025-12-24");
    await screen.findByRole("region", { name: "Erledigt 3 Aufgaben" });
    await user.click(screen.getByRole("radio", { name: "Kunde" }));
    expect(screen.getAllByRole("heading", { name: "Ohne Kunde" })).toHaveLength(2);
    expect(screen.getByRole("link", { name: /Aufgabe 2/ })).toHaveTextContent(/ · Büro/);
    await user.click(screen.getByRole("button", { name: "Vorige Woche" }));
    await user.click(screen.getByRole("radio", { name: "Meine Aufgaben" }));
    await waitFor(() => {
      expect(asked).toEqual([
        "/reports/week?week=2025-12-22&scope=all",
        "/reports/week?week=2025-12-15&scope=all",
        "/reports/week?week=2025-12-15&scope=mine",
      ]);
    });
    await user.click(screen.getByRole("button", { name: "Diese Woche" }));
    expect(screen.getByRole("button", { name: "Diese Woche" })).toBeDisabled();
  });

  it("copies the report as text", async () => {
    const user = userEvent.setup();
    reportApi();
    renderApp("/reports/week?woche=2025-12-24");
    await user.click(await screen.findByRole("button", { name: "Kopieren: Wochenbericht" }));
    const text = await navigator.clipboard.readText();
    expect(text).toBe(weekReportText(i18n.t, report, "project", "de"));
    expect(text.split("\n")).toEqual([
      `Wochenbericht ${weekName(report, "de")}`,
      "",
      "Erledigt: 3",
      "Büro",
      "- Aufgabe 2 · Di., 23.12.",
      "Kunden-Onboarding",
      "- Aufgabe 1 · Mo., 22.12. · Anna Kern · Max Steiner",
      expect.stringContaining("2 von 3"),
      "",
      "Überfällig: 0",
      "",
      "Nächste Woche fällig: 1",
      "Kunden-Onboarding",
      "- Aufgabe 3 · Mi., 31.12.",
    ]);
  });
});
