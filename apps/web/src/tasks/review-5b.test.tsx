import type { LabelInfo, TaskDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { detailRow, openDetail } from "@/test/task-view";
import { clearDate, setDate, setTime } from "@/test/date";
import { choose } from "@/test/select";

// What the review of phase 5b found in the new task view (U1): controls that were switched
// off while saving, choices that were dropped, a focus that fell to the top of the view.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const urgent: LabelInfo = { id: ID(3), name: "Dringend", color: "rot" };
const network: LabelInfo = { id: ID(4), name: "Netzwerk", color: "blau" };
const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Switch-Tausch vorbereiten",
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
 * The task as the server keeps it: a change is stored and answered, after `delay`
 * milliseconds.
 */
function taskApi(options: { task?: Partial<TaskDetails>; delay?: number } = {}) {
  let stored: TaskDetails = { ...task, ...options.task };
  const result = mockApi({
    delay: (call) => (call.method === "PATCH" ? (options.delay ?? 0) : 0),
    handler: (call: MockCall) => {
      if (call.method === "PATCH" && call.path === `/tasks/${ID(7)}`) {
        const body = call.body as {
          priority?: TaskDetails["priority"];
          starred?: boolean;
          labelIds?: string[];
          assigneeIds?: string[];
          due?: { date: string; time: string | null } | null;
          recurrence?: TaskDetails["recurrence"];
          start?: string | null;
        };
        stored = {
          ...stored,
          ...(body.priority === undefined ? {} : { priority: body.priority }),
          ...(body.starred === undefined ? {} : { starred: body.starred }),
          ...(body.labelIds === undefined
            ? {}
            : { labels: [urgent, network].filter((label) => body.labelIds?.includes(label.id)) }),
          ...(body.assigneeIds === undefined
            ? {}
            : { assignees: [anna, max].filter((person) => body.assigneeIds?.includes(person.id)) }),
          ...(body.due === undefined
            ? {}
            : body.due === null
              ? { dueDate: null, dueAt: null, recurrence: null }
              : { dueDate: body.due.date, dueAt: null }),
          ...(body.recurrence === undefined ? {} : { recurrence: body.recurrence }),
          ...(body.start === undefined ? {} : { startDate: body.start }),
        };
        return { body: stored };
      }
      if (call.method !== "GET") return undefined;
      if (call.path === `/tasks/${ID(7)}`) return { body: stored };
      if (call.path === "/labels") return { body: [urgent, network] };
      if (call.path === `/projects/${ID(5)}/people`) return { body: [anna, max] };
      if (/customers|directory|teams|reminders|comments/.test(call.path)) return { body: [] };
      return undefined;
    },
  });
  const patches = () =>
    result.calls.filter((call) => call.method === "PATCH").map((call) => call.body);
  return { ...result, patches };
}

describe("controls stay reachable while a change is on its way (review of phase 5b)", () => {
  it("keeps the label boxes usable and the focus on them; a second tick is not lost", async () => {
    const user = userEvent.setup();
    const { patches } = taskApi({ delay: 120 });
    renderApp(`/tasks/${ID(7)}`);
    const area = await openDetail("Labels");
    const first = await within(area).findByRole("checkbox", { name: "Netzwerk" });
    const second = within(area).getByRole("checkbox", { name: "Dringend" });

    first.focus();
    await user.keyboard(" ");
    // On its way: the box shows the choice, is not switched off and keeps the focus.
    expect(patches()).toEqual([{ labelIds: [network.id] }]);
    expect(first).toBeChecked();
    expect(first).toBeEnabled();
    expect(first).toHaveFocus();
    expect(second).toBeEnabled();
    // A second label, ticked before the first answer is there, is sent after it.
    await user.click(second);
    expect(second).toBeChecked();
    await waitFor(() => {
      expect(patches()).toHaveLength(2);
    });
    expect(new Set((patches()[1] as { labelIds: string[] }).labelIds)).toEqual(
      new Set([network.id, urgent.id]),
    );
    await waitFor(() => {
      expect(detailRowText("Labels")).toMatch(/Dringend/);
    });
    expect(detailRowText("Labels")).toMatch(/Netzwerk/);
    expect(first).toBeChecked();
    expect(second).toBeChecked();
  });

  it("keeps the star focused while it saves", async () => {
    const user = userEvent.setup();
    const { patches } = taskApi({ delay: 120 });
    renderApp(`/tasks/${ID(7)}`);
    const star = await screen.findByRole("button", {
      name: "Als wichtig markieren: Switch-Tausch vorbereiten",
    });
    star.focus();
    await user.keyboard(" ");
    expect(patches()).toEqual([{ starred: true }]);
    // Not switched off: a button that is switched off drops the focus.
    expect(star).toBeEnabled();
    expect(star).toHaveFocus();
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Wichtig, Markierung entfernen: Switch-Tausch vorbereiten",
        }),
      ).toHaveFocus();
    });
  });

  it("takes the last choice of a list made with the keyboard, not the first", async () => {
    const user = userEvent.setup();
    const { patches } = taskApi({ delay: 120 });
    renderApp(`/tasks/${ID(7)}`);
    const priority = await screen.findByRole("combobox", { name: "Priorität" });
    // Arrow keys change a list one step at a time; each step is a choice.
    await choose(user, priority, "Niedrig");
    expect(priority).toHaveAttribute("data-value", "LOW");
    await choose(user, priority, "Mittel");
    await choose(user, priority, "Hoch");
    // The list shows the last choice at once, and that is what ends up stored.
    expect(priority).toHaveAttribute("data-value", "HIGH");
    await waitFor(() => {
      expect(patches().at(-1)).toEqual({ priority: "HIGH" });
    });
    await waitFor(() => {
      expect(patches()).toEqual([
        { priority: "LOW" },
        { priority: "MEDIUM" },
        { priority: "HIGH" },
      ]);
    });
    await waitFor(() => {
      expect(priority).toHaveAttribute("data-value", "HIGH");
    });
  });

  it("removes the due date also when a changed date is still being saved", async () => {
    const user = userEvent.setup();
    const { patches } = taskApi({ task: { dueDate: "2099-12-31" }, delay: 120 });
    renderApp(`/tasks/${ID(7)}`);
    const area = await openDetail("Fälligkeit");
    const date = within(area).getByRole("combobox", { name: "Fälligkeit" });
    await setDate(user, date, "2100-01-15");
    // The new day is still on its way; "Entfernen" is asked for right after it.
    await clearDate(user, date);
    await waitFor(() => {
      expect(patches()).toEqual([{ due: { date: "2100-01-15", time: null } }, { due: null }]);
    });
    await waitFor(() => {
      expect(detailRowText("Fälligkeit")).toBe("Fälligkeit: Keine");
    });
  });
});

