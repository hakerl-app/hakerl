import type { ProjectRole, TaskDetails, TaskSummary, TrashedTask } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const summary = (id: string, title: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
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
  ...extra,
});

const details = (extra: Partial<TaskDetails> = {}): TaskDetails => ({
  ...summary(ID(7), "Router tauschen"),
  description: "",
  doneAt: null,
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
  ...extra,
});

const trashed: TrashedTask[] = [
  {
    id: ID(7),
    title: "Router tauschen",
    deletedAt: "2026-11-20T09:00:00.000Z",
    purgeAt: "2026-12-20T09:00:00.000Z",
  },
  {
    id: ID(8),
    title: "Alte Notiz",
    deletedAt: "2026-11-01T09:00:00.000Z",
    purgeAt: "2026-12-01T09:00:00.000Z",
  },
];

function projectApi(
  options: {
    role?: ProjectRole;
    tasks?: TaskSummary[];
    archive?: TaskSummary[];
    trash?: TrashedTask[];
    task?: TaskDetails;
    onChange?: (call: MockCall) => { status?: number; body?: unknown } | undefined;
  } = {},
) {
  const role = options.role ?? "OWNER";
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === `/projects/${ID(5)}`) {
          return {
            body: {
              id: ID(5),
              name: "Kunden-Onboarding",
              kind: "PROJECT",
              archivedAt: null,
              visibility: "PRIVATE",
              defaultRole: "EDIT",
              owner: anna,
              customer: null,
              role,
              shares: [],
            },
          };
        }
        if (call.path === `/projects/${ID(5)}/board`) {
          return {
            body: {
              columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
              tasks: options.tasks ?? [],
            },
          };
        }
        if (call.path === `/projects/${ID(5)}/archive`) return { body: options.archive ?? [] };
        if (call.path === `/projects/${ID(5)}/trash`) return { body: options.trash ?? trashed };
        if (call.path === `/tasks/${ID(7)}` && options.task) return { body: options.task };
        if (/people|customers|directory|teams|labels/.test(call.path)) return { body: [] };
        return undefined;
      }
      return options.onChange?.(call) ?? { body: options.task ?? details() };
    },
  });
}

const sent = (calls: MockCall[]) =>
  calls
    .filter((call) => call.method !== "GET")
    .map(
      (call) => `${call.method} ${call.path}${call.body ? ` ${JSON.stringify(call.body)}` : ""}`,
    );

/** Opens the menu of the project in the header (U4): the ways to archive and trash are there. */
async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Menü des Projekts" }));
  return within(await screen.findByRole("menu"));
}

describe("the menu of a project: ways to archive and trash (A13, U4)", () => {
  it("archives all done tasks and says how many", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi({
      tasks: [summary(ID(1), "Offen"), summary(ID(2), "Fertig", { done: true })],
      onChange: () => ({ body: { count: 1 } }),
    });
    renderApp(`/projects/${ID(5)}`);
    await screen.findByRole("link", { name: /Offen/ });
    const menu = await openMenu(user);
    expect(menu.getByRole("menuitem", { name: "Archiv" })).toHaveAttribute(
      "href",
      `/projects/${ID(5)}/archive`,
    );
    expect(menu.getByRole("menuitem", { name: "Papierkorb" })).toHaveAttribute(
      "href",
      `/projects/${ID(5)}/trash`,
    );
    await user.click(menu.getByRole("menuitem", { name: "Erledigte archivieren" }));
    expect(sent(calls)).toEqual([`POST /projects/${ID(5)}/archive-done`]);
    expect(await screen.findByText("1 Aufgabe liegt jetzt im Archiv.")).toHaveAttribute(
      "role",
      "status",
    );
  });

  it("offers archiving only when something is done", async () => {
    const user = userEvent.setup();
    projectApi({ tasks: [summary(ID(1), "Offen")] });
    renderApp(`/projects/${ID(5)}`);
    await screen.findByRole("link", { name: /Offen/ });
    const menu = await openMenu(user);
    expect(menu.queryByRole("menuitem", { name: "Erledigte archivieren" })).not.toBeInTheDocument();
  });

  it("shows a reader the archive only", async () => {
    const user = userEvent.setup();
    projectApi({ role: "READ", tasks: [summary(ID(2), "Fertig", { done: true })] });
    renderApp(`/projects/${ID(5)}`);
    await screen.findByRole("link", { name: /Fertig/ });
    const menu = await openMenu(user);
    expect(menu.getByRole("menuitem", { name: "Archiv" })).toBeInTheDocument();
    expect(menu.queryByRole("menuitem", { name: "Papierkorb" })).not.toBeInTheDocument();
    expect(menu.queryByRole("menuitem", { name: "Erledigte archivieren" })).not.toBeInTheDocument();
  });

  it("leaves nothing but tasks below the list: no links, no forms of the project", async () => {
    projectApi({ tasks: [summary(ID(1), "Offen"), summary(ID(2), "Fertig", { done: true })] });
    renderApp(`/projects/${ID(5)}`);
    await screen.findByRole("link", { name: /Offen/ });
    const main = screen.getByRole("main");
    expect(within(main).queryByRole("link", { name: "Archiv" })).not.toBeInTheDocument();
    expect(
      within(main).queryByRole("button", { name: "Erledigte archivieren" }),
    ).not.toBeInTheDocument();
    for (const name of ["Angaben", "Ordner", "Freigabe", "Projekt übergeben"]) {
      expect(within(main).queryByRole("region", { name })).not.toBeInTheDocument();
    }
  });
});

