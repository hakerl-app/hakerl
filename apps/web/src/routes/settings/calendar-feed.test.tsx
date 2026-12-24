import type { CalendarFeedInfo, CreatedCalendarFeed } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Einstellungen → Arbeitsweise, "Kalender-Abo" (F4). What the feed contains and who may
// manage it: apps/api/test/calendar.http.spec.ts; here the section itself.

const URL_1 = `https://hakerl.example.com/api/calendar/${"a".repeat(43)}.ics`;
const URL_2 = `https://hakerl.example.com/api/calendar/${"b".repeat(43)}.ics`;
const info = (extra: Partial<CalendarFeedInfo> = {}): CalendarFeedInfo => ({
  scope: "VISIBLE",
  createdAt: "2026-11-30T09:00:00.000Z",
  lastFetchedAt: null,
  ...extra,
});

function calendarApi(start: CalendarFeedInfo | null) {
  let feed = start;
  let made = 0;
  return mockApi({
    handler: (call) => {
      if (call.path !== "/calendar/feed") return undefined;
      if (call.method === "GET") return { body: { feed } };
      if (call.method === "POST") {
        const { scope } = call.body as { scope: CalendarFeedInfo["scope"] };
        feed = info({ scope });
        made += 1;
        const answer: CreatedCalendarFeed = { url: made === 1 ? URL_1 : URL_2, feed };
        return { status: 201, body: answer };
      }
      if (call.method === "PATCH") {
        const { scope } = call.body as { scope: CalendarFeedInfo["scope"] };
        feed = info({ ...feed, scope });
        return { body: feed };
      }
      if (call.method === "DELETE") {
        feed = null;
        return { status: 204 };
      }
      return undefined;
    },
  });
}
const section = async () => within(await screen.findByRole("region", { name: "Kalender-Abo" }));

describe("Einstellungen → Arbeitsweise → Kalender-Abo (F4)", () => {
  it("makes an address with the chosen scope and shows it once to copy", async () => {
    const user = userEvent.setup();
    const { calls } = calendarApi(null);
    renderApp("/settings/work");
    const calendar = await section();
    expect(
      await calendar.findByRole("radio", { name: /Alle Aufgaben, die ich sehe/ }),
    ).toBeChecked();
    expect(calendar.getByText(/Aus dem Internet abonnieren/)).toBeVisible();
    await user.click(calendar.getByRole("radio", { name: /Nur mir zugewiesen/ }));
    // Without a subscription the choice waits for the address.
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    await user.click(calendar.getByRole("button", { name: "Adresse erzeugen" }));

    const shown = within(
      await screen.findByRole("region", { name: "Deine Adresse für den Kalender" }),
    );
    expect(shown.getByRole("heading")).toHaveFocus();
    expect(shown.getByText(URL_1)).toBeVisible();
    expect(shown.getByRole("button", { name: "Kopieren: Adresse" })).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ scope: "ASSIGNED" });

    await user.click(shown.getByRole("button", { name: "Fertig" }));
    expect(screen.queryByText(URL_1)).not.toBeInTheDocument();
    const status = await calendar.findByText(/^Abo seit .* · Noch nie abgerufen$/);
    expect(status).toHaveFocus();
    expect(calendar.getByRole("radio", { name: /Nur mir zugewiesen/ })).toBeChecked();
  });

  it("changes the scope at once, keeps the address, renews and deletes in two steps", async () => {
    const user = userEvent.setup();
    const { calls } = calendarApi(info({ lastFetchedAt: "2026-11-30T09:30:00.000Z" }));
    renderApp("/settings/work");
    const calendar = await section();
    expect(await calendar.findByText(/Zuletzt abgerufen:/)).toBeVisible();
    expect(calendar.queryByRole("button", { name: "Adresse erzeugen" })).not.toBeInTheDocument();

    await user.click(calendar.getByRole("radio", { name: /Nur mir zugewiesen/ }));
    await waitFor(() => {
      expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ scope: "ASSIGNED" });
    });
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    await user.click(calendar.getByRole("button", { name: "Neue Adresse erzeugen" }));
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await user.click(calendar.getByRole("button", { name: "Wirklich neu erzeugen" }));
    const shown = within(
      await screen.findByRole("region", { name: "Deine Adresse für den Kalender" }),
    );
    expect(shown.getByText(URL_1)).toBeVisible();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ scope: "ASSIGNED" });
    await user.click(shown.getByRole("button", { name: "Fertig" }));

    await user.click(calendar.getByRole("button", { name: "Abo löschen" }));
    await user.click(calendar.getByRole("button", { name: "Wirklich löschen" }));
    const again = await calendar.findByRole("button", { name: "Adresse erzeugen" });
    await waitFor(() => {
      expect(again).toHaveFocus();
    });
    expect(calls.some((call) => call.method === "DELETE")).toBe(true);
    expect(calendar.queryByText(/Abo seit/)).not.toBeInTheDocument();
  });
});