describe("the focus stays with the row when its control goes away (review of phase 5b)", () => {
  it("is back on the date field after 'Entfernen', not at the top of the view", async () => {
    const user = userEvent.setup();
    taskApi({ task: { dueDate: "2099-12-31" } });
    renderApp(`/tasks/${ID(7)}`);
    const area = await openDetail("Fälligkeit");
    const date = within(area).getByRole("combobox", { name: "Fälligkeit" });
    await user.click(date);
    const remove = screen.getByRole("button", { name: "Entfernen" });
    remove.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(remove).not.toBeInTheDocument();
    });
    // The button went with its popup; the focus is on the field it belonged to.
    await waitFor(() => {
      expect(date).toHaveFocus();
    });
    await waitFor(() => {
      expect(detailRowText("Fälligkeit")).toBe("Fälligkeit: Keine");
    });
    expect(date).toHaveFocus();
  });

  it("goes to the row after the repetition was saved and the form built anew", async () => {
    const user = userEvent.setup();
    taskApi({ task: { dueDate: "2099-12-31" } });
    renderApp(`/tasks/${ID(7)}`);
    const area = await openDetail("Wiederholung");
    await choose(user, within(area).getByRole("combobox", { name: "Wiederholen" }), "Täglich");
    const save = within(area).getByRole("button", { name: "Wiederholung speichern" });
    save.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(detailRowText("Wiederholung")).toBe("Wiederholung: Jeden Tag");
    });
    await waitFor(async () => {
      expect(await detailRow("Wiederholung")).toHaveFocus();
    });
  });

  it("goes to the button with the plus when a start was removed, although the rest is folded away (V69)", async () => {
    const user = userEvent.setup();
    taskApi({ task: { dueDate: "2099-12-31", startDate: "2099-12-01" } });
    renderApp(`/tasks/${ID(7)}`);
    const start = await screen.findByRole("combobox", { name: "Start" });
    expect(screen.getByRole("button", { name: "Mehr hinzufügen" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await clearDate(user, start);
    await waitFor(() => {
      const again = screen.getByRole("combobox", { name: "Start" });
      expect(again).toHaveTextContent("Start hinzufügen");
      expect(again).toHaveFocus();
    });
  });

  it("leaves the focus alone when the user has gone on to another row", async () => {
    const user = userEvent.setup();
    taskApi({ task: { dueDate: "2099-12-31" }, delay: 120 });
    renderApp(`/tasks/${ID(7)}`);
    const area = await openDetail("Fälligkeit");
    await clearDate(user, within(area).getByRole("combobox", { name: "Fälligkeit" }));
    // Before the answer is there, the user goes on to the priority.
    const priority = screen.getByRole("combobox", { name: "Priorität" });
    priority.focus();
    await waitFor(() => {
      expect(detailRowText("Fälligkeit")).toBe("Fälligkeit: Keine");
    });
    expect(priority).toHaveFocus();
  });
});

describe("what a closed row says (review of phase 5b)", () => {
  it("names the next task of a series on a task that was checked off", async () => {
    taskApi({ task: { done: true, nextTask: { id: ID(8), dueDate: "2026-12-15" } } });
    renderApp(`/tasks/${ID(7)}`);
    const row = await detailRow("Wiederholung");
    // Not "Keine Wiederholung.": the series goes on with another task.
    expect(row).toHaveTextContent(
      "Wiederholung: Nächste Aufgabe der Reihe: fällig am Di., 15.12.2026",
    );
    // The way to it is in the row.
    const area = await openDetail("Wiederholung");
    expect(
      within(area).getByRole("link", {
        name: "Nächste Aufgabe der Reihe: fällig am Di., 15.12.2026",
      }),
    ).toHaveAttribute("href", `/tasks/${ID(8)}`);
  });
});

describe("a time without a date (review of phase 5b)", () => {
  it("cannot be entered: the time is offered once a day is chosen (V10)", async () => {
    const user = userEvent.setup();
    const { patches } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const area = await openDetail("Fälligkeit");
    const date = within(area).getByRole("combobox", { name: "Fälligkeit" });
    await user.click(date);
    // Without a day there is nothing to add a time to, so nothing can be sent half.
    expect(screen.queryByRole("button", { name: "Uhrzeit hinzufügen" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Uhrzeit")).not.toBeInTheDocument();
    expect(patches()).toEqual([]);

    // With the day the time can follow; each is saved as it is chosen.
    await setDate(user, date, "2099-12-31");
    await setTime(user, date, "16:00");
    expect(patches()).toEqual([
      { due: { date: "2099-12-31", time: null } },
      { due: { date: "2099-12-31", time: "16:00" } },
    ]);
  });
});

/** What the row of a detail shows, e.g. "Fälligkeit: Keine Fälligkeit.". */
/** What the row or the button of a detail says; due date and priority are the control itself. */
function detailRowText(name: string): string {
  const row =
    screen.queryByRole("combobox", { name }) ??
    screen.getByRole("button", { name: new RegExp(`^${name}\\s*:`) });
  return row.textContent.replace(/\s+/g, " ").trim();
}

describe("saving by itself fails after the field is gone (review of phase 5b)", () => {
  const refuse = { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } };
  /** The task on a board, so that it can be opened in the panel. */
  function boardApi(dueDate: string | null = null, delay = 30) {
    return mockApi({
      delay: (call) => (call.method === "PATCH" ? delay : 0),
      handler: (call: MockCall) => {
        if (call.method === "PATCH") return refuse;
        if (call.method !== "GET") return undefined;
        if (call.path === `/tasks/${ID(7)}`) return { body: { ...task, dueDate } };
        if (call.path === `/projects/${ID(5)}`) {
          return {
            body: {
              id: ID(5),
              name: "Kunden-Onboarding",
              kind: "PROJECT",
              visibility: "PRIVATE",
              defaultRole: "EDIT",
              owner: anna,
              customer: null,
              role: "OWNER",
              archivedAt: null,
              shares: [],
            },
          };
        }
        if (call.path === `/projects/${ID(5)}/board`) {
          return {
            body: {
              columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
              tasks: [
                {
                  id: ID(7),
                  projectId: ID(5),
                  columnId: ID(6),
                  title: task.title,
                  done: false,
                  position: 0,
                  dueDate,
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
              ],
            },
          };
        }
        if (call.path === "/labels") return { body: [] };
        if (/people|customers|directory|teams|reminders|comments/.test(call.path)) {
          return { body: [] };
        }
        return undefined;
      },
    });
  }

  it("says on the page that the title was not saved, when the panel was closed over it", async () => {
    const user = userEvent.setup();
    boardApi();
    renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("link", { name: "Switch-Tausch vorbereiten" }));
    const title = await screen.findByRole("textbox", { name: "Titel" });
    await user.clear(title);
    await user.type(title, "Switch tauschen");
    // Escape closes the panel and saves what was typed. The server refuses.
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    // The field is gone; the page says what happened, and the message stays until closed.
    const notice = await screen.findByText(
      "Der Titel von „Switch-Tausch vorbereiten“ wurde nicht gespeichert. Dafür fehlt dir die Berechtigung.",
    );
    expect(notice.closest("[role=alert]")).not.toBeNull();
    expect(screen.getByRole("link", { name: "Switch-Tausch vorbereiten" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Meldung schließen" }));
    expect(notice).not.toBeInTheDocument();
  });

  it("says so for a date as well, when the panel was closed before the answer came", async () => {
    const user = userEvent.setup();
    boardApi(null, 250);
    renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("link", { name: "Switch-Tausch vorbereiten" }));
    const area = await openDetail("Fälligkeit");
    await setDate(user, within(area).getByRole("combobox", { name: "Fälligkeit" }), "2099-12-31");
    // The day is on its way. Closing the panel takes the field away before the refusal comes.
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      await screen.findByText(
        "Die Fälligkeit von „Switch-Tausch vorbereiten“ wurde nicht gespeichert. Dafür fehlt dir die Berechtigung.",
      ),
    ).toBeInTheDocument();
  });

  it("lets the browser ask before the tab is closed over a title that is not saved yet", async () => {
    const user = userEvent.setup();
    boardApi();
    renderApp(`/tasks/${ID(7)}`);
    const title = await screen.findByRole("textbox", { name: "Titel" });
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    // Nothing typed: the tab just closes.
    expect(leave()).toBe(false);
    await user.type(title, " heute");
    expect(leave()).toBe(true);
  });
});
