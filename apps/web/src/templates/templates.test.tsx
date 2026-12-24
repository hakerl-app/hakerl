import type {
  ProjectDetails,
  ProjectTemplateInfo,
  TaskDetails,
  TaskTemplateInfo,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_INBOX, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// Templates (E1, E2) in the interface. The rules (who sees, uses and changes a template, and
// how the days count) are tested in apps/api/test/templates.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };

const project: ProjectDetails = {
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
};

const task: TaskDetails = {
  id: ID(7),
  projectId: project.id,
  columnId: ID(6),
  title: "Zugang einrichten",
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
  projectName: project.name,
  role: "OWNER",
};

const base = { createdAt: "2026-11-25T09:00:00.000Z" };
const access: TaskTemplateInfo = {
  ...base,
  id: ID(41),
  name: "Neuer Zugang",
  visibility: "PRIVATE",
  owner: anna,
  mine: true,
  content: {
    title: "Zugang einrichten",
    description: "",
    priority: "HIGH",
    labelIds: [],
    subtasks: [
      { title: "Konto anlegen", minutes: 15 },
      { title: "Passwort schicken", minutes: null },
    ],
    due: { day: 3, time: null },
    start: 0,
    milestone: false,
  },
};
const customerTemplate: ProjectTemplateInfo = {
  ...base,
  id: ID(42),
  name: "Neuer Kunde",
  visibility: "TEAM",
  owner: max,
  mine: false,
  kind: "PROJECT",
  columns: ["Offen", "In Arbeit", "Erledigt"],
  taskCount: 6,
  milestoneCount: 1,
  days: 10,
};

function templatesApi(
  options: {
    taskTemplates?: TaskTemplateInfo[];
    projectTemplates?: ProjectTemplateInfo[];
    extra?: (call: MockCall) => { status?: number; body?: unknown } | undefined;
  } = {},
) {
  let taskTemplates = options.taskTemplates ?? [];
  let projectTemplates = options.projectTemplates ?? [];
  return mockApi({
    handler: (call) => {
      const custom = options.extra?.(call);
      if (custom) return custom;
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [project] };
        if (call.path === `/projects/${project.id}`) return { body: project };
        if (call.path === `/projects/${project.id}/board`) {
          return {
            body: {
              columns: [{ id: ID(6), name: "Offen", position: 0, done: false }],
              tasks: [task],
            },
          };
        }
        if (call.path === `/tasks/${task.id}`) return { body: task };
        if (call.path === "/task-templates") return { body: taskTemplates };
        if (call.path === "/project-templates") return { body: projectTemplates };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      const kind = call.path.startsWith("/task-templates") ? "task" : "project";
      if (call.method === "POST" && call.path === "/task-templates") {
        const body = call.body as { name: string; visibility: "PRIVATE" | "TEAM" };
        taskTemplates = [...taskTemplates, { ...access, id: ID(49), ...body }];
        return { status: 201, body: taskTemplates };
      }
      if (call.method === "POST" && call.path === "/project-templates") {
        const body = call.body as { name: string; visibility: "PRIVATE" | "TEAM" };
        projectTemplates = [
          ...projectTemplates,
          { ...customerTemplate, id: ID(48), owner: anna, mine: true, ...body },
        ];
        return { status: 201, body: projectTemplates };
      }
      if (call.method === "POST" && /^\/task-templates\/[^/]+\/apply$/.test(call.path)) {
        const body = call.body as { projectId: string; title?: string };
        return {
          status: 201,
          body: { ...task, id: ID(70), projectId: body.projectId, title: body.title ?? task.title },
        };
      }
      if (call.method === "POST" && /^\/project-templates\/[^/]+\/apply$/.test(call.path)) {
        const body = call.body as { name: string };
        return { status: 201, body: { ...project, id: ID(71), name: body.name } };
      }
      const one = /^\/(task|project)-templates\/([^/]+)$/.exec(call.path);
      if (one?.[2] && (call.method === "PATCH" || call.method === "DELETE")) {
        const id = one[2];
        const change = <T extends { id: string }>(list: T[]): T[] =>
          call.method === "DELETE"
            ? list.filter((entry) => entry.id !== id)
            : list.map((entry) =>
                entry.id === id ? { ...entry, ...(call.body as Partial<T>) } : entry,
              );
        if (kind === "task") {
          taskTemplates = change(taskTemplates);
          return { body: taskTemplates };
        }
        projectTemplates = change(projectTemplates);
        return { body: projectTemplates };
      }
      return undefined;
    },
  });
}

