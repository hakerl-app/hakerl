import {
  MY_DAY_LIMIT,
  type MyDayInfo,
  type MyDaySuggestion,
  type TaskDetails,
  type ViewTask,
} from "@hakerl/shared";
import { createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_INBOX, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose, offered } from "@/test/select";

// "Mein Tag" in the interface (B1, spec 4.3). The rules themselves (what is suggested,
// when the day ends, who sees what) are tested in apps/api/test/my-day.http.spec.ts; moving
// rows by hand is tested in the browser (e2e/tests/my-day.spec.ts).

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const row = (id: string, title: string, extra: Partial<ViewTask> = {}): ViewTask => ({
  id,
  projectId: ID(5),
  columnId: ID(6),
  title,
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
  projectName: "Kunden-Onboarding",
  role: "OWNER",
  ...extra,
});
const suggestion = (
  id: string,
  title: string,
  reason: MyDaySuggestion["reason"],
  extra: Partial<ViewTask> = {},
): MyDaySuggestion => ({ ...row(id, title, extra), reason });

const filled: MyDayInfo = {
  day: "2026-11-25",
  tasks: [
    row(ID(1), "Neuen Mitarbeiter anlegen"),
    row(ID(2), "Rückruf wegen Drucker", {
      projectName: "Meine Aufgaben",
      projectId: TEST_INBOX.id,
    }),
    row(ID(3), "Schon erledigt", { done: true }),
  ],
  suggestions: [
    suggestion(ID(7), "Switch-Tausch vorbereiten", "dueToday"),
    suggestion(ID(8), "USV-Akkus nachbestellen", "overdue", { projectName: "Intern" }),
    suggestion(ID(9), "Backup-Bericht kontrollieren", "lastList"),
  ],
  schedule: [],
};
const emptyDay: MyDayInfo = { day: "2026-11-25", tasks: [], suggestions: [], schedule: [] };

