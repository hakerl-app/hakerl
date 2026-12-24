import type { RecurrenceRule, TaskDetails } from "@hakerl/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import i18n from "@/i18n";
import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { openDetail } from "@/test/task-view";

import { describeRecurrence } from "./recurrence-text";
import { setDate } from "@/test/date";
import { choose, offered } from "@/test/select";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Sicherung prüfen",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  // Tuesday 8 December 2026: the second Tuesday of the month.
  dueDate: "2026-12-08",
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
  customerInherited: false,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Kunden-Onboarding",
  role: "OWNER",
};

function taskApi(current: Partial<TaskDetails> = {}) {
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(7)}`) return { body: { ...task, ...current } };
        if (call.path === `/projects/${ID(5)}/board`) {
          return {
            body: {
              columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
              tasks: [{ ...task, ...current }],
            },
          };
        }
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
        if (/people|customers|directory|teams|labels/.test(call.path)) return { body: [] };
        return undefined;
      }
      return { body: { ...task, ...current } };
    },
  });
}

const patches = (calls: MockCall[]) =>
  calls.filter((call) => call.method === "PATCH").map((call) => call.body);

/** The row "Wiederholung" of the details, opened (U1). */
async function openForm() {
  const section = await openDetail("Wiederholung");
  return { section, in: within(section) };
}

describe("repetition in the task view (A5)", () => {
  it("offers the units and saves a plain daily repetition", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    expect(form.in.getByText("Keine Wiederholung.")).toBeInTheDocument();
    const unit = form.in.getByRole("combobox", { name: "Wiederholen" });
    expect(await offered(user, unit)).toEqual([
      "Nie",
      "Täglich",
      "Wöchentlich",
      "Monatlich",
      "Jährlich",
    ]);
    // Nothing to remove yet.
    expect(form.in.getByRole("button", { name: "Wiederholung entfernen" })).toBeDisabled();

    await choose(user, unit, "Täglich");
    const every = form.in.getByRole("spinbutton", { name: "Alle wie viele" });
    await user.clear(every);
    await user.type(every, "3");
    await user.click(form.in.getByRole("button", { name: "Wiederholung speichern" }));
    expect(patches(calls)).toEqual([
      { recurrence: { unit: "DAY", interval: 3, mode: "SCHEDULE", endDate: null } },
    ]);
  });

  it("repeats weekly on the weekday of the due date unless others are chosen", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    await choose(user, form.in.getByRole("combobox", { name: "Wiederholen" }), "Wöchentlich");
    const days = form.in.getByRole("group", { name: "Wochentage" });
    expect(
      within(days)
        .getAllByRole("checkbox")
        .map((box) => (box as HTMLInputElement).checked),
    ).toEqual([false, true, false, false, false, false, false]);
    await user.click(within(days).getByRole("checkbox", { name: "Freitag" }));
    await user.click(within(days).getByRole("checkbox", { name: "Montag" }));
    await user.click(form.in.getByRole("button", { name: "Wiederholung speichern" }));
    expect(patches(calls)).toEqual([
      {
        recurrence: {
          unit: "WEEK",
          interval: 1,
          mode: "SCHEDULE",
          endDate: null,
          weekdays: [1, 2, 5],
        },
      },
    ]);
  });

  it("needs at least one weekday", async () => {
    const user = userEvent.setup();
    taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    await choose(user, form.in.getByRole("combobox", { name: "Wiederholen" }), "Wöchentlich");
    await user.click(form.in.getByRole("checkbox", { name: "Dienstag" }));
    expect(form.in.getByRole("button", { name: "Wiederholung speichern" })).toBeDisabled();
  });

  it("offers the day of the month and the n-th weekday from the due date", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    await choose(user, form.in.getByRole("combobox", { name: "Wiederholen" }), "Monatlich");
    const inMonth = form.in.getByRole("group", { name: "Tag im Monat" });
    expect(
      within(inMonth)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent),
    ).toEqual(["Am 8. des Monats", "Am zweiten Dienstag des Monats"]);
    await user.click(
      within(inMonth).getByRole("radio", { name: "Am zweiten Dienstag des Monats" }),
    );
    await setDate(user, form.in.getByLabelText("Endet am (optional)"), "2027-12-31");
    await user.click(form.in.getByRole("button", { name: "Wiederholung speichern" }));
    expect(patches(calls)).toEqual([
      {
        recurrence: {
          unit: "MONTH",
          interval: 1,
          mode: "SCHEDULE",
          endDate: "2027-12-31",
          monthly: { kind: "NTH_WEEKDAY", nth: 2, weekday: 2 },
        },
      },
    ]);
  });

  it("offers 'last' instead of a fifth weekday", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi({ dueDate: "2026-12-29" });
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    await choose(user, form.in.getByRole("combobox", { name: "Wiederholen" }), "Monatlich");
    const inMonth = form.in.getByRole("group", { name: "Tag im Monat" });
    expect(
      within(inMonth)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent),
    ).toEqual(["Am 29. des Monats", "Am letzten Dienstag des Monats"]);
    await user.click(
      within(inMonth).getByRole("radio", { name: "Am letzten Dienstag des Monats" }),
    );
    await user.click(form.in.getByRole("button", { name: "Wiederholung speichern" }));
    expect(patches(calls)).toEqual([
      {
        recurrence: {
          unit: "MONTH",
          interval: 1,
          mode: "SCHEDULE",
          endDate: null,
          monthly: { kind: "NTH_WEEKDAY", nth: -1, weekday: 2 },
        },
      },
    ]);
  });

  it("repeats yearly on the day of the due date", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    await choose(user, form.in.getByRole("combobox", { name: "Wiederholen" }), "Jährlich");
    expect(form.in.getByText("Jedes Mal am 8. Dezember.")).toBeInTheDocument();
    await user.click(form.in.getByRole("button", { name: "Wiederholung speichern" }));
    expect(patches(calls)).toEqual([
      {
        recurrence: {
          unit: "YEAR",
          interval: 1,
          mode: "SCHEDULE",
          endDate: null,
          yearly: { month: 12, day: 8 },
        },
      },
    ]);
  });

  it("counts plain units after completion and hides the details of a schedule", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    await choose(user, form.in.getByRole("combobox", { name: "Wiederholen" }), "Wöchentlich");
    expect(form.in.getByText("Der nächste Termin zählt ab der Fälligkeit.")).toBeInTheDocument();
    await user.click(form.in.getByRole("radio", { name: "Nach Erledigung" }));
    expect(
      form.in.getByText("Der nächste Termin zählt ab dem Tag, an dem du abhakst."),
    ).toBeInTheDocument();
    expect(form.in.queryByRole("group", { name: "Wochentage" })).not.toBeInTheDocument();
    const every = form.in.getByRole("spinbutton", { name: "Alle wie viele" });
    await user.clear(every);
    await user.type(every, "2");
    expect(form.in.getByText("Wochen")).toBeInTheDocument();
    await user.click(form.in.getByRole("button", { name: "Wiederholung speichern" }));
    expect(patches(calls)).toEqual([
      { recurrence: { unit: "WEEK", interval: 2, mode: "COMPLETION", endDate: null } },
    ]);
  });

  it("refuses an interval that is no whole number from 1 to 999", async () => {
    const user = userEvent.setup();
    taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    await choose(user, form.in.getByRole("combobox", { name: "Wiederholen" }), "Täglich");
    const every = form.in.getByRole("spinbutton", { name: "Alle wie viele" });
    const save = form.in.getByRole("button", { name: "Wiederholung speichern" });
    for (const value of ["0", "1000", "1.5"]) {
      await user.clear(every);
      await user.type(every, value);
      expect(save).toBeDisabled();
      expect(every).toHaveAttribute("aria-invalid", "true");
    }
    await user.clear(every);
    expect(save).toBeDisabled();
  });

  it("shows a stored rule in words, fills the form with it and removes it", async () => {
    const user = userEvent.setup();
    const rule: RecurrenceRule = {
      unit: "WEEK",
      interval: 2,
      mode: "SCHEDULE",
      weekdays: [1, 4],
      endDate: "2027-12-31",
    };
    const { calls } = taskApi({ recurrence: rule, recurring: true });
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    expect(
      form.in.getByText("Alle 2 Wochen am Montag und Donnerstag, bis Fr., 31.12.2027"),
    ).toBeInTheDocument();
    expect(form.in.getByRole("combobox", { name: "Wiederholen" })).toHaveAttribute(
      "data-value",
      "WEEK",
    );
    expect(form.in.getByRole("spinbutton", { name: "Alle wie viele" })).toHaveValue(2);
    expect(form.in.getByRole("checkbox", { name: "Donnerstag" })).toBeChecked();
    expect(form.in.getByRole("checkbox", { name: "Dienstag" })).not.toBeChecked();
    expect(form.in.getByLabelText("Endet am (optional)")).toHaveAttribute(
      "data-value",
      "2027-12-31",
    );

    await choose(user, form.in.getByRole("combobox", { name: "Wiederholen" }), "Nie");
    await user.click(form.in.getByRole("button", { name: "Wiederholung entfernen" }));
    expect(patches(calls)).toEqual([{ recurrence: null }]);
  });

  it("asks for a due date first", async () => {
    taskApi({ dueDate: null });
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    expect(
      form.in.getByText(
        "Lege zuerst eine Fälligkeit fest. Eine Wiederholung braucht einen Termin.",
      ),
    ).toBeInTheDocument();
    expect(form.in.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("shows a reader the rule in words, without a form", async () => {
    taskApi({
      role: "READ",
      recurring: true,
      recurrence: {
        unit: "MONTH",
        interval: 1,
        mode: "SCHEDULE",
        monthly: { kind: "DAY", day: 31 },
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    expect(form.in.getByText("Jeden Monat am 31.")).toBeInTheDocument();
    expect(form.in.queryByRole("combobox")).not.toBeInTheDocument();
    // Nothing to press but the X of the window.
    expect(form.in.getAllByRole("button")).toEqual([
      form.in.getByRole("button", { name: "Schließen" }),
    ]);
  });

  it("links a done task to the next one of the series", async () => {
    taskApi({ done: true, nextTask: { id: ID(8), dueDate: "2026-12-15" } });
    renderApp(`/tasks/${ID(7)}`);
    const form = await openForm();
    const link = form.in.getByRole("link", {
      name: "Nächste Aufgabe der Reihe: fällig am Di., 15.12.2026",
    });
    expect(link).toHaveAttribute("href", `/tasks/${ID(8)}`);
  });

  it("marks a repeating task in the list, in words for screen readers", async () => {
    taskApi({ recurring: true });
    renderApp(`/projects/${ID(5)}`);
    const row = (await screen.findByRole("link", { name: /Sicherung prüfen/ })).closest("li");
    expect(within(row as HTMLElement).getByText("Wiederholt sich")).toBeInTheDocument();
  });
});

describe("describeRecurrence", () => {
  const text = (rule: RecurrenceRule, locale = "de") =>
    describeRecurrence(i18n.getFixedT(locale), rule, locale);
  const schedule = (rule: Omit<RecurrenceRule, "mode">): RecurrenceRule => ({
    ...rule,
    mode: "SCHEDULE",
  });

  it("puts every kind of rule into a sentence", () => {
    expect(text(schedule({ unit: "DAY", interval: 1 }))).toBe("Jeden Tag");
    expect(text(schedule({ unit: "DAY", interval: 3 }))).toBe("Alle 3 Tage");
    expect(text(schedule({ unit: "WEEK", interval: 1, weekdays: [4, 1] }))).toBe(
      "Jede Woche am Montag und Donnerstag",
    );
    expect(text(schedule({ unit: "WEEK", interval: 2, weekdays: [1, 3, 5] }))).toBe(
      "Alle 2 Wochen am Montag, Mittwoch und Freitag",
    );
    expect(text(schedule({ unit: "MONTH", interval: 3, monthly: { kind: "DAY", day: 31 } }))).toBe(
      "Alle 3 Monate am 31.",
    );
    expect(
      text(
        schedule({
          unit: "MONTH",
          interval: 1,
          monthly: { kind: "NTH_WEEKDAY", nth: -1, weekday: 5 },
        }),
      ),
    ).toBe("Jeden Monat am letzten Freitag");
    expect(text(schedule({ unit: "YEAR", interval: 1, yearly: { month: 2, day: 29 } }))).toBe(
      "Jedes Jahr am 29. Februar",
    );
    expect(text({ unit: "DAY", interval: 10, mode: "COMPLETION", endDate: "2026-12-31" })).toBe(
      "Alle 10 Tage, gezählt ab dem Abhaken, bis Do., 31.12.2026",
    );
  });

  it("has an English sentence for every kind as well", () => {
    expect(text(schedule({ unit: "WEEK", interval: 2, weekdays: [1, 4] }), "en")).toBe(
      "Every 2 weeks on Monday and Thursday",
    );
    expect(text({ unit: "MONTH", interval: 1, mode: "COMPLETION" }, "en")).toBe(
      "Every month, counted from checking off",
    );
  });
});