describe("saving as a template (E1, E2)", () => {
  it("keeps a task under a name, private unless shared", async () => {
    const user = userEvent.setup();
    const { calls } = templatesApi();
    renderApp(`/tasks/${task.id}`);
    await user.click(await screen.findByRole("button", { name: "Menü der Aufgabe" }));
    await user.click(await screen.findByRole("menuitem", { name: "Als Vorlage speichern" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Als Vorlage speichern" }));
    // The name starts with the title of the task.
    expect(dialog.getByRole("textbox", { name: "Name der Vorlage" })).toHaveValue(
      "Zugang einrichten",
    );
    expect(dialog.getByRole("radio", { name: /^Privat/ })).toBeChecked();
    await user.click(dialog.getByRole("radio", { name: /^Team/ }));
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Als Vorlage speichern" }),
      ).not.toBeInTheDocument();
    });
    expect(calls.find((call) => call.method === "POST")).toMatchObject({
      path: "/task-templates",
      body: { taskId: task.id, name: "Zugang einrichten", visibility: "TEAM" },
    });
    // The focus is back on the menu.
    expect(screen.getByRole("button", { name: "Menü der Aufgabe" })).toHaveFocus();
  });

  it("keeps a project from its menu, and says what is wrong", async () => {
    const user = userEvent.setup();
    const { calls } = templatesApi({
      extra: (call) =>
        call.method === "POST" && call.path === "/project-templates"
          ? { status: 409, body: { statusCode: 409, code: "NAME_TAKEN", message: "taken" } }
          : undefined,
    });
    renderApp(`/projects/${project.id}`);
    await user.click(await screen.findByRole("button", { name: "Menü des Projekts" }));
    await user.click(await screen.findByRole("menuitem", { name: "Als Vorlage speichern" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Als Vorlage speichern" }));
    const field = dialog.getByRole("textbox", { name: "Name der Vorlage" });
    expect(field).toHaveValue("Kunden-Onboarding");
    await user.clear(field);
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    expect(field).toHaveAccessibleDescription("Bitte gib einen Namen ein.");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await user.type(field, "Neuer Kunde");
    await user.click(dialog.getByRole("button", { name: "Speichern" }));
    expect(
      await dialog.findByText("Dieser Name oder dieses Kürzel wird schon verwendet."),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      projectId: project.id,
      name: "Neuer Kunde",
      visibility: "PRIVATE",
    });
  });
});

describe("Einstellungen → Vorlagen (E1, E2)", () => {
  it("lists both kinds; the owner renames, shares and deletes, others' templates name their owner", async () => {
    const user = userEvent.setup();
    const { calls } = templatesApi({
      taskTemplates: [access],
      projectTemplates: [customerTemplate],
    });
    renderApp("/settings/templates");
    const tasks = within(await screen.findByRole("region", { name: "Aufgabenvorlagen" }));
    const projects = within(screen.getByRole("region", { name: "Projektvorlagen" }));
    expect(
      await tasks.findByText("Zugang einrichten · 2 Unteraufgaben · Privat"),
    ).toBeInTheDocument();
    expect(
      projects.getByText("Projekt · 6 Aufgaben · über 10 Tage · Team · von Max Steiner"),
    ).toBeInTheDocument();
    // Another's template: no menu and no renaming.
    expect(projects.queryByRole("button", { name: /^Menü für/ })).not.toBeInTheDocument();
    expect(projects.queryByRole("button", { name: /^Name ändern/ })).not.toBeInTheDocument();

    await user.click(tasks.getByRole("button", { name: "Menü für Neuer Zugang" }));
    await user.click(await screen.findByRole("menuitem", { name: "Für das Team freigeben" }));
    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: "PATCH",
          path: `/task-templates/${access.id}`,
          body: { visibility: "TEAM" },
        }),
      );
    });
    expect(
      await tasks.findByText("Zugang einrichten · 2 Unteraufgaben · Team"),
    ).toBeInTheDocument();

    await user.click(tasks.getByRole("button", { name: "Menü für Neuer Zugang" }));
    await user.click(await screen.findByRole("menuitem", { name: "Löschen" }));
    const question = within(
      await screen.findByRole("alertdialog", { name: "„Neuer Zugang“ löschen?" }),
    );
    await user.click(question.getByRole("button", { name: "Löschen" }));
    expect(await tasks.findByText("Noch keine Aufgabenvorlagen")).toBeInTheDocument();
  });

  it("stands in the settings of everybody", async () => {
    templatesApi();
    renderApp("/settings/templates");
    expect(await screen.findByText("Noch keine Aufgabenvorlagen")).toBeInTheDocument();
    expect(screen.getByText("Noch keine Projektvorlagen")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Vorlagen" })).toHaveAttribute("aria-current", "page");
  });
});

