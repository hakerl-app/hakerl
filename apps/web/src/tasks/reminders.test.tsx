import type { ReminderInfo, TaskDetails } from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import i18n from "@/i18n";
import { setDate, setTime } from "@/test/date";
import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { detailRow, openDetail } from "@/test/task-view";

import { describeLead } from "./reminder-text";
import { choose, offered } from "@/test/select";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Router tauschen",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  // Due 15 January 2030, 14:00 in Vienna.
  dueDate: "2030-01-15",
  dueAt: "2030-01-15T13:00:00.000Z",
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
  customerInherited: false,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Kunden-Onboarding",
  role: "OWNER",
};

const hourBefore: ReminderInfo = {
  id: ID(1),
  taskId: ID(7),
  kind: "RELATIVE",
  offsetMinutes: 60,
  remindAt: "2030-01-15T12:00:00.000Z",
  status: "PENDING",
};
const fixed: ReminderInfo = {
  id: ID(2),
  taskId: ID(7),
  kind: "ABSOLUTE",
  offsetMinutes: null,
  remindAt: "2030-01-10T08:30:00.000Z",
  status: "SENT",
};
const waiting: ReminderInfo = {
  id: ID(3),
  taskId: ID(7),
  kind: "RELATIVE",
  offsetMinutes: 2880,
  remindAt: null,
  status: "PENDING",
};