function myDayApi(
  options: {
    info?: MyDayInfo;
    counts?: number;
    extra?: (call: MockCall) => { status?: number; body?: unknown } | undefined;
    /** How long an answer takes, in milliseconds. */
    delay?: (call: MockCall) => number;
  } = {},
) {
  let info = options.info ?? filled;
  return mockApi({
    ...(options.delay ? { delay: options.delay } : {}),
    handler: (call) => {
      const custom = options.extra?.(call);
      if (custom) return custom;
      if (call.path === "/my-day" && call.method === "GET") return { body: info };
      if (call.path === "/my-day" && call.method === "POST") {
        const { taskId } = call.body as { taskId: string };
        const taken = info.suggestions.find((entry) => entry.id === taskId);
        info = {
          ...info,
          tasks: [
            ...info.tasks,
            taken ?? row(taskId, "Neu notiert", { projectName: "Meine Aufgaben" }),
          ],
          suggestions: info.suggestions.filter((entry) => entry.id !== taskId),
        };
        return { body: info };
      }
      if (call.method === "DELETE" && call.path.startsWith("/my-day/")) {
        info = { ...info, tasks: info.tasks.filter((task) => !call.path.endsWith(task.id)) };
        return { body: info };
      }
      if (call.method === "POST" && call.path === `/projects/${TEST_INBOX.id}/tasks`) {
        return { status: 201, body: { id: ID(4), projectId: TEST_INBOX.id } };
      }
      if (call.method === "GET" && call.path === "/views/counts") {
        return {
          body: {
            today: 0,
            planned: 0,
            important: 0,
            assigned: 0,
            overdue: 0,
            inbox: 0,
            myDay: options.counts ?? 0,
          },
        };
      }
      return undefined;
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
});

describe("the page Mein Tag (B1)", () => {
  it("shows the day, the number of open tasks and the list in its order", async () => {
    myDayApi();
    renderApp("/my-day");

    // Wednesday 25 November 2026; two of the three tasks are open. The day and the number
    // stand below the title, in the header (V34).
    expect(await screen.findByText("Mittwoch, 25. November · 2 offen")).toBeInTheDocument();
    expect(screen.getByRole("banner")).toHaveTextContent("Mittwoch, 25. November · 2 offen");
    // "Heute" holds what is open, in its order, and counts it.
    const today = screen.getByRole("region", { name: "Heute" });
    expect(
      within(today)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Neuen Mitarbeiter anlegenKunden-Onboarding",
      "Rückruf wegen DruckerMeine Aufgaben",
    ]);
    expect(today).toHaveTextContent(/^Heute\s*2/);
    // What is done today stands in a group of its own below.
    const done = screen.getByRole("region", { name: "Heute erledigt" });
    expect(
      within(done)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Schon erledigtKunden-Onboarding"]);
    expect(within(done).getByRole("checkbox", { name: "Erledigt: Schon erledigt" })).toBeChecked();
    expect(within(done).getByRole("link", { name: /Schon erledigt/ })).toHaveClass("line-through");
    // The groups in this order: Heute, Vorschläge, Heute erledigt.
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent)
        .filter((text) => /Heute|Vorschläge/.test(text)),
    ).toEqual(["Heute", "Vorschläge", "Heute erledigt"]);
  });

  it("offers a handle to move each row, with instructions for the keyboard", async () => {
    myDayApi();
    renderApp("/my-day");
    const handle = await screen.findByRole("button", {
      name: "Verschieben: Neuen Mitarbeiter anlegen",
    });
    expect(handle).toHaveAccessibleDescription(/Mit der Leertaste aufnehmen/);
    // German also for the kind of control that screen readers name.
    expect(handle).toHaveAttribute("aria-roledescription", "sortierbar");
    // What is open can be ordered; what is done has no handle.
    expect(screen.getAllByRole("button", { name: /^Verschieben: / })).toHaveLength(2);
  });

  it("checks a task off and stars it right in the list", async () => {
    const user = userEvent.setup();
    const { calls } = myDayApi({
      extra: (call) =>
        call.method === "PATCH" ? { body: { id: ID(1), projectId: ID(5) } } : undefined,
    });
    renderApp("/my-day");
    await user.click(
      await screen.findByRole("checkbox", { name: "Erledigt: Neuen Mitarbeiter anlegen" }),
    );
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(1)}`,
      body: { done: true },
    });
  });

  it("takes a task off the list", async () => {
    const user = userEvent.setup();
    const { calls } = myDayApi();
    renderApp("/my-day");
    await user.click(
      await screen.findByRole("button", {
        name: "Aus „Mein Tag“ entfernen: Rückruf wegen Drucker",
      }),
    );
    expect(calls).toContainEqual({ method: "DELETE", path: `/my-day/${ID(2)}`, body: undefined });
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: /Rückruf wegen Drucker/ })).not.toBeInTheDocument();
    });
    // The focus goes to the row that took its place in its group, here the last one left,
    // not to nowhere.
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Aus „Mein Tag“ entfernen: Neuen Mitarbeiter anlegen" }),
      ).toHaveFocus();
    });
  });

  it("puts a task that was taken off back at its place with „Rückgängig“ (V52)", async () => {
    const user = userEvent.setup();
    const before = filled.tasks.map((task) => task.id);
    const { calls } = myDayApi({
      extra: (call) =>
        call.method === "PUT" && call.path === "/my-day/order" ? { body: filled } : undefined,
    });
    renderApp("/my-day");
    await user.click(
      await screen.findByRole("button", {
        name: "Aus „Mein Tag“ entfernen: Rückruf wegen Drucker",
      }),
    );
    const text = await screen.findByText("„Rückruf wegen Drucker“ aus „Mein Tag“ entfernt.");
    const notice = text.closest<HTMLElement>("[data-undo]");
    if (!notice) throw new Error("no notice");
    await user.click(within(notice).getByRole("button", { name: "Rückgängig" }));
    // On the list again, and in the order from before.
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: "/my-day/order",
        body: { taskIds: before },
      });
    });
    expect(calls).toContainEqual({ method: "POST", path: "/my-day", body: { taskId: ID(2) } });
    expect(await screen.findByRole("link", { name: /Rückruf wegen Drucker/ })).toBeInTheDocument();
  });

  it("puts the focus into the field for a new task when the last row is taken off", async () => {
    const user = userEvent.setup();
    myDayApi({ info: { ...emptyDay, tasks: [row(ID(1), "Einzige Aufgabe")] } });
    renderApp("/my-day");
    await user.click(
      await screen.findByRole("button", { name: "Aus „Mein Tag“ entfernen: Einzige Aufgabe" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Neue Aufgabe für heute" })).toHaveFocus();
    });
  });

  it("names the limit when the day is full, and creates no second task on a new try", async () => {
    const user = userEvent.setup();
    let full = true;
    const { calls } = myDayApi({
      info: emptyDay,
      extra: (call) =>
        call.method === "POST" && call.path === "/my-day" && full
          ? { status: 400, body: { statusCode: 400, code: "MY_DAY_FULL", message: "full" } }
          : undefined,
    });
    renderApp("/my-day");
    const field = await screen.findByRole("textbox", { name: "Neue Aufgabe für heute" });
    await user.type(field, "Milch kaufen{Enter}");
    // The message names what was typed, and the text is back in the line.
    expect(
      await screen.findByText(
        "„Milch kaufen“ wurde nicht gespeichert. „Mein Tag“ ist voll: Mehr als 100 Aufgaben an einem Tag sind nicht möglich.",
      ),
    ).toBeInTheDocument();
    expect(field).toHaveValue("Milch kaufen");

    // Room again: the same text is sent once more. The task from the first try is used.
    full = false;
    await user.type(field, "{Enter}");
    expect(await screen.findByRole("link", { name: /Neu notiert/ })).toBeInTheDocument();
    const created = calls.filter(
      (call) => call.method === "POST" && call.path === `/projects/${TEST_INBOX.id}/tasks`,
    );
    expect(created).toHaveLength(1);
    expect(calls.filter((call) => call.method === "POST" && call.path === "/my-day")).toEqual([
      { method: "POST", path: "/my-day", body: { taskId: ID(4) } },
      { method: "POST", path: "/my-day", body: { taskId: ID(4) } },
    ]);
  });

  // Review of step 3: the line is free again at once, so entries can overlap.
  describe("with two tasks typed one right after the other", () => {
    const posts = (calls: MockCall[]) =>
      calls
        .filter((call) => call.method === "POST")
        .map((call) => `${call.path} ${JSON.stringify(call.body)}`);
    const TASKS = `/projects/${TEST_INBOX.id}/tasks`;

    it("sends them one at a time, in the order they were typed", async () => {
      const user = userEvent.setup();
      let made = 0;
      const { calls } = myDayApi({
        info: emptyDay,
        delay: (call) => (call.method === "POST" ? 60 : 0),
        extra: (call) => {
          if (call.method !== "POST" || call.path !== TASKS) return undefined;
          made += 1;
          return { status: 201, body: { id: ID(3 + made), projectId: TEST_INBOX.id } };
        },
      });
      renderApp("/my-day");
      const field = await screen.findByRole("textbox", { name: "Neue Aufgabe für heute" });
      await user.type(field, "Erste{Enter}Zweite{Enter}");
      expect(field).toHaveValue("");
      await waitFor(
        () => {
          expect(posts(calls)).toHaveLength(4);
        },
        { timeout: 3000 },
      );
      // The second task starts only when the first one is on the list.
      expect(posts(calls)).toEqual([
        `${TASKS} {"title":"Erste"}`,
        `/my-day {"taskId":"${ID(4)}"}`,
        `${TASKS} {"title":"Zweite"}`,
        `/my-day {"taskId":"${ID(5)}"}`,
      ]);
    });

    it("creates no second task on a new try, also when another entry came in between", async () => {
      const user = userEvent.setup();
      let made = 0;
      let full = true;
      const { calls } = myDayApi({
        info: emptyDay,
        // Long enough that both are typed before the first answer, on a busy computer too.
        delay: (call) => (call.method === "POST" ? 300 : 0),
        extra: (call) => {
          if (call.method !== "POST") return undefined;
          if (call.path === TASKS) {
            made += 1;
            return { status: 201, body: { id: ID(3 + made), projectId: TEST_INBOX.id } };
          }
          // The first task does not get on the list at first; the second one does.
          return call.path === "/my-day" &&
            (call.body as { taskId: string }).taskId === ID(4) &&
            full
            ? { status: 400, body: { statusCode: 400, code: "MY_DAY_FULL", message: "full" } }
            : undefined;
        },
      });
      renderApp("/my-day");
      const field = await screen.findByRole("textbox", { name: "Neue Aufgabe für heute" });
      await user.type(field, "Erste{Enter}Zweite{Enter}");
      await waitFor(
        () => {
          expect(posts(calls)).toContain(`/my-day {"taskId":"${ID(5)}"}`);
        },
        { timeout: 3000 },
      );
      // The first entry is back in the line. Sent again, it uses the task that exists.
      expect(field).toHaveValue("Erste");
      full = false;
      await user.type(field, "{Enter}");
      await waitFor(
        () => {
          expect(
            posts(calls).filter((post) => post === `/my-day {"taskId":"${ID(4)}"}`),
          ).toHaveLength(2);
        },
        { timeout: 3000 },
      );
      expect(posts(calls).filter((post) => post === `${TASKS} {"title":"Erste"}`)).toHaveLength(1);
    });
  });

  it("says that everything is done when the tasks of today are all checked off (review of step 3)", async () => {
    myDayApi({
      info: { ...emptyDay, tasks: [row(ID(3), "Schon erledigt", { done: true })] },
    });
    renderApp("/my-day");
    expect(await screen.findByRole("region", { name: "Heute erledigt" })).toBeInTheDocument();
    // Something was planned, and it is done: "nichts geplant" would be wrong.
    expect(
      screen.queryByRole("heading", { name: "Für heute ist nichts geplant" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Für heute ist alles erledigt" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Notiere eine weitere Aufgabe oder übernimm einen Vorschlag."),
    ).toBeInTheDocument();
  });

  it("notes a new task: it goes to the inbox and on the list", async () => {
    const user = userEvent.setup();
    const { calls } = myDayApi();
    renderApp("/my-day");
    const field = await screen.findByRole("textbox", { name: "Neue Aufgabe für heute" });
    // No button next to the line (V34): Enter adds. The small control in the line says where
    // the task goes; without a choice that is the inbox.
    expect(field).toHaveAttribute("placeholder", "Für heute anlegen");
    expect(screen.queryByRole("button", { name: "Aufgabe hinzufügen" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Wohin die neue Aufgabe kommt" }),
    ).toHaveTextContent("Meine Aufgaben");
    await user.type(field, "Neu notiert{Enter}");

    await waitFor(() => {
      expect(calls).toContainEqual({ method: "POST", path: "/my-day", body: { taskId: ID(4) } });
    });
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${TEST_INBOX.id}/tasks`,
      body: { title: "Neu notiert" },
    });
    expect(await screen.findByRole("link", { name: /Neu notiert/ })).toBeInTheDocument();
    expect(field).toHaveValue("");
    // The line keeps the focus for the next task.
    expect(field).toHaveFocus();
  });

  it("puts a new task into the project that is chosen in the line", async () => {
    const user = userEvent.setup();
    const onboarding = {
      id: ID(5),
      name: "Kunden-Onboarding",
      kind: "PROJECT",
      visibility: "PRIVATE",
      defaultRole: "EDIT",
      owner: { id: TEST_USER.id, name: "Anna Kern", initials: "AK" },
      customer: null,
      role: "OWNER",
      archivedAt: null,
    };
    const readOnly = { ...onboarding, id: ID(6), name: "Nur zum Lesen", role: "READ" };
    const { calls } = myDayApi({
      extra: (call) => {
        if (call.method === "GET" && call.path === "/projects") {
          return { body: [onboarding, readOnly] };
        }
        if (call.method === "POST" && call.path === `/projects/${ID(5)}/tasks`) {
          return { status: 201, body: { id: ID(4), projectId: ID(5) } };
        }
        return undefined;
      },
    });
    renderApp("/my-day");
    const where = await screen.findByRole("combobox", { name: "Wohin die neue Aufgabe kommt" });
    // Offered are the inbox and the places the user may edit.
    await waitFor(async () => {
      expect(await offered(user, where)).toEqual(["Meine Aufgaben", "Kunden-Onboarding"]);
    });
    await choose(user, where, "Kunden-Onboarding");
    expect(where).toHaveTextContent("Kunden-Onboarding");
    await user.type(
      screen.getByRole("textbox", { name: "Neue Aufgabe für heute" }),
      "Für das Projekt{Enter}",
    );
    await waitFor(() => {
      expect(calls).toContainEqual({ method: "POST", path: "/my-day", body: { taskId: ID(4) } });
    });
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${ID(5)}/tasks`,
      body: { title: "Für das Projekt" },
    });
    expect(
      calls.some(
        (call) => call.method === "POST" && call.path === `/projects/${TEST_INBOX.id}/tasks`,
      ),
    ).toBe(false);
    // The choice stays for the next task.
    expect(where).toHaveTextContent("Kunden-Onboarding");
  });

  it("says so when the day is empty and nothing is suggested", async () => {
    const user = userEvent.setup();
    myDayApi({ info: emptyDay });
    renderApp("/my-day");
    expect(await screen.findByText("Mittwoch, 25. November · 0 offen")).toBeInTheDocument();
    // The empty state (V44): heading, one sentence, and the action leads to the field above.
    expect(
      screen.getByRole("heading", { level: 3, name: "Für heute ist nichts geplant" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^Drei Wege führen hierher: oben eine Aufgabe eintippen/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Aufgabe notieren" }));
    expect(screen.getByRole("textbox", { name: "Neue Aufgabe für heute" })).toHaveFocus();
    // Nothing is suggested: no group for it, and no sentence about nothing.
    expect(screen.queryByRole("region", { name: "Vorschläge" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Heute erledigt" })).not.toBeInTheDocument();
  });

  it("says so when a change fails", async () => {
    const user = userEvent.setup();
    myDayApi({
      extra: (call) =>
        call.method === "DELETE"
          ? { status: 500, body: { statusCode: 500, code: "INTERNAL", message: "boom" } }
          : undefined,
    });
    renderApp("/my-day");
    await user.click(
      await screen.findByRole("button", {
        name: "Aus „Mein Tag“ entfernen: Rückruf wegen Drucker",
      }),
    );
    expect(await screen.findByText(/Das hat nicht geklappt/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Rückruf wegen Drucker/ })).toBeInTheDocument();
  });
});

describe("suggestions (B1)", () => {
  it("name the reason and the project, and are taken over with one button", async () => {
    const user = userEvent.setup();
    const { calls } = myDayApi();
    renderApp("/my-day");

    const suggestions = await screen.findByRole("region", { name: "Vorschläge" });
    expect(
      within(suggestions)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Switch-Tausch vorbereitenHeute fällig · Kunden-OnboardingHinzufügen",
      "USV-Akkus nachbestellenÜberfällig · InternHinzufügen",
      "Backup-Bericht kontrollierenZuletzt in „Mein Tag“ · Kunden-OnboardingHinzufügen",
    ]);

    await user.click(
      within(suggestions).getByRole("button", {
        name: "Zu „Mein Tag“ hinzufügen: USV-Akkus nachbestellen",
      }),
    );
    expect(calls).toContainEqual({ method: "POST", path: "/my-day", body: { taskId: ID(8) } });
    // It moves from the suggestions to the list of today.
    const today = screen.getByRole("region", { name: "Heute" });
    expect(await within(today).findByRole("link", { name: /USV-Akkus/ })).toBeInTheDocument();
    expect(within(suggestions).queryByText("USV-Akkus nachbestellen")).not.toBeInTheDocument();
    // The focus is on the suggestion that moved up into its place.
    await waitFor(() => {
      expect(
        within(suggestions).getByRole("button", {
          name: "Zu „Mein Tag“ hinzufügen: Backup-Bericht kontrollieren",
        }),
      ).toHaveFocus();
    });
  });
});

describe("the focus after a row left its list (B1)", () => {
  it("is left alone when the user has gone on to something else meanwhile", async () => {
    const user = userEvent.setup();
    // Taking a suggestion takes a moment.
    myDayApi({ delay: (call) => (call.method === "POST" && call.path === "/my-day" ? 150 : 0) });
    renderApp("/my-day");
    const suggestions = await screen.findByRole("region", { name: "Vorschläge" });
    await user.click(
      within(suggestions).getByRole("button", {
        name: "Zu „Mein Tag“ hinzufügen: USV-Akkus nachbestellen",
      }),
    );
    // Before the answer is there, the user goes on to the field for a new task and types.
    const field = screen.getByRole("textbox", { name: "Neue Aufgabe für heute" });
    await user.click(field);
    await user.keyboard("Notiz");
    // The suggestion arrives in the list of today ...
    const today = screen.getByRole("region", { name: "Heute" });
    expect(await within(today).findByRole("link", { name: /USV-Akkus/ })).toBeInTheDocument();
    await waitFor(() => {
      expect(within(suggestions).queryByText("USV-Akkus nachbestellen")).not.toBeInTheDocument();
    });
    // ... and the focus stays where the user put it: the next key goes into the field.
    expect(field).toHaveFocus();
    await user.keyboard(" fertig");
    expect(field).toHaveValue("Notiz fertig");
  });
});

describe("the turn of the day (B1, SPEC 4.3)", () => {
  it("asks again when the day ends on the user's clocks and shows the new list", async () => {
    // 23:59:40 in Vienna on 25 November; the list of the 26th is empty.
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-25T22:59:40.000Z") });
    let asked = 0;
    myDayApi({
      extra: (call) => {
        if (call.method !== "GET" || call.path !== "/my-day") return undefined;
        asked += 1;
        return { body: asked === 1 ? filled : { ...emptyDay, day: "2026-11-26" } };
      },
    });
    renderApp("/my-day");
    expect(await screen.findByText("Mittwoch, 25. November · 2 offen")).toBeInTheDocument();
    expect(asked).toBe(1);

    await vi.advanceTimersByTimeAsync(31_000);
    expect(await screen.findByText("Donnerstag, 26. November · 0 offen")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Neuen Mitarbeiter anlegen/ }),
    ).not.toBeInTheDocument();
  });
});

describe("Mein Tag elsewhere (B1)", () => {
  const task: TaskDetails = {
    ...row(ID(1), "Neuen Mitarbeiter anlegen"),
    description: "",
    doneAt: null,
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
  };
  const taskPage = (info: MyDayInfo, overrides: Partial<TaskDetails> = {}) =>
    myDayApi({
      info,
      extra: (call) => {
        if (call.method !== "GET") return undefined;
        if (call.path === `/tasks/${ID(1)}`) return { body: { ...task, ...overrides } };
        if (call.path.endsWith("/people") || call.path === "/customers?status=ACTIVE") {
          return { body: [] };
        }
        return undefined;
      },
    });

  it("puts a task on the list from the task view", async () => {
    const user = userEvent.setup();
    const { calls } = taskPage(emptyDay);
    renderApp(`/tasks/${ID(1)}`);
    const button = await screen.findByRole("button", { name: "Zu „Mein Tag“ hinzufügen" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await user.click(button);
    expect(calls).toContainEqual({ method: "POST", path: "/my-day", body: { taskId: ID(1) } });
    expect(await screen.findByRole("button", { name: "In „Mein Tag“" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows the task on the list at once while the answer is on its way (V50)", async () => {
    const user = userEvent.setup();
    myDayApi({
      info: emptyDay,
      delay: (call) => (call.method === "POST" && call.path === "/my-day" ? 400 : 0),
      extra: (call) => {
        if (call.method !== "GET") return undefined;
        if (call.path === `/tasks/${ID(1)}`) return { body: task };
        if (call.path.endsWith("/people") || call.path === "/customers?status=ACTIVE") {
          return { body: [] };
        }
        return undefined;
      },
    });
    renderApp(`/tasks/${ID(1)}`);
    await user.click(await screen.findByRole("button", { name: "Zu „Mein Tag“ hinzufügen" }));
    // Before the answer: the sun is filled and the button says so.
    expect(screen.getByRole("button", { name: "In „Mein Tag“" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("takes it off again from the task view", async () => {
    const user = userEvent.setup();
    const { calls } = taskPage(filled);
    renderApp(`/tasks/${ID(1)}`);
    await user.click(await screen.findByRole("button", { name: "In „Mein Tag“" }));
    expect(calls).toContainEqual({ method: "DELETE", path: `/my-day/${ID(1)}`, body: undefined });
    expect(
      await screen.findByRole("button", { name: "Zu „Mein Tag“ hinzufügen" }),
    ).toBeInTheDocument();
  });

  it("is offered to readers too, but not for archived tasks", async () => {
    taskPage(emptyDay, { role: "READ" });
    const first = renderApp(`/tasks/${ID(1)}`);
    expect(await screen.findByRole("button", { name: "Zu „Mein Tag“ hinzufügen" })).toBeEnabled();
    first.unmount();

    taskPage(emptyDay, { done: true, archivedAt: "2026-11-25T10:00:00.000Z" });
    renderApp(`/tasks/${ID(1)}`);
    expect(await screen.findByText("Diese Aufgabe liegt im Archiv.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Mein Tag/ })).not.toBeInTheDocument();
  });

  it("counts the open tasks of today in the sidebar", async () => {
    myDayApi({ counts: 2 });
    renderApp("/planned");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    expect(
      await within(nav).findByRole("link", { name: /^Mein Tag\s*,\s*2 Aufgaben$/ }),
    ).toBeInTheDocument();
  });
});

describe("pasting several lines into „Mein Tag“ (B8)", () => {
  /** Pastes the text into the field, as the clipboard of the browser does. */
  const paste = (field: HTMLElement, text: string) => {
    fireEvent(
      field,
      createEvent.paste(field, {
        clipboardData: { getData: (type: string) => (type === "text/plain" ? text : "") },
      }),
    );
  };
  const uuid = (prefix: number, n: number) =>
    `018f0000-0000-7000-8000-${String(prefix)}${String(n).padStart(11, "0")}`;

  it("makes the rest after a refusal when it fits the day, though the day filled meanwhile", async () => {
    const user = userEvent.setup();
    // Three places left: the three lines fit, and after the first the other two still do.
    const almostFull: MyDayInfo = {
      ...emptyDay,
      tasks: Array.from({ length: MY_DAY_LIMIT - 3 }, (_, index) =>
        row(uuid(1, index), `Nr. ${String(index)}`),
      ),
    };
    let refuse = true;
    let made = 0;
    const { calls } = myDayApi({
      info: almostFull,
      extra: (call) => {
        if (call.method !== "POST" || call.path !== `/projects/${TEST_INBOX.id}/tasks`) {
          return undefined;
        }
        if (refuse && (call.body as { title: string }).title === "Zwei") {
          return {
            status: 400,
            body: { statusCode: 400, code: "INVALID_INPUT", message: "Invalid input" },
          };
        }
        made += 1;
        return { status: 201, body: { id: uuid(2, made), projectId: TEST_INBOX.id } };
      },
    });
    renderApp("/my-day");
    paste(
      await screen.findByRole("textbox", { name: "Neue Aufgabe für heute" }),
      "Eins\nZwei\nDrei",
    );
    const dialog = await screen.findByRole("dialog", { name: "3 Aufgaben anlegen?" });
    await user.click(within(dialog).getByRole("button", { name: "3 Aufgaben anlegen" }));

    // One is made, the day has two places left: the two lines left still fit.
    const rest = await screen.findByRole("dialog", { name: "2 Aufgaben anlegen?" });
    const more = within(rest).getByRole("button", { name: "Restliche 2 anlegen" });
    expect(more).toBeEnabled();
    expect(rest).not.toHaveTextContent("In „Mein Tag“ ist noch Platz");
    refuse = false;
    await user.click(more);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /anlegen\?$/ })).toBeNull();
    });
    expect(
      calls
        .filter(
          (call) => call.method === "POST" && call.path === `/projects/${TEST_INBOX.id}/tasks`,
        )
        .map((call) => (call.body as { title: string }).title),
    ).toEqual(["Eins", "Zwei", "Zwei", "Drei"]);
  });
});

describe("the schedule of Mein Tag (B14)", () => {
  function scheduleApi(info: MyDayInfo, fail = false) {
    let current = info;
    return myDayApi({
      extra: (call) => {
        if (call.path === "/my-day" && call.method === "GET") return { body: current };
        const taskId = /^\/my-day\/(.+)\/time$/.exec(call.path)?.[1];
        if (!taskId) return undefined;
        if (fail) return { status: 404, body: { code: "NOT_FOUND", message: "Task not found" } };
        const others = current.schedule.filter((entry) => entry.taskId !== taskId);
        current = {
          ...current,
          schedule:
            call.method === "PUT"
              ? [...others, { taskId, ...(call.body as { start: number; minutes: number }) }]
              : others,
        };
        return { body: current };
      },
    });
  }

  it("gives a task a time without dragging, changes it and takes it away", async () => {
    const user = userEvent.setup();
    const { calls } = scheduleApi({
      ...filled,
      tasks: filled.tasks.map((task, index) =>
        index === 0 ? { ...task, estimateMinutes: 50 } : task,
      ),
    });
    renderApp("/my-day");
    await user.click(await screen.findByRole("radio", { name: "Stundenplan" }));
    const untimed = screen.getByRole("region", { name: /^Ohne Uhrzeit/ });
    // What is done needs no time any more.
    expect(within(untimed).getAllByRole("link")).toHaveLength(2);

    await user.click(
      within(untimed).getByRole("button", { name: "Uhrzeit wählen: Neuen Mitarbeiter anlegen" }),
    );
    let dialog = await screen.findByRole("dialog", { name: "Uhrzeit wählen" });
    // The estimate in full quarters of an hour.
    expect(within(dialog).getByRole("combobox", { name: "Dauer" })).toHaveTextContent("1 Std.");
    await choose(user, within(dialog).getByRole("combobox", { name: "Beginn" }), "09:30");
    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(calls.find((call) => call.method === "PUT")).toMatchObject({
      path: `/my-day/${ID(1)}/time`,
      body: { start: 570, minutes: 60 },
    });
    const day = screen.getByRole("list", { name: "Heute geplant" });
    expect(within(day).getByRole("link")).toHaveTextContent("Neuen Mitarbeiter anlegen09:30–10:30");
    expect(within(untimed).getAllByRole("link")).toHaveLength(1);
    const change = within(day).getByRole("button", {
      name: "Uhrzeit ändern: Neuen Mitarbeiter anlegen, 09:30 bis 10:30",
    });
    await waitFor(() => {
      expect(change).toHaveFocus();
    });

    await user.click(change);
    dialog = await screen.findByRole("dialog", { name: "Uhrzeit wählen" });
    await user.click(within(dialog).getByRole("button", { name: "Ohne Uhrzeit lassen" }));
    await waitFor(() => {
      expect(within(untimed).getAllByRole("link")).toHaveLength(2);
    });
    expect(calls.some((call) => call.method === "DELETE")).toBe(true);
  });

  it("keeps the choice of the view, and shows what is done and due", async () => {
    window.localStorage.setItem("hakerl:my-day-view:v1", "plan");
    scheduleApi({
      ...filled,
      tasks: [
        ...filled.tasks,
        row(ID(4), "Angebot senden", { dueDate: "2026-11-25", dueAt: "2026-11-25T15:00:00.000Z" }),
      ],
      schedule: [{ taskId: ID(3), start: 480, minutes: 30 }],
    });
    renderApp("/my-day");
    expect(await screen.findByRole("radio", { name: "Stundenplan" })).toBeChecked();
    expect(
      within(screen.getByRole("list", { name: "Heute geplant" })).getByRole("link"),
    ).toHaveTextContent("Schon erledigt, erledigt08:00–08:30");
    // A due time is a limit and no plan: a line with its name.
    expect(screen.getByText("16:00 fällig: Angebot senden")).toBeInTheDocument();
  });

  it("puts a block back and names the reason when the server refuses", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("hakerl:my-day-view:v1", "plan");
    scheduleApi(filled, true);
    renderApp("/my-day");
    await user.click(
      await screen.findByRole("button", { name: "Uhrzeit wählen: Rückruf wegen Drucker" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Uhrzeit wählen" });
    await user.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(
      within(screen.getByRole("list", { name: "Heute geplant", hidden: true })).queryByRole(
        "link",
        { hidden: true },
      ),
    ).toBeNull();
  });

  it("shows appointments of other calendars, which cannot be moved (F8)", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("hakerl:my-day-view:v1", "plan");
    myDayApi({
      extra: (call) =>
        call.path === "/external-calendars/today"
          ? {
              body: {
                day: "2026-11-25",
                failed: ["Google"],
                events: [
                  {
                    calendarId: ID(8),
                    calendar: "Outlook",
                    title: "Messe",
                    location: "",
                    start: null,
                    minutes: null,
                  },
                  {
                    calendarId: ID(8),
                    calendar: "Outlook",
                    title: "Kundentermin",
                    location: "Raum 2",
                    start: 0,
                    minutes: 1410,
                  },
                ],
              },
            }
          : undefined,
    });
    renderApp("/my-day");
    const day = await screen.findByRole("list", { name: "Heute geplant" });
    expect(await within(day).findByText("Kundentermin")).toBeInTheDocument();
    expect(within(day).getByText("00:00–23:30 · Raum 2 · Outlook")).toBeInTheDocument();
    expect(within(day).queryByRole("button")).toBeNull();
    expect(screen.getByRole("list", { name: "Ganztägig" })).toHaveTextContent("Messe");
    expect(screen.getByText("Nicht aktuell: Google")).toBeInTheDocument();
    // The suggested start keeps clear of the appointment.
    await user.click(screen.getByRole("button", { name: "Uhrzeit wählen: Rückruf wegen Drucker" }));
    const dialog = await screen.findByRole("dialog", { name: "Uhrzeit wählen" });
    expect(within(dialog).getByRole("combobox", { name: "Beginn" })).toHaveTextContent("23:30");
  });
});
