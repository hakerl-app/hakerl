import type { BoardInfo, CurrentUser, ProjectInfo, TaskDetails } from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_INBOX, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { detailRow, openDetail } from "@/test/task-view";
import { choose, offered } from "@/test/select";

// The inbox (B3): its own page, quick entry from anywhere, and moving a task to a project.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };

const project = (id: string, name: string, extra: Partial<ProjectInfo> = {}): ProjectInfo => ({
  id,
  name,
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  ...extra,
});
const onboarding = project(ID(5), "Kunden-Onboarding");
const readOnly = project(ID(6), "Nur zum Lesen", { role: "READ", owner: max });

const summary = (id: string, title: string) => ({
  id,
  projectId: TEST_INBOX.id,
  columnId: ID(4),
  title,
  done: false,
  position: 0,
  dueDate: null,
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
const inboxBoard: BoardInfo = {
  columns: [{ id: ID(4), name: "Aufgaben", position: 0, done: false }],
  tasks: [summary(ID(7), "Angebot nachfassen")],
};
const task: TaskDetails = {
  ...summary(ID(7), "Angebot nachfassen"),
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
  projectName: "Meine Aufgaben",
  role: "OWNER",
};

function inboxApi(
  options: {
    board?: BoardInfo;
    inboxCount?: number;
    extra?: (call: MockCall) => { status?: number; body?: unknown } | undefined;
    me?: CurrentUser;
  } = {},
) {
  return mockApi({
    ...(options.me ? { me: options.me } : {}),
    handler: (call) => {
      const custom = options.extra?.(call);
      if (custom) return custom;
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [onboarding, readOnly] };
        if (call.path === `/projects/${TEST_INBOX.id}`)
          return { body: { ...TEST_INBOX, shares: [] } };
        if (call.path === `/projects/${TEST_INBOX.id}/board`) {
          return { body: options.board ?? inboxBoard };
        }
        if (call.path === `/tasks/${ID(7)}`) return { body: task };
        if (call.path === "/views/counts") {
          return {
            body: {
              today: 0,
              planned: 0,
              important: 0,
              assigned: 0,
              overdue: 0,
              inbox: options.inboxCount ?? 0,
              myDay: 0,
            },
          };
        }
        if (call.path.endsWith("/people") || call.path === "/customers?status=ACTIVE") {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "POST" && call.path === `/projects/${TEST_INBOX.id}/tasks`) {
        return { status: 201, body: { ...task, id: ID(8), ...(call.body as object) } };
      }
      if (call.method === "PATCH" && call.path === `/tasks/${ID(7)}`) {
        const changes = call.body as { projectId?: string };
        return {
          body: {
            ...task,
            ...changes,
            ...(changes.projectId === onboarding.id ? { projectName: onboarding.name } : {}),
          },
        };
      }
      return undefined;
    },
  });
}

describe("the inbox page (B3)", () => {
  it("lists the tasks of the inbox and adds to it", async () => {
    const user = userEvent.setup();
    const { calls } = inboxApi();
    renderApp("/inbox");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Meine Aufgaben" }),
    ).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Angebot nachfassen" })).toHaveAttribute(
      "href",
      `/tasks/${ID(7)}`,
    );
    expect(screen.getByText(/Deine eigenen Aufgaben, nur du siehst sie/)).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Neue Aufgabe" }), "Drucker melden{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${TEST_INBOX.id}/tasks`,
      body: { title: "Drucker melden" },
    });
  });

  it("says so when the inbox is empty", async () => {
    inboxApi({ board: { columns: inboxBoard.columns, tasks: [] } });
    renderApp("/inbox");
    // The empty state (V44): heading, one sentence, and the action leads to the field above.
    expect(
      await screen.findByRole("heading", { name: "Noch keine eigenen Aufgaben" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Tippe ein, was zu tun ist. Später kannst du es in ein Projekt oder eine Liste verschieben.",
      ),
    ).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Aufgabe notieren" }));
    expect(screen.getByRole("textbox", { name: "Neue Aufgabe" })).toHaveFocus();
  });

  it("is where the project address of the inbox leads", async () => {
    inboxApi();
    const { router } = renderApp(`/projects/${TEST_INBOX.id}`);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/inbox");
    });
    // No project details and no sharing for the inbox.
    expect(await screen.findByRole("link", { name: "Angebot nachfassen" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Freigabe" })).not.toBeInTheDocument();
  });

  it("shows its counter in the sidebar, in words for screen readers", async () => {
    inboxApi({ inboxCount: 3 });
    renderApp("/planned");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    expect(
      await within(nav).findByRole("link", { name: /^Meine Aufgaben\s*,\s*3 Aufgaben$/ }),
    ).toBeInTheDocument();
  });
});

describe("quick entry from the sidebar (B3)", () => {
  it("saves a title to the inbox and stays open for the next one", async () => {
    const user = userEvent.setup();
    const { calls } = inboxApi();
    renderApp("/planned");

    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const dialog = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    expect(dialog).toHaveAccessibleDescription(/kommt in „Meine Aufgaben“/);
    const field = within(dialog).getByRole("textbox", { name: "Titel der neuen Aufgabe" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(within(dialog).getByRole("button", { name: "Anlegen" })).toBeDisabled();

    await user.type(field, "  Drucker melden  {Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${TEST_INBOX.id}/tasks`,
      body: { title: "Drucker melden" },
    });
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "In „Meine Aufgaben“ gespeichert: Drucker melden",
    );
    expect(field).toHaveValue("");
    expect(within(dialog).getByRole("link", { name: "Zu „Meine Aufgaben“" })).toHaveAttribute(
      "href",
      "/inbox",
    );

    await user.type(field, "Zweite Notiz{Enter}");
    expect(
      await within(dialog).findByText("In „Meine Aufgaben“ gespeichert: Zweite Notiz"),
    ).toBeInTheDocument();
  });

  it("asks where to: the open project is suggested, elsewhere the inbox (U3)", async () => {
    const user = userEvent.setup();
    const { calls } = inboxApi({
      extra: (call) => {
        if (call.method === "GET" && call.path === `/projects/${onboarding.id}`) {
          return { body: { ...onboarding, shares: [] } };
        }
        if (call.method === "GET" && call.path === `/projects/${onboarding.id}/board`) {
          return { body: inboxBoard };
        }
        if (call.method === "POST" && call.path === `/projects/${onboarding.id}/tasks`) {
          return {
            status: 201,
            body: { ...task, id: ID(8), projectId: onboarding.id, ...(call.body as object) },
          };
        }
        return undefined;
      },
    });
    const { router } = renderApp(`/projects/${onboarding.id}`);
    await screen.findByRole("heading", { level: 1, name: onboarding.name });

    await user.click(screen.getByRole("button", { name: "Neue Aufgabe" }));
    const dialog = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    const where = within(dialog).getByRole("combobox", { name: "Wohin" });
    // The inbox and what one may edit: the project one only reads is not offered.
    expect(await offered(user, where)).toEqual(["Meine Aufgaben", onboarding.name]);
    expect(where).toHaveAttribute("data-value", onboarding.id);
    expect(dialog).toHaveAccessibleDescription(`Die Aufgabe kommt in „${onboarding.name}“.`);

    const field = within(dialog).getByRole("textbox", { name: "Titel der neuen Aufgabe" });
    await user.type(field, "Zugang anlegen{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${onboarding.id}/tasks`,
      body: { title: "Zugang anlegen" },
    });
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      `In „${onboarding.name}“ gespeichert: Zugang anlegen`,
    );
    expect(within(dialog).getByRole("link", { name: "Dorthin" })).toHaveAttribute(
      "href",
      `/projects/${onboarding.id}`,
    );

    // Another target is kept while the dialog stays open …
    await choose(user, where, "Meine Aufgaben");
    expect(dialog).toHaveAccessibleDescription(/kommt in „Meine Aufgaben“/);
    await user.type(field, "Notiz{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${TEST_INBOX.id}/tasks`,
      body: { title: "Notiz" },
    });
    await user.type(field, "Noch eine{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${TEST_INBOX.id}/tasks`,
      body: { title: "Noch eine" },
    });
    // … and the next opening suggests the open project again.
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Neue Aufgabe" }));
    expect(await screen.findByRole("combobox", { name: "Wohin" })).toHaveAttribute(
      "data-value",
      onboarding.id,
    );
    await user.keyboard("{Escape}");

    // From "Mein Tag", and from a project one only reads, the inbox is suggested.
    await router.navigate("/my-day");
    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    expect(await screen.findByRole("combobox", { name: "Wohin" })).toHaveAttribute(
      "data-value",
      "",
    );
    await user.keyboard("{Escape}");
    await router.navigate(`/projects/${readOnly.id}/archive`);
    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    expect(await screen.findByRole("combobox", { name: "Wohin" })).toHaveAttribute(
      "data-value",
      "",
    );
  });

  it("closes with Escape and starts fresh the next time", async () => {
    const user = userEvent.setup();
    inboxApi();
    renderApp("/planned");

    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const field = await screen.findByRole("textbox", { name: "Titel der neuen Aufgabe" });
    await user.type(field, "Halb getippt");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Neue Aufgabe" }));
    expect(await screen.findByRole("textbox", { name: "Titel der neuen Aufgabe" })).toHaveValue("");
  });

  it("goes to the inbox through the link and closes", async () => {
    const user = userEvent.setup();
    inboxApi();
    const { router } = renderApp("/planned");

    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    await user.type(
      await screen.findByRole("textbox", { name: "Titel der neuen Aufgabe" }),
      "Drucker melden{Enter}",
    );
    await user.click(await screen.findByRole("link", { name: "Zu „Meine Aufgaben“" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/inbox");
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says so when saving fails, and keeps the text", async () => {
    const user = userEvent.setup();
    inboxApi({
      extra: (call) =>
        call.method === "POST"
          ? { status: 500, body: { statusCode: 500, code: "INTERNAL", message: "boom" } }
          : undefined,
    });
    renderApp("/planned");

    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const field = await screen.findByRole("textbox", { name: "Titel der neuen Aufgabe" });
    await user.type(field, "Drucker melden{Enter}");
    const dialog = screen.getByRole("dialog", { name: "Neue Aufgabe" });
    expect(await within(dialog).findByText(/Das hat nicht geklappt/)).toBeInTheDocument();
    expect(within(dialog).getByRole("alert")).not.toBeEmptyDOMElement();
    expect(field).toHaveValue("Drucker melden");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});

describe("the after-hours hint in the quick entry (B13)", () => {
  /** The clock of the browser stands at this time; timers run as usual. */
  const at = (instant: string) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(instant));
  };
  afterEach(() => {
    vi.useRealTimers();
  });
  const guarded = { ...TEST_USER, afterHoursGuard: true };

  async function openQuickAdd(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const dialog = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    const field = within(dialog).getByRole("textbox", { name: "Titel der neuen Aufgabe" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    return { dialog, field };
  }

  it("suggests Monday on a Friday evening, and saves the task with it", async () => {
    // Friday, 27 November 2026, 19:30 in Vienna.
    at("2026-11-27T19:30:00+01:00");
    const user = userEvent.setup();
    const { calls } = inboxApi({ me: guarded });
    renderApp("/planned");
    const { dialog, field } = await openQuickAdd(user);
    const due = within(dialog).getByRole("group", { name: "Fällig" });
    expect(due).toHaveTextContent("Mo., 30. Nov.");
    expect(
      within(dialog).getByText("Feierabend. Die Aufgabe ist für Montag vorgemerkt."),
    ).toBeInTheDocument();
    await user.type(field, "Drucker melden{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${TEST_INBOX.id}/tasks`,
      body: { title: "Drucker melden", due: { date: "2026-11-30", time: null } },
    });
  });

  it("lets the suggestion be removed before the task is saved", async () => {
    at("2026-11-29T11:00:00+01:00");
    const user = userEvent.setup();
    const { calls } = inboxApi({ me: guarded });
    renderApp("/planned");
    const { dialog, field } = await openQuickAdd(user);
    await user.click(
      within(dialog).getByRole("button", { name: "Vorschlag Mo., 30. Nov. entfernen" }),
    );
    expect(within(dialog).queryByRole("group", { name: "Fällig" })).not.toBeInTheDocument();
    // Back to the title, to type on.
    expect(field).toHaveFocus();
    await user.type(field, "Drucker melden{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${TEST_INBOX.id}/tasks`,
      body: { title: "Drucker melden" },
    });
  });

  it("suggests nothing during working hours, and nothing with the switch off", async () => {
    // Tuesday, 1 December 2026, 18:59.
    at("2026-12-01T18:59:00+01:00");
    const user = userEvent.setup();
    inboxApi({ me: guarded });
    const first = renderApp("/planned");
    const { dialog } = await openQuickAdd(user);
    expect(within(dialog).queryByRole("group", { name: "Fällig" })).not.toBeInTheDocument();
    first.unmount();

    at("2026-11-27T19:30:00+01:00");
    const { calls } = inboxApi();
    renderApp("/planned");
    const again = await openQuickAdd(user);
    expect(within(again.dialog).queryByRole("group", { name: "Fällig" })).not.toBeInTheDocument();
    await user.type(again.field, "Drucker melden{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${TEST_INBOX.id}/tasks`,
      body: { title: "Drucker melden" },
    });
  });
});

