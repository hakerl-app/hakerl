import type { BoardInfo, ProjectDetails, TaskDetails } from "@hakerl/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { signOut } from "@/test/sign-out";
import { detailRow } from "@/test/task-view";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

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
const summary = (
  id: string,
  title: string,
  done: boolean,
  position: number,
  due: string | null = null,
) => ({
  id,
  projectId: ID(5),
  columnId: ID(6),
  title,
  done,
  position,
  dueDate: due,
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
const board: BoardInfo = {
  columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
  tasks: [
    summary(ID(7), "Firewall-Regelwerk prüfen", false, 0),
    summary(ID(8), "Zertifikat verlängern", true, 1),
  ],
};
const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Firewall-Regelwerk prüfen",
  description:
    "**Wichtig:** vor Ort\n\n- Regeln exportieren\n- [Doku](https://example.com/doku)\n\n<script>alert(1)</script>",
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

/** Puts the task into the trash through the menu of the task (V32); nothing asks (V52). */
async function trashFromMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Menü der Aufgabe" }));
  await user.click(await screen.findByRole("menuitem", { name: "In den Papierkorb" }));
}

const TRASHED = "„Firewall-Regelwerk prüfen“ liegt im Papierkorb.";

/** The notice with "Rückgängig" after the trash (V52). */
async function undoNotice() {
  const text = await screen.findByText(TRASHED);
  const box = text.closest<HTMLElement>("[data-undo]");
  if (!box) throw new Error("no notice");
  return { text, box, undo: within(box).getByRole("button", { name: "Rückgängig" }) };
}

const restoreCall = { method: "POST", path: `/tasks/${ID(7)}/restore`, body: undefined };

function taskApi(
  overrides: { project?: Partial<ProjectDetails>; task?: Partial<TaskDetails> } = {},
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  const currentProject = { ...project, ...overrides.project };
  const currentTask = { ...task, ...overrides.task };
  return mockApi({
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [currentProject] };
        if (call.path === `/projects/${ID(5)}`) return { body: currentProject };
        if (call.path === `/projects/${ID(5)}/board`) return { body: board };
        if (call.path === `/tasks/${ID(7)}`) return { body: currentTask };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path))
          return { body: [] };
        return undefined;
      }
      if (call.method === "DELETE") return { status: 204 };
      return { body: { ...currentTask, ...(call.body as object) } };
    },
  });
}

describe("tasks on the project page (A1)", () => {
  it("lists the tasks, marks done ones and links to the task view", async () => {
    taskApi();
    renderApp(`/projects/${ID(5)}`);

    const open = await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" });
    expect(open).toHaveAttribute("href", `/tasks/${ID(7)}`);
    expect(
      screen.getByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" }),
    ).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Erledigt: Zertifikat verlängern" })).toBeChecked();
    expect(screen.getByRole("link", { name: "Zertifikat verlängern" })).toHaveClass("line-through");
  });

  it("adds a task and checks one off", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/projects/${ID(5)}`);

    // The line for a new task: Enter adds, there is no button next to it (V34).
    const input = await screen.findByRole("textbox", { name: "Neue Aufgabe" });
    expect(screen.queryByRole("button", { name: "Aufgabe hinzufügen" })).not.toBeInTheDocument();
    await user.type(input, "USV-Akkus nachbestellen{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${ID(5)}/tasks`,
      body: { title: "USV-Akkus nachbestellen" },
    });
    expect(input).toHaveValue("");

    await user.click(screen.getByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { done: true },
    });
  });

  it("gives a reader the list but no way to add or check off", async () => {
    taskApi({
      project: { role: "READ", owner: { id: ID(2), name: "Max Steiner", initials: "MS" } },
    });
    renderApp(`/projects/${ID(5)}`);
    expect(
      await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Neue Aufgabe" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" }),
    ).toBeDisabled();
  });
});

