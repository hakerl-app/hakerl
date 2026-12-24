import type {
  NotificationInfo,
  NotificationSettings,
  NotificationType,
  UpdateNotificationSettingsRequest,
} from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "i18next";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { describeNotification, describeWhen } from "./notification-text";

// D3 in the interface: the bell with its counter and list, and the switches in the settings.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const note = (
  n: number,
  type: NotificationInfo["type"],
  title: string,
  extra: Partial<NotificationInfo> = {},
): NotificationInfo => ({
  id: ID(n),
  type,
  taskId: ID(7),
  projectId: null,
  title,
  actor: max,
  createdAt: new Date(Date.now() - n * 5 * 60_000).toISOString(),
  readAt: null,
  ...extra,
});
const personal = { inApp: true, email: false, push: true };
/** The settings as the server sends them to a member who has touched nothing. */
const allOn: NotificationSettings = {
  emailMode: "INSTANT",
  weekMail: false,
  available: { email: false, push: false },
  teamsProjects: [],
  types: {
    REMINDER: personal,
    ASSIGNED: personal,
    MENTIONED: personal,
    COMMENT: personal,
    TASK_DONE: { ...personal, teams: true },
    TASK_REOPENED: personal,
    DUE_TODAY: personal,
    OVERDUE: { ...personal, teams: true },
    PROJECT_ADDED: personal,
    TASK_CREATED: { teams: true },
  },
};
/** The same for an admin: with the kinds about the AI budget. */
const allOnForAdmin: NotificationSettings = {
  ...allOn,
  types: { ...allOn.types, AI_BUDGET_WARNING: personal, AI_BUDGET_REACHED: personal },
};

/** The notifications as the server keeps them: reading one or all changes list and counter. */
function bellApi(
  start: NotificationInfo[] = [],
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
  delay?: (call: MockCall) => number,
  startSettings: NotificationSettings = allOn,
) {
  let stored = start;
  let settings = startSettings;
  const api = mockApi({
    ...(delay ? { delay } : {}),
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      if (call.path === "/notifications/count" && call.method === "GET") {
        return { body: { unread: stored.filter((entry) => entry.readAt === null).length } };
      }
      if (call.path === "/notifications" && call.method === "GET") return { body: stored };
      if (call.path === "/notifications/read-all" && call.method === "POST") {
        // With "upTo": only what is as old as that notification or older.
        const upTo = (call.body as { upTo?: string } | undefined)?.upTo;
        const limit = stored.find((entry) => entry.id === upTo)?.createdAt;
        stored = stored.map((entry) =>
          limit === undefined || entry.createdAt <= limit
            ? { ...entry, readAt: entry.readAt ?? "2026-11-27T06:00:00.000Z" }
            : entry,
        );
        return { body: { unread: stored.filter((entry) => entry.readAt === null).length } };
      }
      const read = /^\/notifications\/([^/]+)\/read$/.exec(call.path);
      if (read && call.method === "POST") {
        stored = stored.map((entry) =>
          entry.id === read[1] ? { ...entry, readAt: "2026-11-27T06:00:00.000Z" } : entry,
        );
        return { body: stored.find((entry) => entry.id === read[1]) };
      }
      if (call.path === "/notifications/settings" && call.method === "GET")
        return { body: settings };
      if (call.path === "/notifications/settings" && call.method === "PUT") {
        const body = call.body as UpdateNotificationSettingsRequest;
        const changes = body.types ?? {};
        settings = {
          ...settings,
          emailMode: body.emailMode ?? settings.emailMode,
          weekMail: body.weekMail ?? settings.weekMail,
          types: Object.fromEntries(
            Object.entries(settings.types).map(([type, switches]) => [
              type,
              { ...switches, ...changes[type as NotificationType] },
            ]),
          ),
        };
        return { body: settings };
      }
      return undefined;
    },
  });
  return {
    ...api,
    /** A notification arrives at the server. */
    add: (entry: NotificationInfo) => {
      stored = [entry, ...stored];
    },
  };
}

