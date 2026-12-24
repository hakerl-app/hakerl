import { dateInZone, type TaskDetails, type TimeEntryInfo } from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { detailRow, openDetail } from "@/test/task-view";

// The time of a task in its view (A16): the row "Zeit" with estimate and time spent, the
// estimate, logging time and deleting an own entry with „Rückgängig“. The rules themselves:
// apps/api/test/time.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${String(n)}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Router tauschen",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  subtasks: [],
  attachments: [],
  recurrence: null,
  nextTask: null,
  customer: null,
  customerInherited: true,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Kunden-Onboarding",
  role: "OWNER",
  estimateMinutes: 120,
  loggedMinutes: 90,
};
const entry = (n: number, extra: Partial<TimeEntryInfo>): TimeEntryInfo => ({
  id: ID(n),
  minutes: 30,
  day: "2026-11-30",
  note: null,
  user: anna,
  mine: true,
  createdAt: "2026-11-30T10:00:00.000Z",
  ...extra,
});

function timeApi(start: Partial<TaskDetails> = {}) {
  let stored: TaskDetails = { ...task, ...start };
  let entries: TimeEntryInfo[] = [
    entry(1, { minutes: 30 }),
    entry(2, { minutes: 60, user: max, mine: false, note: "Vorbereitung" }),
  ];
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "PATCH" && call.path === `/tasks/${ID(7)}`) {
        stored = { ...stored, ...(call.body as Partial<TaskDetails>) };
        return { body: stored };
      }
      if (call.path === `/tasks/${ID(7)}/time`) {
        if (call.method === "POST") {
          const made = entry(9, call.body as Partial<TimeEntryInfo>);
          entries = [made, ...entries];
          stored = { ...stored, loggedMinutes: (stored.loggedMinutes ?? 0) + made.minutes };
          return { status: 201, body: made };
        }
        return { body: entries };
      }
      if (call.method === "DELETE" && call.path.startsWith("/time-entries/")) {
        const gone = entries.find((item) => call.path.endsWith(item.id));
        entries = entries.filter((item) => item !== gone);
        stored = { ...stored, loggedMinutes: (stored.loggedMinutes ?? 0) - (gone?.minutes ?? 0) };
        return { status: 204 };
      }
      if (call.method === "GET" && call.path === `/tasks/${ID(7)}`) return { body: stored };
      if (call.method === "GET" && call.path === `/projects/${ID(5)}/board`) {
        return { body: { columns: [], tasks: [] } };
      }
      return undefined;
    },
  });
}

describe("the time of a task (A16)", () => {
  it("says the estimate and the time spent, and sets the estimate from words", async () => {
    const user = userEvent.setup();
    const { calls } = timeApi();
    renderApp(`/tasks/${ID(7)}`);
    expect(await detailRow("Zeit")).toHaveTextContent(
      "Zeit: Geschätzt 2 Std. · Erfasst 1 Std. 30 Min.",
    );
    const popup = await openDetail("Zeit");
    const estimate = within(popup).getByRole("textbox", { name: "Schätzung" });
    expect(estimate).toHaveValue("2:00");
    await user.clear(estimate);
    await user.type(estimate, "viel");
    await user.click(within(popup).getByRole("button", { name: "Speichern" }));
    expect(within(popup).getByText(/So lässt sich die Dauer nicht lesen/)).toBeVisible();
    await user.clear(estimate);
    await user.type(estimate, "1,5 h");
    await user.click(within(popup).getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
        { estimateMinutes: 90 },
      ]);
    });
  });

  it("logs time for today and deletes an own entry, with „Rückgängig“", async () => {
    const user = userEvent.setup();
    const { calls } = timeApi();
    renderApp(`/tasks/${ID(7)}`);
    const popup = await openDetail("Zeit");
    const list = await within(popup).findByRole("list", { name: "Erfasste Zeit" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([expect.stringContaining("30 Min."), expect.stringContaining("Vorbereitung")]);
    // Only own entries can be deleted.
    expect(within(list).getAllByRole("button")).toHaveLength(1);

    await user.type(within(popup).getByRole("textbox", { name: "Dauer" }), "90");
    // A plain number means hours (V75); this many are no entry of one day.
    expect(within(popup).getByText("Das sind 90 Std.")).toBeVisible();
    await user.click(within(popup).getByRole("button", { name: "Erfassen" }));
    expect(within(popup).getByText(/Ein Eintrag hat höchstens 24 Stunden/)).toBeVisible();
    await user.clear(within(popup).getByRole("textbox", { name: "Dauer" }));
    await user.type(within(popup).getByRole("textbox", { name: "Dauer" }), "0,75");
    expect(within(popup).getByText("Das sind 45 Min.")).toBeVisible();
    await user.type(within(popup).getByRole("textbox", { name: "Notiz" }), "Termin");
    await user.click(within(popup).getByRole("button", { name: "Erfassen" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([
        { minutes: 45, day: dateInZone(new Date(), TEST_USER.timezone), note: "Termin" },
      ]);
    });

    const remove = await within(popup).findByRole("button", { name: /^Löschen: 30 Min\. am / });
    await user.click(remove);
    const notice = await screen.findByText("Eintrag mit 30 Min. gelöscht.");
    await user.click(
      within(notice.closest<HTMLElement>("[data-undo]") ?? document.body).getByRole("button", {
        name: "Rückgängig",
      }),
    );
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "POST")).toHaveLength(2);
    });
    expect(calls.filter((call) => call.method === "POST")[1]?.body).toEqual({
      minutes: 30,
      day: "2026-11-30",
    });
  });

  it("closes with the X at the top right, and the focus goes back to the row (V73)", async () => {
    const user = userEvent.setup();
    timeApi();
    renderApp(`/tasks/${ID(7)}`);
    const popup = await openDetail("Zeit");
    await user.click(within(popup).getByRole("button", { name: "Schließen" }));
    await waitFor(() => {
      expect(popup).not.toBeInTheDocument();
    });
    expect(await detailRow("Zeit")).toHaveFocus();
  });

  it("says when the time spent is over the estimate", async () => {
    timeApi({ estimateMinutes: 60, loggedMinutes: 90 });
    renderApp(`/tasks/${ID(7)}`);
    expect(await detailRow("Zeit")).toHaveTextContent(
      "Zeit: Geschätzt 1 Std. · Erfasst 1 Std. 30 Min. · über der Schätzung",
    );
  });

  it("shows readers the time and the entries, without forms and without deleting", async () => {
    timeApi({ role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    const popup = await openDetail("Zeit");
    await within(popup).findByRole("list", { name: "Erfasste Zeit" });
    expect(within(popup).queryByRole("textbox")).toBeNull();
    expect(within(popup).queryByRole("button", { name: /^Löschen/ })).toBeNull();
  });

  it("is a button with a plus while there is nothing, and none for readers", async () => {
    timeApi({ estimateMinutes: null, loggedMinutes: 0 });
    const { unmount } = renderApp(`/tasks/${ID(7)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Mehr hinzufügen" }));
    expect(await screen.findByRole("button", { name: "Zeit hinzufügen" })).toBeVisible();
    unmount();
    timeApi({ estimateMinutes: null, loggedMinutes: 0, role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    await screen.findByRole("heading", { name: "Router tauschen" });
    expect(screen.queryByRole("button", { name: /^Zeit/ })).toBeNull();
  });
});