describe("task view (A1)", () => {
  it("shows title, project and the formatted description without raw HTML", async () => {
    taskApi();
    const { container } = renderApp(`/tasks/${ID(7)}`);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Firewall-Regelwerk prüfen" }),
    ).toBeInTheDocument();
    // Called by its address, the task names the way to its project (U8).
    expect(
      await screen.findByRole("link", { name: "Zum Projekt Kunden-Onboarding" }),
    ).toHaveAttribute("href", `/projects/${ID(5)}`);
    expect(screen.getByText("Wichtig:").tagName).toBe("STRONG");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toContain(
      "Regeln exportieren",
    );
    const link = screen.getByRole("link", { name: "Doku" });
    expect(link).toHaveAttribute("href", "https://example.com/doku");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    // Markup inside the text is never turned into elements.
    expect(container.querySelector("main script")).toBeNull();
    expect(screen.getByText(/Angelegt von Anna Kern am/)).toBeInTheDocument();
  });

  it("changes the done state, the title and the description", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const patches = () => calls.filter((call) => call.method === "PATCH").map((call) => call.body);

    await user.click(await screen.findByRole("checkbox", { name: "Erledigt" }));
    expect(patches().at(-1)).toEqual({ done: true });

    // The title is edited in place and saves by itself (U1): there is no button for it.
    const title = screen.getByRole("textbox", { name: "Titel" });
    expect(title).toHaveValue("Firewall-Regelwerk prüfen");
    expect(screen.queryByRole("button", { name: "Titel speichern" })).not.toBeInTheDocument();
    await user.clear(title);
    await user.type(title, "Firewall prüfen");
    expect(patches()).toHaveLength(1);
    // Leaving the field saves, and says so for a moment.
    await user.tab();
    expect(patches().at(-1)).toEqual({ title: "Firewall prüfen" });
    expect(await screen.findByText("Gespeichert")).toBeInTheDocument();
    await waitFor(() => {
      expect(title).toHaveValue("Firewall prüfen");
    });
    // Enter saves as well and keeps the focus; a line break never gets into a title.
    await user.click(title);
    await user.keyboard(" heute{Enter}");
    expect(patches().at(-1)).toEqual({ title: "Firewall prüfen heute" });
    expect(title).toHaveFocus();
    await waitFor(() => {
      expect(title).toHaveValue("Firewall prüfen heute");
    });
    // Unchanged: leaving sends nothing.
    await user.tab();
    expect(patches()).toHaveLength(3);

    // The description stands as set text (V33). A click on it makes it the field, with the
    // text as it is stored and the focus in it.
    const atRest = screen.getByRole("textbox", { name: "Beschreibung" });
    expect(atRest).toHaveAttribute("aria-readonly", "true");
    await user.click(atRest);
    const description = screen.getByRole("textbox", { name: "Beschreibung" });
    expect(description.tagName).toBe("TEXTAREA");
    expect(description).toHaveValue(task.description);
    expect(description).toHaveFocus();
    await user.clear(description);
    await user.type(description, "Neu: *kursiv*");
    // No button to save (V11): leaving the field saves, and the set text stands there again.
    expect(screen.queryByRole("button", { name: "Speichern" })).not.toBeInTheDocument();
    await user.tab();
    expect(patches().at(-1)).toEqual({ description: "Neu: *kursiv*" });
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Beschreibung" })).toHaveAttribute(
        "aria-readonly",
        "true",
      );
    });
    expect(await screen.findByText("kursiv")).toBeInTheDocument();
  });

  it("does not save an empty title, and says why (U1)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const title = await screen.findByRole("textbox", { name: "Titel" });
    await user.clear(title);
    await user.tab();
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    // The stored title is back, and the reason stands at the field.
    expect(title).toHaveValue("Firewall-Regelwerk prüfen");
    expect(title).toHaveAccessibleDescription("Ein leerer Titel wird nicht gespeichert.");
    expect(title).toBeInvalid();
  });

  it("puts the stored title back after a failure and says so at the field (U1)", async () => {
    const user = userEvent.setup();
    taskApi({}, (call) =>
      call.method === "PATCH"
        ? { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } }
        : undefined,
    );
    renderApp(`/tasks/${ID(7)}`);
    const title = await screen.findByRole("textbox", { name: "Titel" });
    await user.clear(title);
    await user.type(title, "Anders{Enter}");
    await waitFor(() => {
      expect(title).toHaveAccessibleDescription("Dafür fehlt dir die Berechtigung.");
    });
    expect(title).toHaveValue("Firewall-Regelwerk prüfen");
    expect(screen.queryByText("Gespeichert")).not.toBeInTheDocument();
  });

  it("saves the title when the panel is closed while the field is in use (U1)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" }));
    const title = await screen.findByRole("textbox", { name: "Titel" });
    await user.clear(title);
    await user.type(title, "Regelwerk prüfen");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { title: "Regelwerk prüfen" },
    });
  });

  it("orders the view: head, details, description, checklist, attachments, comments, foot (U1)", async () => {
    taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const main = await screen.findByRole("main");
    const details = await within(main).findByRole("region", { name: "Angaben" });
    // A task without details shows three rows (V69); the rest waits behind one button.
    expect(
      [...details.querySelectorAll("[data-detail-name]")].map((entry) => entry.textContent),
    ).toEqual(["Zuständig", "Fälligkeit", "Priorität"]);
    expect(details.querySelectorAll('[data-detail-set="false"]')).toHaveLength(0);
    const more = within(details).getByRole("button", { name: "Mehr hinzufügen" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(
      [...details.querySelectorAll('[data-detail-set="false"] button')].map((entry) =>
        entry.textContent.replace(/\s+/g, " ").trim(),
      ),
    ).toEqual([
      "Weiteres Projekt hinzufügen",
      "Start hinzufügen",
      "Harter Termin hinzufügen",
      "Label hinzufügen",
      "Fortschritt hinzufügen",
      "Zeit hinzufügen",
      "Wiederholung hinzufügen",
      "Erinnerung hinzufügen",
      "Kunde hinzufügen",
    ]);
    // The top line names the place of the task; a click on it moves the task.
    expect(await detailRow("Projekt")).toHaveTextContent("Projekt: Kunden-Onboarding");
    // Nothing is open at first: no field for a date, no form for a label, a reminder, a link
    // or a move (U12).
    expect(within(main).queryByLabelText("Datum")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Name des neuen Labels" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Datum der Erinnerung")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Adresse des Links" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Projekt der Aufgabe" })).not.toBeInTheDocument();
    // After the details: description, checklist, attachments, comments.
    const order = (element: Element, other: Element) =>
      Boolean(element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING);
    const sections = ["Beschreibung", "Unteraufgaben", "Anhänge", "Kommentare"].map((name) =>
      within(main).getByRole("region", { name }),
    );
    expect(order(screen.getByRole("textbox", { name: "Titel" }), details)).toBe(true);
    [details, ...sections].reduce((before, after) => {
      expect(order(before, after)).toBe(true);
      return after;
    });
    const foot = within(main).getByRole("contentinfo");
    expect(order(sections[3] as Element, foot)).toBe(true);
    expect(within(foot).getByText(/Angelegt von Anna Kern am/)).toBeInTheDocument();
    // The foot says who made the task and offers its history (A12); what puts it aside is in
    // the menu of the task.
    expect(
      within(foot)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Verlauf anzeigen"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Menü der Aufgabe" }));
    // "Fokus" opens the focus tunnel for this one task (B12).
    expect((await screen.findAllByRole("menuitem")).map((entry) => entry.textContent)).toEqual([
      "Fokus",
      "Verschieben",
      "Als Vorlage speichern",
      "Als Meilenstein markieren",
      "In den Papierkorb",
    ]);
  });

  it("shows what is set as rows, in a fixed order, and the rest as buttons (V32)", async () => {
    taskApi({
      task: {
        dueDate: "2099-12-31",
        priority: "HIGH",
        labels: [{ id: ID(31), name: "Netzwerk", color: "blau" }],
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    const details = await screen.findByRole("region", { name: "Angaben" });
    fireEvent.click(within(details).getByRole("button", { name: "Mehr hinzufügen" }));
    const texts = (selector: string) =>
      [...details.querySelectorAll(selector)].map((entry) =>
        entry.textContent.replace(/\s+/g, " ").trim(),
      );
    expect(texts("[data-detail-name]")).toEqual(["Zuständig", "Fälligkeit", "Labels", "Priorität"]);
    expect(texts('[data-detail-set="false"] button')).toEqual([
      "Weiteres Projekt hinzufügen",
      "Start hinzufügen",
      "Harter Termin hinzufügen",
      "Fortschritt hinzufügen",
      "Zeit hinzufügen",
      "Wiederholung hinzufügen",
      "Erinnerung hinzufügen",
      "Kunde hinzufügen",
    ]);
    // A value that is set stands in the colour of text, not in grey like an empty one.
    const due = screen.getByRole("combobox", { name: "Fälligkeit" });
    expect(due).toHaveTextContent(/^Fälligkeit: /);
    expect(due.querySelector("[data-due]")).toHaveClass("text-foreground");
    expect(screen.getByRole("combobox", { name: "Priorität" })).toHaveTextContent(
      "Priorität: Hoch",
    );
    // The rows come first on the page and for the keyboard, then the buttons.
    expect(texts("[data-detail] button")).toEqual([
      expect.stringMatching(/^Zuständig: /),
      expect.stringMatching(/^Fälligkeit: /),
      "Labels: Netzwerk",
      "Priorität: Hoch",
      "Weiteres Projekt hinzufügen",
      "Start hinzufügen",
      "Harter Termin hinzufügen",
      "Fortschritt hinzufügen",
      "Zeit hinzufügen",
      "Wiederholung hinzufügen",
      "Erinnerung hinzufügen",
      "Kunde hinzufügen",
    ]);
  });

  it("opens the description with Enter and saves it by itself after a pause (V33, V11)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const patches = () => calls.filter((call) => call.method === "PATCH").map((call) => call.body);
    const atRest = await screen.findByRole("textbox", { name: "Beschreibung" });
    // No button "Bearbeiten": the set text itself takes the focus, and says how it opens.
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Beschreibung bearbeiten" }),
    ).not.toBeInTheDocument();
    expect(atRest).toHaveAccessibleDescription("Mit Enter bearbeiten.");
    atRest.focus();
    await user.keyboard("{Enter}");
    const field = screen.getByRole("textbox", { name: "Beschreibung" });
    expect(field.tagName).toBe("TEXTAREA");
    expect(field).toHaveFocus();
    await user.keyboard(" Entwurf");
    expect(patches()).toEqual([]);
    // After two seconds without a key the text is saved. The field stays, with the focus.
    await waitFor(
      () => {
        expect(patches()).toEqual([{ description: `${task.description} Entwurf` }]);
      },
      { timeout: 4000 },
    );
    expect(field).toHaveFocus();
    expect(await screen.findByText("Gespeichert")).toBeInTheDocument();
    // What is stored is not sent again when the field is left.
    await user.tab();
    expect(patches()).toHaveLength(1);
  });

  // Review of step 3: a description that is still on its way to the server.
  describe("while the description is being saved", () => {
    /** The task as a server that takes its time over a PATCH and keeps what it was sent. */
    function slowApi(delay: number) {
      let stored = task;
      return mockApi({
        delay: (call) => (call.method === "PATCH" ? delay : 0),
        handler: (call) => {
          if (call.method === "PATCH") {
            stored = { ...stored, ...(call.body as Partial<TaskDetails>) };
            return { body: stored };
          }
          if (call.path === `/tasks/${ID(7)}`) return { body: stored };
          if (call.path === "/projects") return { body: [project] };
          if (call.path === `/projects/${ID(5)}`) return { body: project };
          if (call.path === `/projects/${ID(5)}/board`) return { body: board };
          if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path))
            return { body: [] };
          return undefined;
        },
      });
    }
    const sent = (calls: MockCall[]) =>
      calls.filter((call) => call.method === "PATCH").map((call) => call.body);

    it("shows what was typed at once, and opens again with it, not with the old text", async () => {
      const user = userEvent.setup();
      const { calls } = slowApi(400);
      renderApp(`/tasks/${ID(7)}`);
      await user.click(await screen.findByRole("textbox", { name: "Beschreibung" }));
      await user.keyboard(" Zusatz");
      await user.tab();
      // The answer is still on its way: the set text shows what will be stored.
      const atRest = screen.getByRole("textbox", { name: "Beschreibung" });
      expect(atRest.tagName).toBe("DIV");
      expect(atRest).toHaveTextContent(/Zusatz$/);
      // Opened again before the answer: the field starts from what was typed.
      await user.click(atRest);
      const field = screen.getByRole("textbox", { name: "Beschreibung" });
      expect(field).toHaveValue(`${task.description} Zusatz`);
      // The answer comes, the pause passes: the old text is never sent back.
      await new Promise((resolve) => setTimeout(resolve, 2700));
      expect(sent(calls)).toEqual([{ description: `${task.description} Zusatz` }]);
      expect(field).toHaveValue(`${task.description} Zusatz`);
    }, 10_000);

    it("sends the old text again when it is typed back while the first save is on its way", async () => {
      const user = userEvent.setup();
      const { calls } = slowApi(1200);
      renderApp(`/tasks/${ID(7)}`);
      await user.click(await screen.findByRole("textbox", { name: "Beschreibung" }));
      await user.keyboard(" AB");
      // The pause passes and "AB" is sent; its answer takes more than a second.
      await waitFor(
        () => {
          expect(sent(calls)).toEqual([{ description: `${task.description} AB` }]);
        },
        { timeout: 4000 },
      );
      // Typed back to what it was, and out of the field before the answer: that is what has
      // to be stored in the end, although it is what the page still holds as stored.
      await user.keyboard("{Backspace}{Backspace}{Backspace}");
      await user.tab();
      await waitFor(
        () => {
          expect(sent(calls)).toEqual([
            { description: `${task.description} AB` },
            { description: task.description },
          ]);
        },
        { timeout: 4000 },
      );
      // Both answers are in: the set text is the old one, without "AB".
      await waitFor(
        () => {
          expect(screen.getByRole("textbox", { name: "Beschreibung" })).not.toHaveTextContent(
            /AB$/,
          );
        },
        { timeout: 4000 },
      );
    }, 15_000);
  });

  it("ticks and stars the task at once while the answer is on its way (V50)", async () => {
    const user = userEvent.setup();
    mockApi({
      delay: (call) => (call.method === "PATCH" ? 400 : 0),
      handler: (call) => {
        if (call.method === "GET") {
          if (call.path === "/projects") return { body: [project] };
          if (call.path === `/projects/${ID(5)}`) return { body: project };
          if (call.path === `/projects/${ID(5)}/board`) return { body: board };
          if (call.path === `/tasks/${ID(7)}`) return { body: task };
          if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path))
            return { body: [] };
          return undefined;
        }
        return { body: { ...task, ...(call.body as object) } };
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    const box = await screen.findByRole("checkbox", { name: "Erledigt" });
    await user.click(box);
    expect(box).toBeChecked();
    await waitFor(() => {
      expect(box).not.toHaveAttribute("aria-disabled");
    });
    const star = screen.getByRole("button", { name: /^Als wichtig markieren/ });
    await user.click(star);
    expect(screen.getByRole("button", { name: /^Wichtig, Markierung entfernen/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("keeps the field open when the window loses the focus, and saves (review of step 3)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("textbox", { name: "Beschreibung" }));
    await user.keyboard(" Notiz");
    const field = screen.getByRole("textbox", { name: "Beschreibung" });
    // Another window comes to the front: the field gets a blur, but nothing inside the page
    // took the focus.
    const focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    fireEvent.blur(field);
    focused.mockRestore();
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: `/tasks/${ID(7)}`,
        body: { description: `${task.description} Notiz` },
      });
    });
    // Back in the window the field is still the field, with what was typed.
    expect(screen.getByRole("textbox", { name: "Beschreibung" })).toBe(field);
    expect(field).toHaveValue(`${task.description} Notiz`);
  });

  it("does not open the field when text of the description is selected (review of step 3)", async () => {
    const user = userEvent.setup();
    taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const atRest = await screen.findByRole("textbox", { name: "Beschreibung" });
    // Somebody drags over a word to copy it: the click at the end of the drag opens nothing.
    const range = document.createRange();
    range.selectNodeContents(atRest);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.click(atRest);
    expect(screen.getByRole("textbox", { name: "Beschreibung" }).tagName).toBe("DIV");
    // Without a selection the click opens the field as before.
    window.getSelection()?.removeAllRanges();
    await user.click(atRest);
    expect(screen.getByRole("textbox", { name: "Beschreibung" }).tagName).toBe("TEXTAREA");
  });

  it("names an empty description as empty: the invitation is a placeholder, not its text (review of step 3)", async () => {
    taskApi({ task: { description: "" } });
    renderApp(`/tasks/${ID(7)}`);
    const atRest = await screen.findByRole("textbox", { name: "Beschreibung" });
    expect(atRest).toHaveAttribute("aria-placeholder", "Beschreibung hinzufügen");
    // In sight, but not what a screen reader reads as the content of the field.
    expect(within(atRest).getByText("Beschreibung hinzufügen")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("sends a refused description once, not again and again while the field stays open (review of step 4)", async () => {
    const user = userEvent.setup();
    // The refusal takes a moment, as over a network.
    const { calls } = mockApi({
      delay: (call) => (call.method === "PATCH" ? 200 : 0),
      handler: (call) => {
        if (call.method === "PATCH") {
          return { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } };
        }
        if (call.path === "/projects") return { body: [project] };
        if (call.path === `/projects/${ID(5)}`) return { body: project };
        if (call.path === `/projects/${ID(5)}/board`) return { body: board };
        if (call.path === `/tasks/${ID(7)}`) return { body: task };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path))
          return { body: [] };
        return undefined;
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("textbox", { name: "Beschreibung" }));
    await user.keyboard(" Zusatz");
    // The pause passes: sent once, refused.
    expect(
      await screen.findByText("Dafür fehlt dir die Berechtigung.", {}, { timeout: 4000 }),
    ).toBeInTheDocument();
    // Two more pauses pass without a key: nothing is sent again.
    await new Promise((resolve) => setTimeout(resolve, 4500));
    expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1);
    // A new key is a new try.
    await user.keyboard("!");
    await waitFor(
      () => {
        expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(2);
      },
      { timeout: 4000 },
    );
  }, 20_000);

  it("keeps what was typed in the field and says so when the description cannot be saved", async () => {
    const user = userEvent.setup();
    taskApi({}, (call) =>
      call.method === "PATCH"
        ? { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } }
        : undefined,
    );
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("textbox", { name: "Beschreibung" }));
    await user.keyboard(" Zusatz");
    await user.tab();
    // Refused: the message stands at the field, and the field is back with what was typed.
    expect(await screen.findByText("Dafür fehlt dir die Berechtigung.")).toBeInTheDocument();
    const field = screen.getByRole("textbox", { name: "Beschreibung" });
    expect(field.tagName).toBe("TEXTAREA");
    expect(field).toHaveValue(`${task.description} Zusatz`);
    expect(field).toHaveAttribute("aria-invalid", "true");
  });

  it("moves the task to the trash without a question and offers the way back (V52)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);

    // From the menu of the task (V32), at once: the trash keeps it, and the notice has
    // "Rückgängig".
    await trashFromMenu(user);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(calls).toContainEqual({ method: "DELETE", path: `/tasks/${ID(7)}`, body: undefined });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Kunden-Onboarding" }),
    ).toBeInTheDocument();
    const notice = await undoNotice();
    // Read out when the screen reader is free.
    expect(notice.box.closest("[aria-live=polite]")).not.toBeNull();
    await user.click(notice.undo);
    expect(calls).toContainEqual(restoreCall);
    await waitFor(() => {
      expect(screen.queryByText(TRASHED)).not.toBeInTheDocument();
    });
  });

  it("lets the notice go after five seconds, but not while the pointer rests on it (V52)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      const { calls } = taskApi();
      renderApp(`/tasks/${ID(7)}`);
      await trashFromMenu(user);
      const { text, box } = await undoNotice();
      fireEvent.pointerEnter(box);
      await act(() => vi.advanceTimersByTimeAsync(8000));
      expect(text).toBeInTheDocument();
      fireEvent.pointerLeave(box);
      await act(() => vi.advanceTimersByTimeAsync(4500));
      expect(text).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(text).not.toBeInTheDocument();
      expect(calls).not.toContainEqual(restoreCall);
    } finally {
      vi.useRealTimers();
    }
  });

  it("undoes with Ctrl+Z too, but not while the user types in a field (V52)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    await trashFromMenu(user);
    await screen.findByRole("heading", { level: 1, name: "Kunden-Onboarding" });
    await undoNotice();
    // In a field the keys undo the typing.
    const field = screen.getAllByRole("textbox")[0];
    if (!field) throw new Error("no field");
    act(() => {
      field.focus();
    });
    await user.keyboard("{Control>}z{/Control}");
    expect(calls).not.toContainEqual(restoreCall);
    act(() => {
      field.blur();
    });
    await user.keyboard("{Control>}z{/Control}");
    expect(calls).toContainEqual(restoreCall);
    await waitFor(() => {
      expect(screen.queryByText(TRASHED)).not.toBeInTheDocument();
    });
  });

  it("takes a check-off back with Ctrl+Z, but not while the user types in a field (G5)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/projects/${ID(5)}`);
    await user.click(
      await screen.findByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" }),
    );
    await waitFor(() => {
      expect(document.querySelector("[data-undo]")).toBeInTheDocument();
    });
    const undoDone = () =>
      calls.some((call) => call.method === "POST" && call.path === `/tasks/${ID(7)}/undo-done`);
    // In the field for a new task the keys belong to the field: nothing happens to the task.
    const field = screen.getByRole("textbox", { name: "Neue Aufgabe" });
    act(() => {
      field.focus();
    });
    await user.keyboard("{Control>}z{/Control}");
    expect(undoDone()).toBe(false);
    act(() => {
      field.blur();
    });
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => {
      expect(undoDone()).toBe(true);
    });
  });

  it("offers „Rückgängig“ after „Archivieren“ too (G5)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi({ task: { done: true, doneAt: "2026-11-25T10:00:00.000Z" } });
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("button", { name: "Menü der Aufgabe" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archivieren" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(7)}`,
      body: { archived: true },
    });
    const text = await screen.findByText("„Firewall-Regelwerk prüfen“ archiviert.");
    const box = text.closest<HTMLElement>("[data-undo]");
    if (!box) throw new Error("no notice");
    await user.click(within(box).getByRole("button", { name: "Rückgängig" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: `/tasks/${ID(7)}`,
        body: { archived: false },
      });
    });
    await waitFor(() => {
      expect(text).not.toBeInTheDocument();
    });
  });

  it("says why when the way back fails, in a message that stays (V52)", async () => {
    const user = userEvent.setup();
    taskApi({}, (call) =>
      call.method === "POST" && call.path === `/tasks/${ID(7)}/restore`
        ? { status: 404, body: { statusCode: 404, code: "NOT_FOUND" } }
        : undefined,
    );
    renderApp(`/tasks/${ID(7)}`);
    await trashFromMenu(user);
    await user.click((await undoNotice()).undo);
    const message = await screen.findByText(/^Rückgängig ging nicht: /);
    expect(message.closest("[role=alert]")).not.toBeNull();
    expect(screen.queryByText(TRASHED)).not.toBeInTheDocument();
  });

  it("is read-only for the role Nur lesen", async () => {
    taskApi({ task: { role: "READ", description: "" } });
    renderApp(`/tasks/${ID(7)}`);
    expect(
      await screen.findByText("Du hast in diesem Projekt die Rolle „Nur lesen“."),
    ).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Erledigt" })).toBeDisabled();
    expect(screen.getByText("Noch keine Beschreibung.")).toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(within(main).queryByLabelText("Titel")).not.toBeInTheDocument();
    // The only buttons left are the reader's own: the reminders (A4), the list of the day
    // (B1), watching (D7) and the history (A12). They change nothing about the task.
    const myDay = await within(main).findByRole("button", { name: "Zu „Mein Tag“ hinzufügen" });
    const watch = within(main).getByRole("button", { name: /^Beobachten: / });
    // What a reader can press is their own: the reminders. The people stand as a row that
    // is no button, and the place of the task is no button to move it.
    expect(
      within(main)
        .queryAllByRole("button")
        .filter((button) => button !== myDay && button !== watch)
        .map((button) => button.textContent.replace(/\s+/g, " ").trim()),
    ).toEqual(["Erinnerung hinzufügen", "Verlauf anzeigen"]);
    expect(within(main).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(main).getByText("Zuständig")).toBeInTheDocument();
    const place = document.querySelector("[data-task-place]");
    expect(place).toHaveTextContent("Kunden-Onboarding");
    // For a reader the place is the way to the project, also in the panel, where the link
    // below is not shown (review of step 3).
    expect(place?.tagName).toBe("A");
    expect(place).toHaveAttribute("href", `/projects/${ID(5)}`);
    expect(place).toHaveAccessibleName(/^Projekt: Kunden-Onboarding/);
    // The way to the project is there, but no moving.
    expect(within(main).getByRole("link", { name: "Zum Projekt Kunden-Onboarding" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Menü der Aufgabe" })).not.toBeInTheDocument();
  });

  it("treats a task without access like one that does not exist", async () => {
    mockApi({
      handler: (call) =>
        call.path.startsWith("/tasks/")
          ? { status: 404, body: { statusCode: 404, code: "NOT_FOUND" } }
          : undefined,
    });
    renderApp(`/tasks/${ID(9)}`);
    expect(
      await screen.findByText("Diese Aufgabe gibt es nicht, oder du hast keinen Zugriff darauf."),
    ).toBeInTheDocument();
  });
});

describe("a task of an archived project (C5)", () => {
  it("can only be read, and says why; nothing is planned from the archive", async () => {
    taskApi({
      project: { role: "READ", archivedAt: "2026-11-20T10:00:00.000Z" },
      task: { role: "READ", projectArchived: true },
    });
    renderApp(`/tasks/${ID(7)}`);
    expect(
      await screen.findByText("Das Projekt ist archiviert. Die Aufgabe lässt sich nur lesen."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Rolle „Nur lesen“/)).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Erledigt" })).toBeDisabled();
    // No way onto the list of the day and no new reminders.
    expect(screen.queryByRole("button", { name: /Mein Tag/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Erinnerung hinzufügen" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Erinnerungen\s*:/ })).not.toBeInTheDocument();
  });
});

describe("a task opens as a panel over the page it came from (U1, U8)", () => {
  const panel = () => screen.findByRole("dialog", { name: "Firewall-Regelwerk prüfen" });

  it("keeps the page behind; Escape closes and the focus is back on the task", async () => {
    const user = userEvent.setup();
    taskApi();
    const { router } = renderApp(`/projects/${ID(5)}?ansicht=liste`);
    const open = await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" });
    const field = screen.getByRole("textbox", { name: "Neue Aufgabe" });
    await user.type(field, "Halb getippt");

    await user.click(open);
    const dialog = await panel();
    // The address is the one of the task. The page behind is still the project, unchanged:
    // the same elements, with what was typed.
    expect(router.state.location.pathname).toBe(`/tasks/${ID(7)}`);
    expect(screen.getByRole("heading", { level: 1, hidden: true })).toHaveTextContent(
      "Kunden-Onboarding",
    );
    expect(open).toBeInTheDocument();
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue("Halb getippt");
    // The task is in the panel, not on the page; the panel has no way "to the project".
    expect(await within(dialog).findByRole("checkbox", { name: "Erledigt" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("link", { name: /^Zum Projekt/ })).not.toBeInTheDocument();
    expect(document.title).toBe("Firewall-Regelwerk prüfen – Hakerl");

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    expect(router.state.location.search).toBe("?ansicht=liste");
    expect(field).toHaveValue("Halb getippt");
    await waitFor(() => {
      expect(open).toHaveFocus();
    });
    expect(document.title).toBe("Kunden-Onboarding – Hakerl");
  });

  it("closes with its button and with a click beside it", async () => {
    const user = userEvent.setup();
    taskApi();
    const { router } = renderApp(`/projects/${ID(5)}`);
    const open = await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" });

    await user.click(open);
    const dialog = await panel();
    await user.click(within(dialog).getByRole("button", { name: "Aufgabe schließen" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(open);
    await panel();
    // Beside the panel lies the page, dimmed.
    await user.click(screen.getByTestId("task-panel-backdrop"));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes after the task went to the trash; the page behind stays", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    const { router } = renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" }));
    const dialog = await panel();
    await within(dialog).findByRole("button", { name: "Menü der Aufgabe" });
    await trashFromMenu(user);
    expect(calls).toContainEqual({ method: "DELETE", path: `/tasks/${ID(7)}` });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("says so in the panel when the task is gone, and closes", async () => {
    const user = userEvent.setup();
    taskApi({}, (call) =>
      call.method === "GET" && call.path === `/tasks/${ID(7)}`
        ? { status: 404, body: { statusCode: 404, code: "NOT_FOUND" } }
        : undefined,
    );
    const { router } = renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" }));
    const dialog = await screen.findByRole("dialog", { name: "Aufgabe" });
    expect(
      await within(dialog).findByText(
        "Diese Aufgabe gibt es nicht, oder du hast keinen Zugriff darauf.",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Aufgabe schließen" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    });
  });

  it("is a page of its own when called by its address", async () => {
    taskApi();
    renderApp(`/tasks/${ID(7)}`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Firewall-Regelwerk prüfen" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aufgabe schließen" })).not.toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "Zum Projekt Kunden-Onboarding" }),
    ).toBeInTheDocument();
  });
});

describe("the tab of the browser while a task is open (review of phase 5b)", () => {
  it("names the task whenever the panel is open, and the page behind once it is closed", async () => {
    const user = userEvent.setup();
    taskApi();
    const { router } = renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" }));
    await screen.findByRole("dialog", { name: "Firewall-Regelwerk prüfen" });
    await waitFor(() => {
      expect(document.title).toBe("Firewall-Regelwerk prüfen – Hakerl");
    });

    // Away to another page, and back to the task with the back button.
    await act(() => router.navigate("/folders"));
    await waitFor(() => {
      expect(document.title).toBe("Ordner – Hakerl");
    });
    await act(() => router.navigate(-1));
    await screen.findByRole("dialog", { name: "Firewall-Regelwerk prüfen" });
    await waitFor(() => {
      expect(document.title).toBe("Firewall-Regelwerk prüfen – Hakerl");
    });
    // It stays the task while the page behind settles.
    await screen.findByRole("heading", { level: 1, name: "Kunden-Onboarding", hidden: true });
    expect(document.title).toBe("Firewall-Regelwerk prüfen – Hakerl");

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(document.title).toBe("Kunden-Onboarding – Hakerl");
    });
  });
});

describe("leaving a task never asks: text saves by itself or waits as a draft (V6, V11)", () => {
  const openTask = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" }));
    return screen.findByRole("dialog", { name: "Firewall-Regelwerk prüfen" });
  };
  const withComments = (call: MockCall) =>
    call.method === "GET" &&
    [`/tasks/${ID(7)}/comments`, `/projects/${ID(5)}/people`].includes(call.path)
      ? { body: [] }
      : undefined;
  /** What the browser keeps as drafts of comments. */
  const drafts = () =>
    Object.keys(window.localStorage).filter((key) => key.startsWith("hakerl:comment-draft:"));
  afterEach(() => {
    window.localStorage.clear();
  });

  it("closes the panel over a comment that is not sent without a question; the draft is there when the task opens again", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi({}, (call) =>
      call.method === "POST" && call.path === `/tasks/${ID(7)}/comments`
        ? { status: 201, body: { id: ID(1) } }
        : withComments(call),
    );
    const { router } = renderApp(`/projects/${ID(5)}`);
    let panel = await openTask(user);
    let field = await within(panel).findByRole("textbox", { name: "Kommentar schreiben" });
    await user.type(field, "Zusatz");

    // Escape closes at once. Nobody asks, and nothing is sent.
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    expect(drafts()).toHaveLength(1);

    // Opened again: the draft stands in the field, as it was left.
    panel = await openTask(user);
    field = await within(panel).findByRole("textbox", { name: "Kommentar schreiben" });
    expect(field).toHaveValue("Zusatz");

    // The button of the panel closes without a question as well.
    await user.type(field, " und mehr");
    await user.click(within(panel).getByRole("button", { name: "Aufgabe schließen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    // Sent, the draft is gone: the next time the field is empty.
    panel = await openTask(user);
    field = await within(panel).findByRole("textbox", { name: "Kommentar schreiben" });
    expect(field).toHaveValue("Zusatz und mehr");
    await user.type(field, "{Enter}");
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/tasks/${ID(7)}/comments`,
        body: { body: "Zusatz und mehr" },
      });
    });
    await waitFor(() => {
      expect(field).toHaveValue("");
    });
    expect(drafts()).toEqual([]);
  });

  it("does not ask over the description: it saves by itself when the panel closes (V11)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    const { router } = renderApp(`/projects/${ID(5)}`);
    const patches = () => calls.filter((call) => call.method === "PATCH").map((call) => call.body);
    let panel = await openTask(user);
    // Opened, but nothing changed: nothing is sent.
    await user.click(await within(panel).findByRole("textbox", { name: "Beschreibung" }));
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(patches()).toEqual([]);

    // Changed: Escape closes the panel at once, and what was typed is saved.
    panel = await openTask(user);
    await user.click(await within(panel).findByRole("textbox", { name: "Beschreibung" }));
    await user.keyboard(" Entwurf");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(patches()).toEqual([{ description: `${task.description} Entwurf` }]);
    });
  });

  it("leaves the page of the task over an unsent comment without a question; an emptied field keeps no draft", async () => {
    const user = userEvent.setup();
    taskApi({}, withComments);
    const { router } = renderApp(`/tasks/${ID(7)}`);
    const comment = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    await user.type(comment, "Bitte noch prüfen");

    // A link that leads away leads away.
    const nav = screen.getByRole("navigation", { name: "Hauptmenü" });
    await user.click(within(nav).getByRole("link", { name: /^Geplant/ }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/planned");
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    // Back at the task the draft waits.
    await act(() => router.navigate(`/tasks/${ID(7)}`));
    const again = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    expect(again).toHaveValue("Bitte noch prüfen");
    // Emptied, there is nothing to keep.
    await user.clear(again);
    expect(drafts()).toEqual([]);
  });

  it("keeps the draft for the person who wrote it, and drops it when they sign out", async () => {
    const user = userEvent.setup();
    taskApi({}, withComments);
    renderApp(`/tasks/${ID(7)}`);
    await user.type(
      await screen.findByRole("textbox", { name: "Kommentar schreiben" }),
      "Nur für mich",
    );
    // The key names the user and the task: another account on this browser does not get it.
    expect(drafts()).toEqual([`hakerl:comment-draft:${TEST_USER.id}:${ID(7)}`]);
    await signOut(user);
    await waitFor(() => {
      expect(drafts()).toEqual([]);
    });
  });

  it("reads a notification when its task is opened while a comment was being written; the draft stays behind", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi({}, (call) => {
      if (call.method !== "GET") return undefined;
      if ([`/tasks/${ID(7)}/comments`, `/projects/${ID(5)}/people`].includes(call.path)) {
        return { body: [] };
      }
      if (call.path === "/notifications/count") return { body: { unread: 1 } };
      if (call.path === "/notifications") {
        return {
          body: [
            {
              id: ID(1),
              type: "ASSIGNED",
              taskId: ID(8),
              projectId: null,
              title: "Zertifikat verlängern",
              actor: null,
              createdAt: new Date().toISOString(),
              readAt: null,
            },
          ],
        };
      }
      return undefined;
    });
    const { router } = renderApp(`/tasks/${ID(7)}`);
    const comment = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    await user.type(comment, "Bitte noch prüfen");

    // The bell leads to another task, at once: the comment waits as a draft.
    await user.click(
      await screen.findByRole("button", { name: "Benachrichtigungen, 1 ungelesen" }),
    );
    const list = await screen.findByRole("dialog", { name: "Benachrichtigungen" });
    await user.click(await within(list).findByRole("link", { name: /Zertifikat verlängern/ }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/tasks/${ID(8)}`);
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    // Arrived: the notification is read.
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/notifications/${ID(1)}/read`,
        body: undefined,
      });
    });
    expect(drafts()).toEqual([`hakerl:comment-draft:${TEST_USER.id}:${ID(7)}`]);
  });

  it("just closes after the task went to the trash, whatever was typed", async () => {
    const user = userEvent.setup();
    taskApi();
    const { router } = renderApp(`/projects/${ID(5)}`);
    const panel = await openTask(user);
    await user.type(
      await within(panel).findByRole("textbox", { name: "Kommentar schreiben" }),
      "Entwurf",
    );
    await trashFromMenu(user);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("Escape in the panel serves the control that uses it first (U1)", () => {
  it("lets the notice after the trash go with Escape, without undoing anything (V52)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    const { router } = renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("link", { name: "Firewall-Regelwerk prüfen" }));
    const panel = await screen.findByRole("dialog", { name: "Firewall-Regelwerk prüfen" });
    await within(panel).findByRole("button", { name: "Menü der Aufgabe" });
    await trashFromMenu(user);
    // The panel closes; the notice stays below the page.
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(5)}`);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const { undo } = await undoNotice();
    act(() => {
      undo.focus();
    });
    expect(undo).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByText(TRASHED)).not.toBeInTheDocument();
    expect(calls).not.toContainEqual(restoreCall);
    // The keyboard is not left on nothing.
    expect(document.activeElement).not.toBe(document.body);
  });
});