describe("the bell in the header (D3)", () => {
  it("shows how many notifications are unread, in digits and in words", async () => {
    bellApi([note(1, "ASSIGNED", "Router tauschen"), note(2, "COMMENT", "Angebot schreiben")]);
    renderApp("/my-day");
    const bell = await screen.findByRole("button", { name: "Benachrichtigungen, 2 ungelesen" });
    expect(within(bell).getByText("2")).toBeInTheDocument();
    expect(bell).toHaveAttribute("aria-expanded", "false");
  });

  it("has no number when everything is read", async () => {
    bellApi([note(1, "ASSIGNED", "Router tauschen", { readAt: "2026-11-27T05:00:00.000Z" })]);
    renderApp("/my-day");
    const bell = await screen.findByRole("button", { name: "Benachrichtigungen" });
    expect(bell).not.toHaveTextContent(/\d/);
  });

  it("lists the newest notifications as sentences, unread ones marked in words", async () => {
    const user = userEvent.setup();
    bellApi([
      note(1, "ASSIGNED", "Router tauschen"),
      note(2, "MENTIONED", "Angebot schreiben", { readAt: "2026-11-27T05:00:00.000Z" }),
      note(3, "DUE_TODAY", "Backup prüfen", { actor: null }),
      note(4, "PROJECT_ADDED", "Umzug", { taskId: null, projectId: ID(5) }),
    ]);
    renderApp("/my-day");
    await user.click(
      await screen.findByRole("button", { name: /^Benachrichtigungen, 3 ungelesen/ }),
    );
    const panel = await screen.findByRole("dialog", { name: "Benachrichtigungen" });
    const rows = await within(panel).findAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Max Steiner hat dir „Router tauschen“ zugewiesenvor 5 Minuten · ungelesen",
      "Max Steiner hat dich in „Angebot schreiben“ erwähntvor 10 Minuten",
      "Heute fällig: „Backup prüfen“vor 15 Minuten · ungelesen",
      "Max Steiner hat dir Zugriff auf „Umzug“ gegebenvor 20 Minuten · ungelesen",
    ]);
    const rowAt = (index: number) => {
      const row = rows[index];
      if (!row) throw new Error(`no row ${String(index)}`);
      return row;
    };
    // Unread: bold and the word, not a colour alone.
    expect(within(rowAt(0)).getByText(/zugewiesen$/)).toHaveClass("font-semibold");
    expect(within(rowAt(1)).getByText(/erwähnt$/)).not.toHaveClass("font-semibold");
    // A notification about a task leads to the task, one about a project to the project.
    expect(within(rowAt(0)).getByRole("link")).toHaveAttribute("href", `/tasks/${ID(7)}`);
    expect(within(rowAt(3)).getByRole("link")).toHaveAttribute("href", `/projects/${ID(5)}`);
    expect(
      within(panel).getByRole("link", { name: "Einstellungen für Benachrichtigungen" }),
    ).toHaveAttribute("href", "/settings/notifications");
  });

  it("says so when there are none", async () => {
    const user = userEvent.setup();
    bellApi();
    renderApp("/my-day");
    await user.click(await screen.findByRole("button", { name: "Benachrichtigungen" }));
    const panel = await screen.findByRole("dialog", { name: "Benachrichtigungen" });
    expect(
      await within(panel).findByRole("heading", { name: "Keine Benachrichtigungen" }),
    ).toBeInTheDocument();
    expect(
      within(panel).getByText("Hier steht, was andere in deinen Projekten tun."),
    ).toBeInTheDocument();
    expect(
      within(panel).getByRole("link", { name: "Benachrichtigungen einstellen" }),
    ).toHaveAttribute("href", "/settings/notifications");
    expect(
      within(panel).queryByRole("button", { name: "Alle als gelesen markieren" }),
    ).not.toBeInTheDocument();
  });

  it("reads a notification when it is followed, and opens its task over the page", async () => {
    const user = userEvent.setup();
    const { calls } = bellApi([note(1, "ASSIGNED", "Router tauschen")], (call) =>
      call.method === "GET" && call.path === `/tasks/${ID(7)}`
        ? { status: 404, body: { statusCode: 404, code: "NOT_FOUND" } }
        : undefined,
    );
    const { router } = renderApp("/my-day");
    await user.click(
      await screen.findByRole("button", { name: /^Benachrichtigungen, 1 ungelesen/ }),
    );
    const panel = await screen.findByRole("dialog", { name: "Benachrichtigungen" });
    await user.click(await within(panel).findByRole("link", { name: /Router tauschen/ }));

    // Read on arrival at the task.
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/notifications/${ID(1)}/read`,
        body: undefined,
      });
    });
    // The list is closed, the task is the address, and the page behind is still "Mein Tag".
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Benachrichtigungen" })).not.toBeInTheDocument();
    });
    expect(router.state.location.pathname).toBe(`/tasks/${ID(7)}`);
    expect(router.state.location.state).toMatchObject({ background: { pathname: "/my-day" } });
    // The counter follows.
    expect(
      await screen.findByRole("button", { name: "Benachrichtigungen", hidden: true }),
    ).toBeInTheDocument();
  });

  it("marks all as read with one button", async () => {
    const user = userEvent.setup();
    const { calls } = bellApi([
      note(1, "ASSIGNED", "Router tauschen"),
      note(2, "COMMENT", "Angebot schreiben"),
    ]);
    renderApp("/my-day");
    await user.click(
      await screen.findByRole("button", { name: /^Benachrichtigungen, 2 ungelesen/ }),
    );
    const panel = await screen.findByRole("dialog", { name: "Benachrichtigungen" });
    await user.click(within(panel).getByRole("button", { name: "Alle als gelesen markieren" }));
    // Up to the newest notification the list shows.
    expect(calls).toContainEqual({
      method: "POST",
      path: "/notifications/read-all",
      body: { upTo: ID(1) },
    });
    await waitFor(() => {
      expect(within(panel).queryByText(/ungelesen/)).not.toBeInTheDocument();
    });
    expect(
      within(panel).queryByRole("button", { name: "Alle als gelesen markieren" }),
    ).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Benachrichtigungen" })).toBeInTheDocument();
    // The entries stay in the list.
    expect(within(panel).getAllByRole("listitem")).toHaveLength(2);
  });

  it("closes with Escape and gives the focus back to the bell", async () => {
    const user = userEvent.setup();
    bellApi([note(1, "ASSIGNED", "Router tauschen")]);
    renderApp("/my-day");
    const bell = await screen.findByRole("button", { name: /^Benachrichtigungen, 1 ungelesen/ });
    bell.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Benachrichtigungen" });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Benachrichtigungen" })).not.toBeInTheDocument();
    });
    expect(bell).toHaveFocus();
  });

  it("says so when the list cannot be loaded", async () => {
    const user = userEvent.setup();
    bellApi([], (call) =>
      call.method === "GET" && call.path === "/notifications"
        ? { status: 500, body: { statusCode: 500, code: "INTERNAL" } }
        : undefined,
    );
    renderApp("/my-day");
    await user.click(await screen.findByRole("button", { name: "Benachrichtigungen" }));
    const panel = await screen.findByRole("dialog", { name: "Benachrichtigungen" });
    expect(await within(panel).findByRole("alert")).not.toBeEmptyDOMElement();
  });
});

describe("the words of a notification (D3)", () => {
  const t = i18n.t.bind(i18n);
  const text = (type: NotificationInfo["type"], actor: NotificationInfo["actor"] = max) =>
    describeNotification(t, note(1, type, "Router tauschen", { actor }));

  it("has a sentence for every kind", () => {
    expect(text("REMINDER", null)).toBe("Erinnerung: „Router tauschen“");
    expect(text("ASSIGNED")).toBe("Max Steiner hat dir „Router tauschen“ zugewiesen");
    expect(text("MENTIONED")).toBe("Max Steiner hat dich in „Router tauschen“ erwähnt");
    expect(text("COMMENT")).toBe("Max Steiner hat „Router tauschen“ kommentiert");
    expect(text("TASK_DONE")).toBe("Max Steiner hat „Router tauschen“ erledigt");
    expect(text("TASK_REOPENED")).toBe("Max Steiner hat „Router tauschen“ wieder geöffnet");
    expect(text("DUE_TODAY", null)).toBe("Heute fällig: „Router tauschen“");
    expect(text("OVERDUE", null)).toBe("Überfällig: „Router tauschen“");
    expect(text("PROJECT_ADDED")).toBe("Max Steiner hat dir Zugriff auf „Router tauschen“ gegeben");
  });

  it("names the month of a notification about the AI budget (K7)", () => {
    const budget = (type: NotificationInfo["type"], locale: string) =>
      describeNotification(
        t,
        note(1, type, "2026-11", { actor: null, taskId: null, projectId: null }),
        locale,
      );
    expect(budget("AI_BUDGET_WARNING", "de")).toBe(
      "KI-Budget für November 2026: mehr als 80 % sind verbraucht",
    );
    expect(budget("AI_BUDGET_REACHED", "de")).toBe(
      "KI-Budget für November 2026 erreicht: Die KI ist bis zum Monatsende gesperrt",
    );
  });

  it("says 'Jemand' when the person behind it is gone", () => {
    expect(text("ASSIGNED", null)).toBe("Jemand hat dir „Router tauschen“ zugewiesen");
  });

  it("says when it happened the way people do", () => {
    const now = new Date("2026-11-27T12:00:00.000Z");
    const when = (ago: number) =>
      describeWhen(t, "de", new Date(now.getTime() - ago), now, "Europe/Vienna");
    expect(when(20_000)).toBe("gerade eben");
    expect(when(5 * 60_000)).toBe("vor 5 Minuten");
    expect(when(3 * 3_600_000)).toBe("vor 3 Stunden");
    expect(when(26 * 3_600_000)).toBe("gestern");
    expect(when(4 * 86_400_000)).toBe("vor 4 Tagen");
    expect(when(9 * 86_400_000)).toBe("18.11.2026");
  });

  it("counts days on the calendar of the user, not in blocks of 24 hours", () => {
    const zone = "Europe/Vienna";
    // Friday, 27 November 2026, 10:00 in Vienna.
    const now = new Date("2026-11-27T09:00:00.000Z");
    const when = (instant: string) => describeWhen(t, "de", new Date(instant), now, zone);
    // Thursday 09:00 (25 hours ago) and Thursday 00:30: yesterday.
    expect(when("2026-11-26T08:00:00.000Z")).toBe("gestern");
    expect(when("2026-11-25T23:30:00.000Z")).toBe("gestern");
    // Wednesday 20:00 is 38 hours ago, but two days back on the calendar.
    expect(when("2026-11-25T19:00:00.000Z")).toBe("vorgestern");
    // Tuesday 22:00: 60 hours ago, three days back.
    expect(when("2026-11-24T21:00:00.000Z")).toBe("vor 3 Tagen");
    // Under 24 hours it stays hours, also across midnight.
    expect(when("2026-11-26T19:00:00.000Z")).toBe("vor 14 Stunden");
    // Six days back is still counted, seven is a date.
    expect(when("2026-11-21T19:00:00.000Z")).toBe("vor 6 Tagen");
    expect(when("2026-11-20T08:00:00.000Z")).toBe("20.11.2026");
    // The day is the user's own: 23:30 UTC on Wednesday is Thursday in Vienna, but still
    // Wednesday in New York, where "now" is Friday 04:00.
    expect(
      describeWhen(t, "de", new Date("2026-11-25T23:30:00.000Z"), now, "America/New_York"),
    ).toBe("vorgestern");
  });
});

describe("notifications about the AI budget, for admins (K7)", () => {
  const ADMIN = { ...TEST_USER, role: "ADMIN" as const };

  it("leads from the bell to the AI settings", async () => {
    const user = userEvent.setup();
    const entry = note(1, "AI_BUDGET_WARNING", "2026-11", {
      actor: null,
      taskId: null,
      projectId: null,
    });
    mockApi({
      me: ADMIN,
      handler: (call) => {
        if (call.method !== "GET") return undefined;
        if (call.path === "/notifications/count") return { body: { unread: 1 } };
        if (call.path === "/notifications") return { body: [entry] };
        return undefined;
      },
    });
    const { router } = renderApp("/my-day");
    await user.click(
      await screen.findByRole("button", { name: "Benachrichtigungen, 1 ungelesen" }),
    );
    const panel = await screen.findByRole("dialog", { name: "Benachrichtigungen" });
    const row = await within(panel).findByRole("link", {
      name: /KI-Budget für November 2026: mehr als 80 % sind verbraucht/,
    });
    expect(row).toHaveAttribute("href", "/settings/ai");
    await user.click(row);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/settings/ai");
    });
  });

  it("offers their switches to admins only", async () => {
    bellApi();
    const first = renderApp("/settings/notifications");
    await screen.findByRole("switch", { name: "Zuweisung" });
    expect(screen.getAllByRole("switch")).toHaveLength(9);
    expect(screen.queryByRole("switch", { name: "KI-Budget erreicht" })).not.toBeInTheDocument();
    first.unmount();

    mockApi({
      me: ADMIN,
      handler: (call) =>
        call.path === "/notifications/settings" && call.method === "GET"
          ? { body: allOnForAdmin }
          : undefined,
    });
    renderApp("/settings/notifications");
    const reached = await screen.findByRole("switch", { name: "KI-Budget erreicht" });
    expect(reached).toBeChecked();
    expect(reached).toHaveAccessibleDescription(/Für Admins/);
    expect(
      screen.getByRole("switch", { name: "KI-Budget zu 80 % verbraucht" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("switch")).toHaveLength(11);
  });
});

describe("corners found by the review of phase 6 (D3)", () => {
  const openBell = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole("button", { name: /^Benachrichtigungen/ }));
    return screen.findByRole("dialog", { name: "Benachrichtigungen" });
  };

  it("keeps the focus in the list when 'Alle als gelesen markieren' goes away", async () => {
    const user = userEvent.setup();
    bellApi([note(1, "ASSIGNED", "Router tauschen"), note(2, "COMMENT", "Angebot schreiben")]);
    renderApp("/my-day");
    const panel = await openBell(user);
    const button = await within(panel).findByRole("button", { name: "Alle als gelesen markieren" });
    button.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(button).not.toBeInTheDocument();
    });
    // The button is gone; the focus is not lost with it.
    expect(document.body).not.toHaveFocus();
    expect(panel).toContainElement(document.activeElement as HTMLElement);
    // Escape still closes the list and gives the focus back to the bell.
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Benachrichtigungen" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Benachrichtigungen" })).toHaveFocus();
  });

  it("shows what arrives while the list is open, and marks as read only what it showed", async () => {
    const user = userEvent.setup();
    const { calls, add } = bellApi([note(2, "ASSIGNED", "Router tauschen")]);
    const { queryClient } = renderApp("/my-day");
    const panel = await openBell(user);
    await within(panel).findByRole("link", { name: /Router tauschen/ });

    // A second one arrives; the counter hears of it at its next question to the server.
    add(note(1, "COMMENT", "Angebot schreiben"));
    await queryClient.invalidateQueries({ queryKey: ["notifications", "count"] });
    expect(
      await screen.findByRole("button", { name: "Benachrichtigungen, 2 ungelesen", hidden: true }),
    ).toBeInTheDocument();
    // The open list follows the counter: the new one is there, marked unread.
    const fresh = await within(panel).findByRole("link", { name: /Angebot schreiben/ });
    expect(fresh).toHaveTextContent("ungelesen");

    // A third one arrives that the list has not shown yet. "Alle als gelesen markieren"
    // means what stands in the list.
    add(note(0, "MENTIONED", "Noch nicht gesehen"));
    await user.click(within(panel).getByRole("button", { name: "Alle als gelesen markieren" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: "/notifications/read-all",
      body: { upTo: ID(1) },
    });
    // The one that was not shown is still unread, and now it is in the list.
    const unseen = await within(panel).findByRole("link", { name: /Noch nicht gesehen/ });
    expect(unseen).toHaveTextContent("ungelesen");
    expect(
      await screen.findByRole("button", { name: "Benachrichtigungen, 1 ungelesen", hidden: true }),
    ).toBeInTheDocument();
  });

  it("forgets a failure of marking as read when the list is opened again", async () => {
    const user = userEvent.setup();
    let failed = false;
    bellApi([note(1, "ASSIGNED", "Router tauschen"), note(2, "COMMENT", "Angebot")], (call) => {
      if (call.method === "POST" && call.path === "/notifications/read-all" && !failed) {
        failed = true;
        return { status: 500, body: { statusCode: 500, code: "INTERNAL" } };
      }
      return undefined;
    });
    renderApp("/my-day");
    const panel = await openBell(user);
    await user.click(
      await within(panel).findByRole("button", { name: "Alle als gelesen markieren" }),
    );
    // The failure is said where it happened …
    expect(await within(panel).findByRole("alert")).not.toBeEmptyDOMElement();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Benachrichtigungen" })).not.toBeInTheDocument();
    });
    // … and is not said again at the next opening, when everything loads fine.
    const again = await openBell(user);
    await within(again).findByRole("link", { name: /Router tauschen/ });
    expect(within(again).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("counts a notification opened in a new tab with the middle button as followed", async () => {
    const user = userEvent.setup();
    const { calls } = bellApi([note(1, "ASSIGNED", "Router tauschen")]);
    renderApp("/my-day");
    const panel = await openBell(user);
    const row = await within(panel).findByRole("link", { name: /Router tauschen/ });
    fireEvent(row, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/notifications/${ID(1)}/read`,
        body: undefined,
      });
    });
    // The right button (a menu, not a visit) reads nothing.
    const { calls: other } = bellApi([note(1, "ASSIGNED", "Router tauschen")]);
    fireEvent(row, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 2 }));
    expect(other.filter((call) => call.method === "POST")).toEqual([]);
  });

  it("takes back both of two quick switches when saving fails", async () => {
    const user = userEvent.setup();
    bellApi(
      [],
      (call) =>
        call.method === "PUT"
          ? { status: 500, body: { statusCode: 500, code: "INTERNAL" } }
          : undefined,
      // Slow enough that both clicks happen before the first answer, also on a busy machine.
      (call) => (call.method === "PUT" ? 250 : 0),
    );
    renderApp("/settings/notifications");
    const assigned = await screen.findByRole("switch", { name: "Zuweisung" });
    const mentioned = screen.getByRole("switch", { name: "Erwähnung" });
    // Both are changed before the server has answered the first.
    await user.click(assigned);
    await user.click(mentioned);
    expect(assigned).not.toBeChecked();
    expect(mentioned).not.toBeChecked();
    await waitFor(
      () => {
        expect(screen.getByRole("alert")).not.toBeEmptyDOMElement();
      },
      { timeout: 4000 },
    );
    // Neither was saved: both show what the server has.
    await waitFor(
      () => {
        expect(assigned).toBeChecked();
        expect(mentioned).toBeChecked();
      },
      { timeout: 4000 },
    );
  });

  it("says so when the first of two quick switches fails and the second is saved", async () => {
    const user = userEvent.setup();
    let puts = 0;
    const { calls } = bellApi(
      [],
      (call) => {
        if (call.method !== "PUT") return undefined;
        puts += 1;
        return puts === 1
          ? { status: 500, body: { statusCode: 500, code: "INTERNAL" } }
          : undefined;
      },
      // Slow enough that both clicks happen before the first answer, also on a busy machine.
      (call) => (call.method === "PUT" ? 250 : 0),
    );
    renderApp("/settings/notifications");
    const assigned = await screen.findByRole("switch", { name: "Zuweisung" });
    const mentioned = screen.getByRole("switch", { name: "Erwähnung" });
    await user.click(assigned);
    await user.click(mentioned);
    await waitFor(
      () => {
        expect(calls.filter((call) => call.method === "PUT")).toHaveLength(2);
      },
      { timeout: 4000 },
    );
    // The first went wrong and is taken back; the second is saved and stays.
    await waitFor(
      () => {
        expect(assigned).toBeChecked();
        expect(mentioned).not.toBeChecked();
      },
      { timeout: 4000 },
    );
    // The failure of the first is not hidden by the success of the second.
    expect(screen.getByRole("alert")).not.toBeEmptyDOMElement();
    // One change after the other reached the server, each with its own switch only.
    expect(calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([
      { types: { ASSIGNED: { inApp: false } } },
      { types: { MENTIONED: { inApp: false } } },
    ]);
  });
});

