import type { BoardInfo, TaskDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "i18next";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { clearDate, setDate, setTime } from "@/test/date";
import { renderApp } from "@/test/render";
import { detailRow, openDetail } from "@/test/task-view";

import { describeDue } from "./due";

const VIENNA = "Europe/Vienna";
const t = i18n.t.bind(i18n);
const open = (dueDate: string, dueAt: string | null = null) => ({ dueDate, dueAt, done: false });
// Thursday, 26 November 2026, 12:00 in Vienna.
const NOW = new Date("2026-11-26T11:00:00.000Z");
const label = (task: Parameters<typeof describeDue>[0], zone = VIENNA) =>
  describeDue(task, NOW, zone, "de", t);

describe("describeDue (A2, DESIGN „Karte“)", () => {
  it("returns nothing without a due date", () => {
    expect(label({ dueDate: null, dueAt: null, done: false })).toBeNull();
  });

  it("shows weekday and date for later days, with the year when it differs", () => {
    expect(label(open("2026-11-27"))).toEqual({ state: "upcoming", text: "Fr., 27. Nov." });
    expect(label(open("2027-01-04"))).toEqual({ state: "upcoming", text: "Mo., 4. Jan. 2027" });
  });

  it("says Heute for today, with the time when one is set", () => {
    expect(label(open("2026-11-26"))).toEqual({ state: "today", text: "Heute" });
    expect(label(open("2026-11-26", "2026-11-26T13:30:00.000Z"))).toEqual({
      state: "today",
      text: "Heute, 14:30",
    });
  });

  it("says since when a task is overdue: time, weekday or date", () => {
    expect(label(open("2026-11-26", "2026-11-26T08:00:00.000Z"))).toEqual({
      state: "overdue",
      text: "Überfällig seit 09:00",
    });
    expect(label(open("2026-11-23"))).toEqual({ state: "overdue", text: "Überfällig seit Mo" });
    expect(label(open("2026-10-01"))).toEqual({
      state: "overdue",
      text: "Überfällig seit Do., 1. Okt.",
    });
  });

  it("shows a time of day in the viewer's time zone", () => {
    // 27 November, 10:00 in Vienna is 04:00 in New York.
    const task = open("2026-11-27", "2026-11-27T09:00:00.000Z");
    expect(label(task)?.text).toBe("Fr., 27. Nov., 10:00");
    expect(label(task, "America/New_York")?.text).toBe("Fr., 27. Nov., 04:00");
  });

  it("keeps done tasks quiet, however old the date", () => {
    expect(label({ dueDate: "2020-01-01", dueAt: null, done: true })).toEqual({
      state: "done",
      text: "Mi., 1. Jan. 2020",
    });
  });
});

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Angebot schicken",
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
};

/**
 * The task with its due date as the server keeps it: a change of the due date is stored and
 * answered. `refuse` makes every change fail.
 */
