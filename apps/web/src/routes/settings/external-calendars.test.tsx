import type { ExternalCalendarInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Einstellungen → Arbeitsweise, "Fremde Kalender" (F8). What is read and who sees it:
// apps/api/test/external-calendars.http.spec.ts; here the section itself.

const URL_1 = "https://kalender.example.com/geheim/basic.ics";
const row = (extra: Partial<ExternalCalendarInfo> = {}): ExternalCalendarInfo => ({
  id: "018f0000-0000-7000-8000-000000000091",
  name: "Outlook",
  host: "outlook.office365.com",
  createdAt: "2026-11-25T08:00:00.000Z",
  fetchedAt: "2026-11-25T09:00:00.000Z",
  problem: null,
  ...extra,
});

function calendarsApi(start: ExternalCalendarInfo[]) {
  let list = start;
  return mockApi({
    handler: (call) => {
      if (!call.path.startsWith("/external-calendars")) return undefined;
      if (call.method === "GET") return { body: list };
      if (call.method === "DELETE") {
        list = list.filter((entry) => !call.path.endsWith(entry.id));
        return { status: 204 };
      }
      const body = call.body as { name: string; url: string };
      if (body.url.includes("seite")) {
        return {
          status: 422,
          body: { code: "CALENDAR_NOT_READ", problem: "notCalendar", message: "not read" },
        };
      }
      const made = row({
        id: "018f0000-0000-7000-8000-000000000092",
        name: body.name,
        host: "kalender.example.com",
      });
      list = [...list, made];
      return { status: 201, body: made };
    },
  });
}
const section = async () => within(await screen.findByRole("region", { name: "Fremde Kalender" }));

describe("Einstellungen → Arbeitsweise → Fremde Kalender (F8)", () => {
  it("connects a calendar, names what is wrong with an address and removes it again", async () => {
    const user = userEvent.setup();
    const { calls } = calendarsApi([]);
    renderApp("/settings/work");
    const calendars = await section();
    await user.click(await calendars.findByRole("button", { name: "Kalender verbinden" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Kalender verbinden" }));
    expect(dialog.getByRole("textbox", { name: "Name" })).toHaveFocus();
    expect(dialog.getByRole("button", { name: "Verbinden" })).toBeDisabled();
    await user.type(dialog.getByRole("textbox", { name: "Name" }), "Büro");
    const address = dialog.getByRole("textbox", { name: "iCal-Adresse" });
    await user.type(address, "https://kalender.example.com/seite");
    await user.click(dialog.getByRole("button", { name: "Verbinden" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Unter der Adresse liegt kein Kalender.",
    );
    await user.clear(address);
    await user.type(address, URL_1);
    await user.click(dialog.getByRole("button", { name: "Verbinden" }));
    expect(await calendars.findByText("Büro")).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls.filter((call) => call.method === "POST").at(-1)?.body).toEqual({
      name: "Büro",
      url: URL_1,
    });
    expect(calendars.getByText(/^kalender\.example\.com · Zuletzt gelesen: /)).toBeVisible();

    await user.click(calendars.getByRole("button", { name: "Entfernen: Büro" }));
    await user.click(calendars.getByRole("button", { name: "Wirklich entfernen" }));
    await waitFor(() => {
      expect(calendars.queryByText("Büro")).not.toBeInTheDocument();
    });
    expect(calendars.getByRole("button", { name: "Kalender verbinden" })).toHaveFocus();
  });

  it("says why the last reading failed, and takes no sixth calendar", async () => {
    const user = userEvent.setup();
    calendarsApi([
      row({ problem: "refused" }),
      ...[1, 2, 3, 4].map((n) =>
        row({ id: `018f0000-0000-7000-8000-00000000009${String(n + 2)}`, name: `K${String(n)}` }),
      ),
    ]);
    renderApp("/settings/work");
    const calendars = await section();
    expect(await calendars.findByText(/Die Adresse gilt nicht oder nicht mehr/)).toBeVisible();
    expect(calendars.getByText(/Mehr als 5 Kalender gehen nicht/)).toBeVisible();
    const add = calendars.getByRole("button", { name: "Kalender verbinden" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    await user.click(add);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