describe("Einstellungen → Benachrichtigungen (D3, SPEC 8)", () => {
  it("has one switch per kind of event, all on at first, each with a sentence about it", async () => {
    bellApi();
    renderApp("/settings/notifications");
    expect(
      await screen.findByRole("heading", { level: 2, name: "Benachrichtigungen" }),
    ).toBeInTheDocument();
    const group = await screen.findByRole("group", { name: "In der App" });
    const boxes = within(group).getAllByRole("switch");
    // The name of a switch is its label, tied to it by "for".
    const nameOf = (box: HTMLElement) =>
      document.querySelector(`label[for="${box.id}"]`)?.textContent;
    expect(boxes.map(nameOf)).toEqual([
      "Zuweisung",
      "Erwähnung",
      "Neuer Kommentar",
      "Aufgabe erledigt",
      "Aufgabe wieder geöffnet",
      "Zu Projekt hinzugefügt",
      "Fällig heute",
      "Überfällig",
      "Erinnerung",
    ]);
    for (const box of boxes) expect(box).toBeChecked();
    expect(within(group).getByRole("switch", { name: "Zuweisung" })).toHaveAccessibleDescription(
      "Jemand macht dich für eine Aufgabe zuständig.",
    );
  });

  it("saves a switch at once and shows the choice right away", async () => {
    const user = userEvent.setup();
    const { calls } = bellApi();
    renderApp("/settings/notifications");
    const box = await screen.findByRole("switch", { name: "Neuer Kommentar" });
    await user.click(box);
    expect(box).not.toBeChecked();
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/notifications/settings",
      body: { types: { COMMENT: { inApp: false } } },
    });
    await user.click(box);
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/notifications/settings",
      body: { types: { COMMENT: { inApp: true } } },
    });
    await waitFor(() => {
      expect(box).toBeChecked();
    });
  });

  it("takes the choice back and says so when saving fails", async () => {
    const user = userEvent.setup();
    bellApi([], (call) =>
      call.method === "PUT"
        ? { status: 500, body: { statusCode: 500, code: "INTERNAL" } }
        : undefined,
    );
    renderApp("/settings/notifications");
    const box = await screen.findByRole("switch", { name: "Überfällig" });
    await user.click(box);
    expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement();
    await waitFor(() => {
      expect(box).toBeChecked();
    });
  });

  it("is a section of the settings for everybody", async () => {
    bellApi();
    renderApp("/settings/appearance");
    const sections = await screen.findByRole("navigation", { name: "Bereiche" });
    expect(within(sections).getByRole("link", { name: "Benachrichtigungen" })).toHaveAttribute(
      "href",
      "/settings/notifications",
    );
    expect(TEST_USER.role).toBe("MEMBER");
  });
});