function dueApi(
  current: Partial<TaskDetails> = {},
  boardTasks: BoardInfo["tasks"] = [],
  refuse: boolean | "first" = false,
) {
  let stored: TaskDetails = { ...task, ...current };
  let changes = 0;
  return mockApi({
    // A refusal of the first change only takes a moment, so that a second one can follow it.
    delay: (call) => (call.method === "PATCH" && refuse === "first" ? 40 : 0),
    handler: (call: MockCall) => {
      if (call.method === "PATCH") changes += 1;
      if (call.method === "PATCH" && (refuse === true || (refuse === "first" && changes === 1))) {
        return { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } };
      }
      if (call.method === "PATCH") {
        const body = call.body as { due?: { date: string; time: string | null } | null };
        if ("due" in body) {
          // The test user lives in Vienna; in winter that is one hour ahead of UTC.
          const [hours = "00", minutes = "00"] = (body.due?.time ?? "").split(":");
          stored = {
            ...stored,
            dueDate: body.due?.date ?? null,
            dueAt: body.due?.time
              ? `${body.due.date}T${String(Number(hours) - 1).padStart(2, "0")}:${minutes}:00.000Z`
              : null,
          };
        }
        return { body: stored };
      }
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(7)}`) return { body: stored };
        if (call.path === `/projects/${ID(5)}/board`)
          return {
            body: {
              columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
              tasks: boardTasks,
            },
          };
        if (call.path === `/projects/${ID(5)}`) {
          return {
            body: {
              id: ID(5),
              name: "Kunden-Onboarding",
              visibility: "PRIVATE",
              defaultRole: "EDIT",
              owner: anna,
              customer: null,
              role: "OWNER",
              shares: [],
            },
          };
        }
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path))
          return { body: [] };
        return undefined;
      }
      return { body: stored };
    },
  });
}

describe("due date in the task view (A2)", () => {
  it("saves a day and a time at once: the day from the calendar, the time from its field (U1, V10)", async () => {
    const user = userEvent.setup();
    const { calls } = dueApi();
    renderApp(`/tasks/${ID(7)}`);
    const patches = () => calls.filter((call) => call.method === "PATCH").map((call) => call.body);

    // Without a due date the detail is a button with a plus (V32). It is the date field
    // itself: one click opens the calendar, and there is no button to save.
    const row = await detailRow("Fälligkeit");
    expect(row).toHaveTextContent("Fälligkeit: Keine");
    expect(screen.queryByLabelText("Datum")).not.toBeInTheDocument();
    const area = await openDetail("Fälligkeit");
    const date = within(area).getByRole("combobox", { name: "Fälligkeit" });
    // No field of the browser, and nothing to press for saving.
    expect(area.querySelector("input")).toBeNull();
    expect(within(area).queryByRole("button", { name: /speichern/i })).not.toBeInTheDocument();

    // A day from the calendar is saved at once, and the form says so for a moment.
    await setDate(user, date, "2099-12-31");
    expect(patches()).toEqual([{ due: { date: "2099-12-31", time: null } }]);
    expect(await within(area).findByText("Gespeichert")).toBeInTheDocument();
    await waitFor(() => {
      expect(row).toHaveTextContent("Fälligkeit: Do., 31. Dez. 2099");
    });
    expect(date).toHaveTextContent("Do., 31. Dez. 2099");

    // A time is added in the popup; Enter saves it and closes the popup.
    await setTime(user, date, "9.30");
    expect(patches().at(-1)).toEqual({ due: { date: "2099-12-31", time: "09:30" } });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(row).toHaveTextContent("Fälligkeit: Do., 31. Dez. 2099, 09:30");
    });
    // The same day again changes nothing: nothing more is sent.
    await setDate(user, date, "2099-12-31");
    await user.keyboard("{Escape}");
    expect(patches()).toHaveLength(2);

    // "Entfernen" takes the due date away, with its time.
    await clearDate(user, date);
    expect(patches().at(-1)).toEqual({ due: null });
    // Empty again: the row is the button with the plus once more.
    await waitFor(() => {
      expect(row).toHaveTextContent("Fälligkeit: Keine");
    });
    expect(date).toHaveAttribute("data-value", "");
    expect(date).toHaveAttribute("data-time", "");
  });

  it("shows the stored date and time in the user's time zone and can remove them", async () => {
    const user = userEvent.setup();
    const { calls } = dueApi({ dueDate: "2099-12-31", dueAt: "2099-12-31T08:30:00.000Z" });
    renderApp(`/tasks/${ID(7)}`);

    expect(await screen.findByText("Do., 31. Dez. 2099, 09:30")).toBeInTheDocument();
    const area = await openDetail("Fälligkeit");
    const date = within(area).getByRole("combobox", { name: "Fälligkeit" });
    expect(date).toHaveAttribute("data-value", "2099-12-31");
    expect(date).toHaveAttribute("data-time", "09:30");
    expect(date).toHaveTextContent("Do., 31. Dez. 2099, 09:30");

    await clearDate(user, date);
    expect(calls).toContainEqual({ method: "PATCH", path: `/tasks/${ID(7)}`, body: { due: null } });
    await waitFor(() => {
      expect(date).toHaveAttribute("data-value", "");
    });
    // Nothing left to remove.
    await user.click(date);
    expect(screen.queryByRole("button", { name: "Entfernen" })).not.toBeInTheDocument();
  });

  it("puts the stored value back after a failure and says so at the field (U1)", async () => {
    const user = userEvent.setup();
    dueApi({ dueDate: "2099-12-31", dueAt: null }, [], true);
    renderApp(`/tasks/${ID(7)}`);
    const area = await openDetail("Fälligkeit");
    const date = within(area).getByRole("combobox", { name: "Fälligkeit" });
    await setDate(user, date, "2100-01-15");
    expect(await within(area).findByRole("alert")).toHaveTextContent(
      "Dafür fehlt dir die Berechtigung.",
    );
    expect(date).toHaveAttribute("data-value", "2099-12-31");
    expect(within(area).queryByText("Gespeichert")).not.toBeInTheDocument();
  });

  it("has saved a chosen day when the panel is closed with Escape right after (U1)", async () => {
    const user = userEvent.setup();
    const { calls } = dueApi({}, [
      {
        id: ID(7),
        projectId: ID(5),
        columnId: ID(6),
        title: "Angebot schicken",
        done: false,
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
        customer: null,
      },
    ]);
    renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("link", { name: "Angebot schicken" }));
    const area = await openDetail("Fälligkeit");
    const date = within(area).getByRole("combobox", { name: "Fälligkeit" });
    await user.click(date);
    // Escape closes the calendar first and leaves the panel open; nothing was chosen yet.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Fälligkeit" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);

    await setDate(user, date, "2099-12-31");
    // A second Escape closes the panel; the day is saved all the same.
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { due: { date: "2099-12-31", time: null } },
    });
  });

  it("drops the message of an earlier failure once a later change is saved (review)", async () => {
    const user = userEvent.setup();
    const { calls } = dueApi({ dueDate: "2099-12-29", dueAt: null }, [], "first");
    renderApp(`/tasks/${ID(7)}`);
    const area = await openDetail("Fälligkeit");
    const date = within(area).getByRole("combobox", { name: "Fälligkeit" });
    // Two changes in a row: the first is refused, the second is saved.
    await setDate(user, date, "2099-12-30");
    await setDate(user, date, "2099-12-31");
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(2);
    });
    expect(await within(area).findByText("Gespeichert")).toBeInTheDocument();
    await waitFor(() => {
      expect(date).toHaveAttribute("data-value", "2099-12-31");
    });
    // What is stored is what the field shows: no refusal stands next to it. (The place for
    // messages is always there, so that a new one is announced; it is empty now.)
    expect(within(area).getByRole("alert")).toBeEmptyDOMElement();
  });

  it("marks an overdue task in words and gives readers no form", async () => {
    dueApi({ dueDate: "2020-01-01", role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    const overdue = await screen.findByText("Überfällig seit Mi., 1. Jan. 2020");
    expect(overdue).toHaveAttribute("data-due", "overdue");
    expect(overdue).toHaveClass("text-destructive");
    // Readers get the value in a plain line: nothing to open, no fields.
    expect(screen.queryByRole("button", { name: /^Fälligkeit:/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Datum")).not.toBeInTheDocument();
  });

  it("shows the due date in the task list of the project", async () => {
    const row = (id: string, title: string, done: boolean, dueDate: string) => ({
      id,
      projectId: ID(5),
      columnId: ID(6),
      title,
      done,
      position: 0,
      dueDate,
      dueAt: null,
      priority: "NONE" as const,
      starred: false,
      assignees: [],
      labels: [],
      subtaskCount: 0,
      subtaskDoneCount: 0,
      attachmentCount: 0,
      commentCount: 0,
      archivedAt: null,
      recurring: false,
      customer: null,
    });
    dueApi({}, [
      row(ID(7), "Längst fällig", false, "2020-01-01"),
      row(ID(8), "Irgendwann", false, "2099-12-31"),
      row(ID(9), "Erledigt und alt", true, "2020-01-01"),
    ]);
    renderApp(`/projects/${ID(5)}`);

    expect(await screen.findByText("Überfällig seit Mi., 1. Jan. 2020")).toHaveAttribute(
      "data-due",
      "overdue",
    );
    expect(screen.getByText("Do., 31. Dez. 2099")).toHaveAttribute("data-due", "upcoming");
    // A done task is never overdue.
    expect(screen.getByText("Mi., 1. Jan. 2020")).toHaveAttribute("data-due", "done");
  });
});