describe("moving a task to a project (B3)", () => {
  /** Opens the row "Projekt" (U1) and, in it, the form to move the task (U12). */
  async function openMove() {
    const place = await openDetail("Projekt");
    fireEvent.click(within(place).getByRole("button", { name: "Verschieben" }));
    return place;
  }

  it("offers the inbox and the projects one may edit, and moves with the button", async () => {
    const user = userEvent.setup();
    const { calls } = inboxApi();
    renderApp(`/tasks/${ID(7)}`);

    // The top line names where the task lives (V32). A click opens the popup with the way
    // there and the choice of a project; moving is asked for with its own button.
    expect(await detailRow("Projekt")).toHaveTextContent("Projekt: Meine Aufgaben");
    expect(screen.queryByRole("combobox", { name: "Projekt der Aufgabe" })).not.toBeInTheDocument();
    const place = await openDetail("Projekt");
    expect(within(place).getByRole("link", { name: "Zu „Meine Aufgaben“" })).toHaveAttribute(
      "href",
      `/projects/${TEST_INBOX.id}`,
    );
    const select = within(place).getByRole("combobox", { name: "Projekt der Aufgabe" });
    // The keyboard starts at the choice.
    await waitFor(() => {
      expect(select).toHaveFocus();
    });
    expect(within(place).getByRole("button", { name: "Verschieben" })).toBeDisabled();
    expect(await offered(user, select, "Kunden-Onboarding")).toEqual([
      "Meine Aufgaben",
      "Kunden-Onboarding",
    ]);
    expect(select).toHaveAttribute("data-value", TEST_INBOX.id);
    expect(select).toHaveAccessibleDescription(/Zuständige ohne Zugriff/);

    // Choosing alone moves nothing: with the keyboard the choice changes on every arrow key.
    const submit = screen.getByRole("button", { name: "Verschieben" });
    expect(submit).toBeDisabled();
    await choose(user, select, "Kunden-Onboarding");
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);
    expect(select).toBeEnabled();

    await user.click(submit);
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { projectId: onboarding.id },
    });
    // Moved: the popup closes, the focus is back on the place in the top line, which names
    // the project now, and the way on leads there.
    await waitFor(() => {
      expect(
        screen.queryByRole("combobox", { name: "Projekt der Aufgabe" }),
      ).not.toBeInTheDocument();
    });
    await waitFor(async () => {
      expect(await detailRow("Projekt")).toHaveFocus();
    });
    expect(await detailRow("Projekt")).toHaveTextContent("Projekt: Kunden-Onboarding");
    for (const link of await screen.findAllByRole("link", {
      name: "Zum Projekt Kunden-Onboarding",
    })) {
      expect(link).toHaveAttribute("href", `/projects/${onboarding.id}`);
    }
    expect(await detailRow("Projekt")).toHaveTextContent("Projekt: Kunden-Onboarding");

    // Escape closes the popup without moving and gives the focus back; a choice that was
    // not carried out is forgotten.
    const again = await openDetail("Projekt");
    await choose(
      user,
      within(again).getByRole("combobox", { name: "Projekt der Aufgabe" }),
      "Meine Aufgaben",
    );
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Projekt" })).not.toBeInTheDocument();
    });
    expect(await detailRow("Projekt")).toHaveFocus();
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    const third = await openDetail("Projekt");
    expect(within(third).getByRole("combobox", { name: "Projekt der Aufgabe" })).toHaveAttribute(
      "data-value",
      onboarding.id,
    );
  });

  it("is not offered to readers", async () => {
    inboxApi({
      extra: (call) =>
        call.method === "GET" && call.path === `/tasks/${ID(7)}`
          ? { body: { ...task, projectId: readOnly.id, projectName: readOnly.name, role: "READ" } }
          : undefined,
    });
    renderApp(`/tasks/${ID(7)}`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Angebot nachfassen" }),
    ).toBeInTheDocument();
    // Readers see where the task lives and the way there, but nothing to move it with: the
    // place is no button, and there is no menu of the task.
    expect(screen.getByRole("link", { name: /^Zum Projekt/ })).toBeInTheDocument();
    expect(document.querySelector("[data-task-place]")).toHaveTextContent(readOnly.name);
    expect(screen.queryByRole("button", { name: /^Projekt\s*:/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Menü der Aufgabe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Verschieben" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Projekt der Aufgabe" })).not.toBeInTheDocument();
  });

  it("offers the way back after the move: to the inbox, at its place (V52)", async () => {
    const user = userEvent.setup();
    const { calls } = inboxApi();
    renderApp(`/tasks/${ID(7)}`);
    await openMove();
    await choose(
      user,
      await screen.findByRole("combobox", { name: "Projekt der Aufgabe" }),
      "Kunden-Onboarding",
    );
    await user.click(screen.getByRole("button", { name: "Verschieben" }));
    const text = await screen.findByText("„Angebot nachfassen“ verschoben.");
    const notice = text.closest<HTMLElement>("[data-undo]");
    if (!notice) throw new Error("no notice");
    await user.click(within(notice).getByRole("button", { name: "Rückgängig" }));
    // Back into the inbox, then into its column and place, with the people it had.
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
        { projectId: onboarding.id },
        { projectId: TEST_INBOX.id },
        { columnId: ID(4), position: 0, assigneeIds: [] },
      ]);
    });
    await waitFor(() => {
      expect(screen.queryByText("„Angebot nachfassen“ verschoben.")).not.toBeInTheDocument();
    });
  });

  it("says so when moving fails", async () => {
    const user = userEvent.setup();
    inboxApi({
      extra: (call) =>
        call.method === "PATCH"
          ? { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } }
          : undefined,
    });
    renderApp(`/tasks/${ID(7)}`);
    const place = await openMove();
    const select = await screen.findByRole("combobox", { name: "Projekt der Aufgabe" });
    await choose(user, select, "Kunden-Onboarding");
    await user.click(screen.getByRole("button", { name: "Verschieben" }));
    // The message stands in the row, with the form still open.
    expect(await within(place).findByText("Dafür fehlt dir die Berechtigung.")).toBeInTheDocument();
    // The choice stays, for another try.
    expect(select).toHaveAttribute("data-value", onboarding.id);
    expect(screen.getByRole("button", { name: "Verschieben" })).toBeEnabled();
  });

  it("offers somebody who edits only the projects of the same owner", async () => {
    const user = userEvent.setup();
    // The task lies in a project of Max where Anna edits. Max has a second project she edits.
    const maxFirst = project(ID(6), "Von Max", { role: "EDIT", owner: max });
    const maxSecond = project(ID(9), "Auch von Max", { role: "EDIT", owner: max });
    inboxApi({
      extra: (call) => {
        if (call.method !== "GET") return undefined;
        if (call.path === "/projects") return { body: [onboarding, maxFirst, maxSecond] };
        if (call.path === `/tasks/${ID(7)}`) {
          return {
            body: { ...task, projectId: maxFirst.id, projectName: maxFirst.name, role: "EDIT" },
          };
        }
        return undefined;
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    await openMove();
    const select = await screen.findByRole("combobox", { name: "Projekt der Aufgabe" });
    // Not the own inbox and not the own project: there Anna would become the owner of the task.
    expect(await offered(user, select, "Auch von Max")).toEqual(["Von Max", "Auch von Max"]);
    expect(select).toHaveAccessibleDescription(/verschiebt nur der Besitzer dieses Projekts/);
  });
});

describe("moving from a row of the inbox (U3)", () => {
  const second = summary(ID(8), "Zweite Notiz");
  const list = project(ID(9), "Einkauf", { kind: "LIST" });
  const moveButton = (title: string) =>
    screen.findByRole("button", { name: `In Projekt oder Liste verschieben: ${title}` });

  /** The inbox with two notes; a note that was moved is gone from the board afterwards. */
  function movingApi(tasks = [summary(ID(7), "Angebot nachfassen"), { ...second, position: 1 }]) {
    const gone = new Set<string>();
    return inboxApi({
      extra: (call) => {
        if (call.method === "GET" && call.path === "/projects") {
          return { body: [onboarding, readOnly, list] };
        }
        if (call.method === "GET" && call.path === `/projects/${TEST_INBOX.id}/board`) {
          return {
            body: {
              columns: inboxBoard.columns,
              tasks: tasks.filter((entry) => !gone.has(entry.id)),
            },
          };
        }
        if (call.method === "PATCH" && call.path.startsWith("/tasks/")) {
          const id = call.path.slice("/tasks/".length);
          const changes = call.body as { projectId?: string };
          if (changes.projectId) gone.add(id);
          return { body: { ...task, id, ...changes } };
        }
        return undefined;
      },
    });
  }

  it("lists what one may edit; a choice moves the task and the next row takes the focus", async () => {
    const user = userEvent.setup();
    const { calls } = movingApi();
    renderApp("/inbox");

    // First click: the menu. It names the projects and lists one may edit, not the others.
    await user.click(await moveButton("Angebot nachfassen"));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((entry) => entry.textContent),
    ).toEqual(["Kunden-Onboarding", "Einkauf"]);
    expect(within(menu).getByText("Verschieben nach")).toBeInTheDocument();

    // The arrow keys only walk the menu; nothing moves before Enter or a click.
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}");
    expect(within(menu).getByRole("menuitem", { name: "Kunden-Onboarding" })).toHaveFocus();
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);

    // Second click: the task moves, without having been opened.
    await user.click(within(menu).getByRole("menuitem", { name: "Kunden-Onboarding" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { projectId: onboarding.id },
    });
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: "Angebot nachfassen" })).not.toBeInTheDocument();
    });
    expect(calls.some((call) => call.path === `/tasks/${ID(7)}` && call.method === "GET")).toBe(
      false,
    );
    // Said in words, with the way to the target.
    const said = screen.getByText(/„Angebot nachfassen“ ist jetzt in „Kunden-Onboarding“\./);
    expect(said).toHaveAttribute("role", "status");
    expect(screen.getByRole("link", { name: "Dorthin" })).toHaveAttribute(
      "href",
      `/projects/${onboarding.id}`,
    );
    // The row that took the place has the focus, on the same button.
    await waitFor(async () => {
      expect(await moveButton("Zweite Notiz")).toHaveFocus();
    });

    // By keyboard, and the last row: Enter opens, Enter chooses; the field for the next note
    // takes the focus.
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(8)}`,
      body: { projectId: list.id },
    });
    expect(
      await screen.findByRole("heading", { name: "Noch keine eigenen Aufgaben" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Neue Aufgabe" })).toHaveFocus();
    });
    expect(screen.getByText(/„Zweite Notiz“ ist jetzt in „Einkauf“\./)).toBeInTheDocument();
  });

  it("says so when moving fails, and the row stays", async () => {
    const user = userEvent.setup();
    inboxApi({
      extra: (call) =>
        call.method === "PATCH"
          ? { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } }
          : undefined,
    });
    renderApp("/inbox");
    await user.click(await moveButton("Angebot nachfassen"));
    await user.click(await screen.findByRole("menuitem", { name: "Kunden-Onboarding" }));
    expect(await screen.findByText("Dafür fehlt dir die Berechtigung.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Angebot nachfassen" })).toBeInTheDocument();
    expect(screen.queryByText(/ist jetzt in/)).not.toBeInTheDocument();
  });

  it("says so while there is nowhere to move to, and leads to a first project", async () => {
    const user = userEvent.setup();
    inboxApi({
      extra: (call) =>
        call.method === "GET" && call.path === "/projects" ? { body: [readOnly] } : undefined,
    });
    renderApp("/inbox");
    await user.click(await moveButton("Angebot nachfassen"));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu).getByText("Noch kein Projekt und keine Liste, in die du verschieben kannst."),
    ).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Neues Projekt" })).toHaveAttribute(
      "href",
      "/projects/new",
    );
  });

  it("is only in the inbox: the list of a project has no such button", async () => {
    inboxApi({
      extra: (call) => {
        if (call.method !== "GET") return undefined;
        if (call.path === `/projects/${list.id}`) return { body: { ...list, shares: [] } };
        if (call.path === `/projects/${list.id}/board`) {
          return {
            body: {
              columns: inboxBoard.columns,
              tasks: [{ ...summary(ID(7), "Milch"), projectId: list.id }],
            },
          };
        }
        if (call.path === "/projects") return { body: [onboarding, list] };
        return undefined;
      },
    });
    renderApp(`/projects/${list.id}`);
    expect(await screen.findByRole("link", { name: "Milch" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^In Projekt oder Liste verschieben/ }),
    ).not.toBeInTheDocument();
  });
});