describe("the section „E-Mail“ (D4)", () => {
  const withMail: NotificationSettings = { ...allOn, available: { email: true, push: false } };

  it("says so while the admin has not set up a mail server", async () => {
    bellApi();
    renderApp("/settings/notifications");
    const group = await screen.findByRole("group", { name: "E-Mail" });
    expect(group).toHaveTextContent("Der Admin hat noch keinen E-Mail-Server eingerichtet.");
    expect(within(group).queryAllByRole("switch")).toEqual([]);
  });

  it("has the mode and one switch per kind, all off at first; each saves at once", async () => {
    const user = userEvent.setup();
    const { calls } = bellApi([], undefined, undefined, withMail);
    renderApp("/settings/notifications");
    const group = await screen.findByRole("group", { name: "E-Mail" });
    expect(within(group).getByRole("radio", { name: "Sofort" })).toBeChecked();
    const boxes = within(group).getAllByRole("switch");
    // Nine kinds of events and the weekly report (D12).
    expect(boxes).toHaveLength(10);
    for (const box of boxes) expect(box).not.toBeChecked();
    // Its name says the channel: the same kinds stand under "In der App".
    const assigned = within(group).getByRole("switch", { name: "Zuweisung per E-Mail" });
    await user.click(assigned);
    expect(assigned).toBeChecked();
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/notifications/settings",
      body: { types: { ASSIGNED: { email: true } } },
    });
    await user.click(within(group).getByRole("radio", { name: "Täglich um 7 Uhr" }));
    expect(within(group).getByRole("radio", { name: "Täglich um 7 Uhr" })).toBeChecked();
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/notifications/settings",
      body: { emailMode: "DAILY" },
    });
    const week = within(group).getByRole("switch", { name: "Wochenbericht" });
    await user.click(week);
    expect(week).toBeChecked();
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/notifications/settings",
      body: { weekMail: true },
    });
    // "In der App" stays as it was.
    expect(
      within(screen.getByRole("group", { name: "In der App" })).getByRole("switch", {
        name: "Zuweisung",
      }),
    ).toBeChecked();
  });

  it("takes the mode back and says so when saving fails", async () => {
    const user = userEvent.setup();
    bellApi(
      [],
      (call) =>
        call.method === "PUT"
          ? { status: 500, body: { statusCode: 500, code: "INTERNAL" } }
          : undefined,
      undefined,
      withMail,
    );
    renderApp("/settings/notifications");
    const group = await screen.findByRole("group", { name: "E-Mail" });
    await user.click(within(group).getByRole("radio", { name: "Täglich um 7 Uhr" }));
    await waitFor(() => {
      expect(within(group).getByRole("radio", { name: "Sofort" })).toBeChecked();
    });
    expect(screen.getAllByRole("alert").some((alert) => alert.textContent !== "")).toBe(true);
  });
});