function taskApi(
  options: {
    task?: Partial<TaskDetails>;
    reminders?: ReminderInfo[];
    onChange?: (call: MockCall) => { status?: number; body?: unknown } | undefined;
  } = {},
) {
  const current = { ...task, ...options.task };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(7)}`) return { body: current };
        if (call.path === `/tasks/${ID(7)}/reminders`) {
          return { body: options.reminders ?? [fixed, hourBefore] };
        }
        if (/people|customers|directory|teams|labels/.test(call.path)) return { body: [] };
        return undefined;
      }
      return options.onChange?.(call) ?? { status: 201, body: hourBefore };
    },
  });
}

const sent = (calls: MockCall[]) =>
  calls
    .filter((call) => call.method !== "GET")
    .map(
      (call) => `${call.method} ${call.path}${call.body ? ` ${JSON.stringify(call.body)}` : ""}`,
    );

/** Opens the row "Erinnerungen" (U1) and, when asked, the forms for a new reminder (U12). */
async function openReminders(add = false) {
  const section = await openDetail("Erinnerungen");
  if (add) {
    fireEvent.click(within(section).getByRole("button", { name: "Erinnerung hinzufügen" }));
  }
  return section;
}

describe("reminders in the task view (A4)", () => {
  it("lists the own reminders with kind, time in the own time zone and state", async () => {
    taskApi({ reminders: [fixed, hourBefore, waiting] });
    renderApp(`/tasks/${ID(7)}`);
    // The closed row says how many there are.
    const row = await detailRow("Erinnerungen");
    await waitFor(() => {
      expect(row).toHaveTextContent("Erinnerungen: 3 Erinnerungen");
    });
    const section = await openReminders();
    expect(
      within(section).getByText("Erinnerungen gehören nur dir. Andere sehen sie nicht."),
    ).toBeInTheDocument();
    const rows = await within(section).findAllByRole("listitem");
    // TEST_USER lives in Europe/Vienna: 08:30 UTC is 09:30, 12:00 UTC is 13:00.
    expect(rows.map((row) => row.textContent.replace(/\s+/g, " "))).toEqual([
      "Fester ZeitpunktDo., 10.01.2030, 09:30gesendet",
      "1 Stunde vor der FälligkeitDi., 15.01.2030, 13:00",
      "2 Tage vor der Fälligkeitwartet auf eine Fälligkeit",
    ]);
  });

  it("adds a reminder before the due date from a list of leads", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const section = await openReminders();
    // The forms are closed until they are asked for (U12); the focus goes into the first field.
    expect(screen.queryByRole("combobox", { name: "Vor der Fälligkeit" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Datum der Erinnerung")).not.toBeInTheDocument();
    await user.click(within(section).getByRole("button", { name: "Erinnerung hinzufügen" }));
    const lead = await screen.findByRole("combobox", { name: "Vor der Fälligkeit" });
    expect(lead).toHaveFocus();
    expect(await offered(user, lead)).toEqual([
      "Zur Fälligkeit",
      "10 Minuten vor der Fälligkeit",
      "30 Minuten vor der Fälligkeit",
      "1 Stunde vor der Fälligkeit",
      "2 Stunden vor der Fälligkeit",
      "1 Tag vor der Fälligkeit",
      "2 Tage vor der Fälligkeit",
      "1 Woche vor der Fälligkeit",
    ]);
    expect(lead).toHaveAttribute("data-value", "60");
    await choose(user, lead, "1 Tag vor der Fälligkeit");
    await user.click(
      screen.getByRole("button", { name: "Hinzufügen: Erinnerung vor der Fälligkeit" }),
    );
    expect(sent(calls)).toEqual([
      `POST /tasks/${ID(7)}/reminders {"kind":"RELATIVE","offsetMinutes":1440}`,
    ]);
    // Added: the forms close again and the focus is back on the button.
    const opener = await within(section).findByRole("button", { name: "Erinnerung hinzufügen" });
    expect(opener).toHaveFocus();
    expect(screen.queryByRole("combobox", { name: "Vor der Fälligkeit" })).not.toBeInTheDocument();

    // "Abbrechen" closes them as well, without adding anything.
    await user.click(opener);
    await user.click(within(section).getByRole("button", { name: "Abbrechen" }));
    expect(within(section).getByRole("button", { name: "Erinnerung hinzufügen" })).toHaveFocus();
    expect(sent(calls)).toHaveLength(1);
  });

  it("adds a reminder at a fixed time and empties the fields", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const section = await openReminders(true);
    const add = await screen.findByRole("button", {
      name: "Hinzufügen: Erinnerung zum festen Zeitpunkt",
    });
    expect(add).toBeDisabled();
    const moment = screen.getByRole("combobox", { name: "Zeitpunkt der Erinnerung" });
    // A reminder needs its time: the field for it is there from the start, and the day alone
    // is not enough.
    await setDate(user, moment, "2030-01-14");
    expect(screen.getByLabelText("Uhrzeit")).toBeInTheDocument();
    expect(add).toBeDisabled();
    await setTime(user, moment, "08:15");
    expect(moment).toHaveTextContent("Mo., 14. Jan. 2030, 08:15");
    await user.click(add);
    expect(sent(calls)).toEqual([
      `POST /tasks/${ID(7)}/reminders {"kind":"ABSOLUTE","at":{"date":"2030-01-14","time":"08:15"}}`,
    ]);
    // The forms close; opened again, the fields are empty.
    await user.click(await within(section).findByRole("button", { name: "Erinnerung hinzufügen" }));
    const emptied = screen.getByRole("combobox", { name: "Zeitpunkt der Erinnerung" });
    expect(emptied).toHaveAttribute("data-value", "");
    expect(emptied).toHaveAttribute("data-time", "");
  });

  it("removes a reminder", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi({ onChange: () => ({ status: 204 }) });
    renderApp(`/tasks/${ID(7)}`);
    await openReminders();
    await user.click(
      await screen.findByRole("button", {
        name: "Erinnerung entfernen: 1 Stunde vor der Fälligkeit, Di., 15.01.2030, 13:00",
      }),
    );
    expect(sent(calls)).toEqual([`DELETE /reminders/${ID(1)}`]);
  });

  it("keeps the focus in the popup when reminders are deleted with the keyboard (review of step 3)", async () => {
    const user = userEvent.setup();
    let list = [fixed, hourBefore];
    mockApi({
      handler: (call: MockCall) => {
        if (call.method === "DELETE") {
          list = list.filter((reminder) => !call.path.endsWith(reminder.id));
          return { status: 204 };
        }
        if (call.path === `/tasks/${ID(7)}`) return { body: task };
        if (call.path === `/tasks/${ID(7)}/reminders`) return { body: list };
        if (/people|customers|directory|teams|labels/.test(call.path)) return { body: [] };
        return undefined;
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    const section = await openReminders();
    const buttons = () =>
      within(section).queryAllByRole("button", { name: /^Erinnerung entfernen/ });
    await waitFor(() => {
      expect(buttons()).toHaveLength(2);
    });
    buttons()[0]?.focus();
    await user.keyboard("{Enter}");
    // The row is gone; the focus stands on the button of the row that took its place.
    await waitFor(() => {
      expect(buttons()).toHaveLength(1);
    });
    await waitFor(() => {
      expect(buttons()[0]).toHaveFocus();
    });
    // The last one: the focus goes to the button for a new reminder, and the popup stays.
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(buttons()).toHaveLength(0);
    });
    await waitFor(() => {
      expect(within(section).getByRole("button", { name: "Erinnerung hinzufügen" })).toHaveFocus();
    });
    expect(section).toBeInTheDocument();
  });

  it("explains what a lead counts from when the due date has no time or is missing", async () => {
    taskApi({ task: { dueAt: null }, reminders: [] });
    renderApp(`/tasks/${ID(7)}`);
    const section = await openReminders(true);
    expect(
      await screen.findByText(
        "Die Fälligkeit hat keine Uhrzeit. Die Erinnerung zählt ab 09:00 Uhr.",
      ),
    ).toBeInTheDocument();
    expect(await within(section).findByText("Keine Erinnerungen.")).toBeInTheDocument();
    // Without a reminder the detail is a button with a plus, not a row that says "none".
    expect(await detailRow("Erinnerungen")).toHaveTextContent("Erinnerung hinzufügen");
  });

  it("says that a lead waits while the task has no due date", async () => {
    taskApi({ task: { dueDate: null, dueAt: null }, reminders: [] });
    renderApp(`/tasks/${ID(7)}`);
    await openReminders(true);
    expect(
      await screen.findByText(
        "Die Aufgabe hat noch keine Fälligkeit. Die Erinnerung wartet darauf.",
      ),
    ).toBeInTheDocument();
  });

  it("lets a reader set reminders too: they are personal", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi({ task: { role: "READ" } });
    renderApp(`/tasks/${ID(7)}`);
    await openReminders(true);
    await user.click(
      await screen.findByRole("button", { name: "Hinzufügen: Erinnerung vor der Fälligkeit" }),
    );
    expect(sent(calls)).toEqual([
      `POST /tasks/${ID(7)}/reminders {"kind":"RELATIVE","offsetMinutes":60}`,
    ]);
  });

  it("shows the refusal of the server", async () => {
    const user = userEvent.setup();
    taskApi({
      onChange: () => ({
        status: 400,
        body: { statusCode: 400, code: "REMINDER_IN_PAST", message: "x" },
      }),
    });
    renderApp(`/tasks/${ID(7)}`);
    await openReminders(true);
    const moment = await screen.findByRole("combobox", { name: "Zeitpunkt der Erinnerung" });
    await setDate(user, moment, "2020-01-01");
    await setTime(user, moment, "08:15");
    await user.click(
      screen.getByRole("button", { name: "Hinzufügen: Erinnerung zum festen Zeitpunkt" }),
    );
    const section = screen.getByRole("dialog", { name: "Erinnerungen" });
    await waitFor(() => {
      expect(within(section).getByRole("alert")).toHaveTextContent(
        "Dieser Zeitpunkt liegt in der Vergangenheit.",
      );
    });
    // The field keeps what was chosen.
    expect(moment).toHaveAttribute("data-value", "2020-01-01");
    expect(moment).toHaveAttribute("data-time", "08:15");
  });
});

describe("describeLead", () => {
  const text = (minutes: number) => describeLead(i18n.t.bind(i18n), minutes);

  it("uses the largest unit that fits without a fraction", () => {
    expect(text(0)).toBe("Zur Fälligkeit");
    expect(text(1)).toBe("1 Minute vor der Fälligkeit");
    expect(text(90)).toBe("90 Minuten vor der Fälligkeit");
    expect(text(60)).toBe("1 Stunde vor der Fälligkeit");
    expect(text(36 * 60)).toBe("36 Stunden vor der Fälligkeit");
    expect(text(3 * 24 * 60)).toBe("3 Tage vor der Fälligkeit");
    expect(text(14 * 24 * 60)).toBe("2 Wochen vor der Fälligkeit");
  });
});