describe("using a template (E1, E2)", () => {
  it('makes a task from a template in "Neue Aufgabe", with a title of its own or without', async () => {
    const user = userEvent.setup();
    const { calls } = templatesApi({ taskTemplates: [access] });
    renderApp("/my-day");
    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Neue Aufgabe" }));
    await choose(user, await dialog.findByRole("combobox", { name: "Vorlage" }), "Neuer Zugang");
    // With a template the line is the title only; empty, the title of the template counts.
    const button = dialog.getByRole("button", { name: "Anlegen" });
    expect(button).toBeEnabled();
    await user.click(button);
    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: "POST",
          path: `/task-templates/${access.id}/apply`,
          body: { projectId: TEST_INBOX.id },
        }),
      );
    });
    expect(
      await dialog.findByText("In „Meine Aufgaben“ gespeichert: Zugang einrichten"),
    ).toBeInTheDocument();
    await user.type(
      dialog.getByRole("textbox", { name: "Titel der neuen Aufgabe" }),
      "Zugang für Max morgen",
    );
    await user.click(button);
    await waitFor(() => {
      expect(calls.filter((call) => call.path.endsWith("/apply"))[1]?.body).toEqual({
        projectId: TEST_INBOX.id,
        title: "Zugang für Max morgen",
      });
    });
  });

  it("offers no choice of template while there is none", async () => {
    const user = userEvent.setup();
    templatesApi();
    renderApp("/my-day");
    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Neue Aufgabe" }));
    expect(await dialog.findByRole("combobox", { name: "Wohin" })).toBeInTheDocument();
    expect(dialog.queryByRole("combobox", { name: "Vorlage" })).not.toBeInTheDocument();
  });

  it('makes a project from a template on "Neues Projekt", with name and start date', async () => {
    const user = userEvent.setup();
    const { calls } = templatesApi({ projectTemplates: [customerTemplate] });
    const { router } = renderApp("/projects/new");
    await user.click(await screen.findByRole("radio", { name: "Aus Vorlage" }));
    expect(await screen.findByText("Projekt · 6 Aufgaben · über 10 Tage")).toBeInTheDocument();
    const create = screen.getByRole("button", { name: "Aus Vorlage anlegen" });
    await user.click(create);
    expect(screen.getByRole("textbox", { name: "Name des Projekts" })).toHaveAccessibleDescription(
      "Bitte gib einen Namen ein.",
    );
    await user.type(screen.getByRole("textbox", { name: "Name des Projekts" }), "Kunde Huber");
    await user.click(create);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(71)}`);
    });
    expect(calls.find((call) => call.path.endsWith("/apply"))).toMatchObject({
      path: `/project-templates/${customerTemplate.id}/apply`,
      body: {
        name: "Kunde Huber",
        start: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        visibility: "PRIVATE",
      },
    });
  });
});