describe("a link from an e-mail or a push message (D4, D5)", () => {
  it("marks its notification as read on arrival and takes it out of the address", async () => {
    const id = "018f0000-0000-7000-8000-0000000000aa";
    const { calls } = bellApi([note(1, "ASSIGNED", "Router tauschen", { id })]);
    const { router } = renderApp(`/my-day?notification=${id}`);
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/notifications/${id}/read`,
        body: undefined,
      });
    });
    await waitFor(() => {
      expect(router.state.location.search).toBe("");
    });
    expect(router.state.location.pathname).toBe("/my-day");
  });

  it("takes out a value that is no notification without asking the server", async () => {
    const { calls } = bellApi();
    const { router } = renderApp("/my-day?notification=../../etwas");
    await waitFor(() => {
      expect(router.state.location.search).toBe("");
    });
    expect(calls.filter((call) => call.path.endsWith("/read"))).toEqual([]);
  });
});

describe("the section „Push“ (D5)", () => {
  const withPush: NotificationSettings = { ...allOn, available: { email: false, push: true } };
  const devices = [
    {
      id: "018f0000-0000-7000-8000-0000000000d1",
      label: "Chrome auf Android",
      createdAt: "2026-11-20T08:00:00.000Z",
      lastSuccessAt: null,
      current: false,
    },
  ];

  it("says so while the admin has not set up push", async () => {
    bellApi();
    renderApp("/settings/notifications");
    const group = await screen.findByRole("group", { name: "Push" });
    expect(group).toHaveTextContent("Der Admin hat Push noch nicht eingerichtet.");
    expect(within(group).queryAllByRole("switch")).toEqual([]);
  });

  it("names the state of this device, lists the devices and has one switch per kind", async () => {
    const user = userEvent.setup();
    const { calls } = bellApi(
      [],
      (call) => {
        if (call.path === "/push/config") return { body: { enabled: true, publicKey: "k" } };
        if (call.path === "/push/subscriptions" && call.method === "GET") return { body: devices };
        if (call.method === "DELETE") return { status: 204 };
        return undefined;
      },
      undefined,
      withPush,
    );
    renderApp("/settings/notifications");
    const group = await screen.findByRole("group", { name: "Push" });
    // This test runs without HTTPS: the state says so, and there is nothing to switch on.
    expect(await within(group).findByText("Push geht nur über HTTPS.")).toBeInTheDocument();
    expect(within(group).queryByRole("button", { name: "Einschalten" })).not.toBeInTheDocument();
    const list = await within(group).findByRole("list", { name: "Angemeldete Geräte" });
    expect(list).toHaveTextContent("Chrome auf Android");
    await user.click(within(list).getByRole("button", { name: "Chrome auf Android entfernen" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "DELETE",
        path: `/push/subscriptions/${devices[0]?.id ?? ""}`,
        body: undefined,
      });
    });
    const switches = within(group).getAllByRole("switch");
    expect(switches).toHaveLength(9);
    for (const box of switches) expect(box).toBeChecked();
    await user.click(within(group).getByRole("switch", { name: "Zuweisung als Push" }));
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/notifications/settings",
      body: { types: { ASSIGNED: { push: false } } },
    });
  });
});

describe("the section „Teams-Kanal“ (D10)", () => {
  it("is there only for the owner of a project with a channel, with a switch per kind", async () => {
    const user = userEvent.setup();
    bellApi();
    const first = renderApp("/settings/notifications");
    await screen.findByRole("group", { name: "In der App" });
    expect(screen.queryByRole("group", { name: "Teams-Kanal" })).not.toBeInTheDocument();
    first.unmount();

    const { calls } = bellApi([], undefined, undefined, {
      ...allOn,
      teamsProjects: [{ id: "018f0000-0000-7000-8000-000000000005", name: "Kunden-Onboarding" }],
    });
    renderApp("/settings/notifications");
    const group = await screen.findByRole("group", { name: "Teams-Kanal" });
    expect(within(group).getByRole("link", { name: "Kunden-Onboarding" })).toHaveAttribute(
      "href",
      "/projects/018f0000-0000-7000-8000-000000000005/settings",
    );
    const switches = within(group).getAllByRole("switch");
    expect(switches).toHaveLength(3);
    for (const box of switches) expect(box).toBeChecked();
    await user.click(within(group).getByRole("switch", { name: "Neue Aufgabe im Teams-Kanal" }));
    expect(calls).toContainEqual({
      method: "PUT",
      path: "/notifications/settings",
      body: { types: { TASK_CREATED: { teams: false } } },
    });
  });
});