describe("archive page (A13)", () => {
  const archive = [
    summary(ID(7), "Router tauschen", { done: true, archivedAt: "2026-11-20T09:00:00.000Z" }),
  ];

  it("lists archived tasks and takes one out again", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi({ archive });
    renderApp(`/projects/${ID(5)}/archive`);
    expect(await screen.findByRole("heading", { level: 1, name: "Archiv" })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe("Archiv – Hakerl");
    });
    const link = await screen.findByRole("link", { name: "Router tauschen" });
    expect(link).toHaveAttribute("href", `/tasks/${ID(7)}`);
    expect(screen.getByText("Archiviert am 20.11.2026")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Zurück zu Kunden-Onboarding" })).toHaveAttribute(
      "href",
      `/projects/${ID(5)}`,
    );
    await user.click(screen.getByRole("button", { name: "Aus dem Archiv holen: Router tauschen" }));
    expect(sent(calls)).toEqual([`PATCH /tasks/${ID(7)} {"archived":false}`]);
  });

  it("lets a reader look but not change anything", async () => {
    projectApi({ role: "READ", archive });
    renderApp(`/projects/${ID(5)}/archive`);
    expect(await screen.findByRole("link", { name: "Router tauschen" })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).queryByRole("button")).not.toBeInTheDocument();
  });

  it("says when the archive is empty", async () => {
    projectApi();
    renderApp(`/projects/${ID(5)}/archive`);
    expect(await screen.findByRole("heading", { name: "Das Archiv ist leer" })).toBeInTheDocument();
    expect(
      screen.getByText("Erledigte Aufgaben kommen mit „Erledigte archivieren“ hierher."),
    ).toBeInTheDocument();
    // The page has its way back already; the empty state does not repeat it.
    expect(
      within(screen.getByRole("main")).getAllByRole("link", { name: /^Zurück zu / }),
    ).toHaveLength(1);
  });
});

describe("trash page (A13)", () => {
  it("shows when a task was deleted and when it goes for good, and restores it", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi();
    renderApp(`/projects/${ID(5)}/trash`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Papierkorb" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Gelöschte Aufgaben und Notizen bleiben 30 Tage im Papierkorb/),
    ).toBeInTheDocument();
    const row = (await screen.findByText("Router tauschen")).closest("li");
    expect(row).toHaveTextContent("Gelöscht am 20.11.2026 · wird am 20.12.2026 endgültig gelöscht");
    await user.click(screen.getByRole("button", { name: "Wiederherstellen: Router tauschen" }));
    expect(sent(calls)).toEqual([`POST /tasks/${ID(7)}/restore`]);
  });

  it("lets the owner delete for good after a second step", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi({ onChange: () => ({ status: 204 }) });
    renderApp(`/projects/${ID(5)}/trash`);
    await user.click(await screen.findByRole("button", { name: "Endgültig löschen: Alte Notiz" }));
    expect(sent(calls)).toEqual([]);
    const row = screen.getByText("Alte Notiz").closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Wirklich endgültig löschen" }));
    expect(sent(calls)).toEqual([`DELETE /trash/tasks/${ID(8)}`]);
  });

  it("lets an editor restore but not delete for good", async () => {
    projectApi({ role: "EDIT" });
    renderApp(`/projects/${ID(5)}/trash`);
    expect(
      await screen.findByRole("button", { name: "Wiederherstellen: Router tauschen" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Endgültig löschen/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(/Endgültig löschen kann nur der Besitzer des Projekts\./),
    ).toBeInTheDocument();
  });

  it("does not exist for a reader, and nothing is requested", async () => {
    const { calls } = projectApi({ role: "READ" });
    renderApp(`/projects/${ID(5)}/trash`);
    expect(await screen.findByText("Diese Seite gibt es nicht.")).toBeInTheDocument();
    expect(calls.some((call) => call.path.endsWith("/trash"))).toBe(false);
  });

  it("says when the trash is empty", async () => {
    projectApi({ trash: [] });
    renderApp(`/projects/${ID(5)}/trash`);
    expect(
      await screen.findByRole("heading", { name: "Der Papierkorb ist leer" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Gelöschte Aufgaben und Notizen bleiben 30 Tage hier."),
    ).toBeInTheDocument();
  });
});

describe("task view: archive (A13)", () => {
  it("offers to archive a done task", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi({ task: details({ done: true }) });
    renderApp(`/tasks/${ID(7)}`);
    // "Archivieren" is an entry of the menu of the task (V32).
    await user.click(await screen.findByRole("button", { name: "Menü der Aufgabe" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archivieren" }));
    expect(sent(calls)).toEqual([`PATCH /tasks/${ID(7)} {"archived":true}`]);
  });

  it("does not offer it for an open task", async () => {
    projectApi({ task: details() });
    renderApp(`/tasks/${ID(7)}`);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Menü der Aufgabe" }));
    await screen.findByRole("menuitem", { name: "In den Papierkorb" });
    expect(screen.queryByRole("menuitem", { name: "Archivieren" })).not.toBeInTheDocument();
  });

  it("says that a task is in the archive and takes it out", async () => {
    const user = userEvent.setup();
    const { calls } = projectApi({
      task: details({ done: true, archivedAt: "2026-11-20T09:00:00.000Z" }),
    });
    renderApp(`/tasks/${ID(7)}`);
    expect(await screen.findByText("Diese Aufgabe liegt im Archiv.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archivieren" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Aus dem Archiv holen" }));
    expect(sent(calls)).toEqual([`PATCH /tasks/${ID(7)} {"archived":false}`]);
  });

  it("tells a reader about the archive without a button", async () => {
    projectApi({
      role: "READ",
      task: details({ done: true, archivedAt: "2026-11-20T09:00:00.000Z", role: "READ" }),
    });
    renderApp(`/tasks/${ID(7)}`);
    expect(await screen.findByText("Diese Aufgabe liegt im Archiv.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aus dem Archiv holen" })).not.toBeInTheDocument();
  });
});
