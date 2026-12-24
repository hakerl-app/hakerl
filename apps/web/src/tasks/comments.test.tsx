import type { CommentInfo, TaskDetails } from "@hakerl/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const martina = { id: ID(3), name: "Martina Kern", initials: "MK" };

const own: CommentInfo = {
  id: ID(8),
  taskId: ID(7),
  body: "Ersatzgerät ist bestellt.\n@Max Steiner bitte den Termin abstimmen.",
  author: anna,
  mentions: [{ id: max.id, name: "Max Steiner" }],
  createdAt: "2026-11-25T09:00:00.000Z",
  editedAt: "2026-11-25T09:05:00.000Z",
  canEdit: true,
  canDelete: true,
};
const foreign: CommentInfo = {
  id: ID(9),
  taskId: ID(7),
  body: "Mache ich.",
  author: max,
  mentions: [],
  createdAt: "2026-11-25T10:00:00.000Z",
  editedAt: null,
  canEdit: false,
  canDelete: false,
};

const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Router tauschen",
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
  commentCount: 2,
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

function taskApi(
  options: {
    role?: TaskDetails["role"];
    comments?: CommentInfo[];
    creator?: TaskDetails["creator"];
    onChange?: (call: MockCall) => { status?: number; body?: unknown } | undefined;
  } = {},
) {
  const current = {
    ...task,
    role: options.role ?? "OWNER",
    ...(options.creator === undefined ? {} : { creator: options.creator }),
  };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === `/tasks/${ID(7)}`) return { body: current };
        if (call.path === `/tasks/${ID(7)}/comments`) {
          return { body: options.comments ?? [own, foreign] };
        }
        if (call.path === `/projects/${ID(5)}/people`) return { body: [anna, max, martina] };
        if (call.path === `/projects/${ID(5)}/board`) {
          return {
            body: {
              columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
              tasks: [current],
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
              role: current.role,
              shares: [],
            },
          };
        }
        if (/customers|directory|teams|labels/.test(call.path)) return { body: [] };
        return undefined;
      }
      return options.onChange?.(call) ?? { body: own };
    },
  });
}

const sent = (calls: MockCall[]) =>
  calls
    .filter((call) => call.method !== "GET")
    .map(
      (call) => `${call.method} ${call.path}${call.body ? ` ${JSON.stringify(call.body)}` : ""}`,
    );

describe("comments in the task view (A11)", () => {
  it("names a deleted account as author and creator (I6)", async () => {
    taskApi({ comments: [{ ...foreign, author: null }], creator: null });
    renderApp(`/tasks/${ID(7)}`);
    const comment = await screen.findByRole("article", { name: "Kommentar von Gelöschtes Konto" });
    expect(within(comment).getByText("Gelöschtes Konto")).toBeVisible();
    expect(within(comment).getByText("Mache ich.")).toBeVisible();
    expect(screen.getByText(/^Angelegt von Gelöschtes Konto am /)).toBeVisible();
  });

  afterEach(() => {
    // Drafts of comments live in the browser (V6): none is left for the next test.
    window.localStorage.clear();
  });

  it("shows who wrote what and when, with mentions set off", async () => {
    taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const first = await screen.findByRole("article", { name: "Kommentar von Anna Kern" });
    expect(within(first).getByText("Anna Kern")).toBeInTheDocument();
    expect(first.querySelector("time")).toHaveAttribute("datetime", "2026-11-25T09:00:00.000Z");
    expect(within(first).getByText(/bearbeitet/)).toBeInTheDocument();
    // The mention is its own element, the rest stays plain text with its line break.
    const mention = within(first).getByText("@Max Steiner");
    expect(mention.tagName).toBe("SPAN");
    expect(mention.parentElement).toHaveTextContent(
      "Ersatzgerät ist bestellt. @Max Steiner bitte den Termin abstimmen.",
    );
    expect(mention.parentElement).toHaveClass("whitespace-pre-wrap");

    const second = screen.getByRole("article", { name: "Kommentar von Max Steiner" });
    expect(within(second).getByText("Mache ich.")).toBeInTheDocument();
    expect(within(second).queryByText(/bearbeitet/)).not.toBeInTheDocument();
    // Only own comments can be changed.
    expect(within(first).getAllByRole("button")).toHaveLength(2);
    expect(within(second).queryByRole("button")).not.toBeInTheDocument();
  });

  it("writes a comment and empties the field", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const field = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    // No button next to the field (design guide, "Speichern"): Enter sends. The field says so.
    expect(screen.queryByRole("button", { name: /Kommentieren|Kommentar senden/ })).toBeNull();
    expect(field).toHaveAttribute("placeholder", "Kommentar schreiben, dann Enter");
    expect(field).toHaveAccessibleDescription(
      "Mit @ erwähnst du eine Person. Enter sendet, Umschalt+Enter beginnt eine neue Zeile.",
    );
    // An empty field sends nothing.
    await user.type(field, "{Enter}");
    expect(sent(calls)).toEqual([]);
    // Shift+Enter is a new line, Enter sends: the comment keeps its lines.
    await user.type(field, "  Passt so.{Shift>}{Enter}{/Shift}Danke.  ");
    expect(field).toHaveValue("  Passt so.\nDanke.  ");
    expect(sent(calls)).toEqual([]);
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(sent(calls)).toEqual([
        `POST /tasks/${ID(7)}/comments ${JSON.stringify({ body: "Passt so.\nDanke." })}`,
      ]);
    });
    await waitFor(() => {
      expect(field).toHaveValue("");
    });
    // The line keeps the focus for the next comment.
    expect(field).toHaveFocus();
  });

  it("offers people after an @ and sends the chosen ones as mentions", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const field = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    await waitFor(() => {
      expect(calls.some((call) => call.path === `/projects/${ID(5)}/people`)).toBe(true);
    });

    await user.type(field, "Bitte @ma");
    const list = await screen.findByRole("listbox", { name: "Personen zum Erwähnen" });
    const options = within(list).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "MSMax Steiner",
      "MKMartina Kern",
    ]);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(field).toHaveAttribute("aria-activedescendant", options[0]?.id);
    expect(screen.getByText("2 Vorschläge")).toBeInTheDocument();

    // Arrow keys move, Enter picks: Martina.
    await user.keyboard("{ArrowDown}");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(field).toHaveValue("Bitte @Martina Kern ");
    });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(sent(calls)).toEqual([]);

    // A second person with the mouse.
    await user.type(field, "und @st");
    await user.click(await screen.findByRole("option", { name: "Max Steiner" }));
    await waitFor(() => {
      expect(field).toHaveValue("Bitte @Martina Kern und @Max Steiner ");
    });

    await user.type(field, "ansehen{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(sent(calls)).toEqual([
        `POST /tasks/${ID(7)}/comments ${JSON.stringify({
          body: "Bitte @Martina Kern und @Max Steiner ansehen",
          mentionIds: [martina.id, max.id],
        })}`,
      ]);
    });
  });

  it("closes the list with Escape and forgets a name that was deleted again", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const field = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    await waitFor(() => {
      expect(calls.some((call) => call.path === `/projects/${ID(5)}/people`)).toBe(true);
    });

    await user.type(field, "@max");
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    // An e-mail address opens nothing.
    await user.clear(field);
    await user.type(field, "mail@ma");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.clear(field);
    await user.type(field, "@max{Tab}");
    await waitFor(() => {
      expect(field).toHaveValue("@Max Steiner ");
    });
    await user.clear(field);
    await user.type(field, "Doch ohne Namen{Enter}");
    await waitFor(() => {
      expect(sent(calls)).toEqual([`POST /tasks/${ID(7)}/comments {"body":"Doch ohne Namen"}`]);
    });
  });

  it("changes an own comment and keeps its mentions", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    await user.click(
      await screen.findByRole("button", { name: /^Bearbeiten: Kommentar von Anna Kern vom / }),
    );
    const field = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Kommentar bearbeiten",
    });
    expect(field).toHaveValue(own.body);
    // The focus moves into the field, behind the text: typing continues the comment.
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(own.body.length);
    await user.keyboard(" Danke!");
    await user.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(sent(calls)).toEqual([
        `PATCH /comments/${ID(8)} ${JSON.stringify({
          body: `${own.body} Danke!`,
          mentionIds: [max.id],
        })}`,
      ]);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("textbox", { name: "Kommentar bearbeiten" }),
      ).not.toBeInTheDocument();
    });
    // The focus returns to the button that opened the field.
    expect(
      screen.getByRole("button", { name: /^Bearbeiten: Kommentar von Anna Kern vom / }),
    ).toHaveFocus();
  });

  it("gives the focus back when editing is cancelled", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    await user.click(
      await screen.findByRole("button", { name: /^Bearbeiten: Kommentar von Anna Kern vom / }),
    );
    await user.keyboard(" Entwurf");
    const article = screen.getByRole("article", { name: "Kommentar von Anna Kern" });
    await user.click(within(article).getByRole("button", { name: "Abbrechen" }));
    expect(
      screen.getByRole("button", { name: /^Bearbeiten: Kommentar von Anna Kern vom / }),
    ).toHaveFocus();
    expect(sent(calls)).toEqual([]);
  });

  it("keeps a change that was not saved as a draft: its field is open again, without taking the focus (V6)", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi();
    const { router } = renderApp(`/tasks/${ID(7)}`);
    await user.click(
      await screen.findByRole("button", { name: /^Bearbeiten: Kommentar von Anna Kern vom / }),
    );
    await user.keyboard(" Entwurf");
    // Away without saving, and back: nobody asks, and the change waits in its field.
    await act(() => router.navigate("/planned"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await act(() => router.navigate(`/tasks/${ID(7)}`));
    const field = await screen.findByRole("textbox", { name: "Kommentar bearbeiten" });
    expect(field).toHaveValue(`${own.body} Entwurf`);
    // Nobody asked for the field just now: the focus is not pulled down to it.
    expect(field).not.toHaveFocus();
    // "Abbrechen" throws the change away for good: the next time the comment just stands there.
    const article = screen.getByRole("article", { name: "Kommentar von Anna Kern" });
    await user.click(within(article).getByRole("button", { name: "Abbrechen" }));
    expect(
      Object.keys(window.localStorage).filter((key) => key.startsWith("hakerl:comment-draft:")),
    ).toEqual([]);
    await act(() => router.navigate("/planned"));
    await act(() => router.navigate(`/tasks/${ID(7)}`));
    await screen.findByRole("button", { name: /^Bearbeiten: Kommentar von Anna Kern vom / });
    expect(screen.queryByRole("textbox", { name: "Kommentar bearbeiten" })).not.toBeInTheDocument();
    expect(sent(calls)).toEqual([]);
  });

  it("keeps what is written when the window crosses 768 px and the field is built anew (review of step 3)", async () => {
    // The width of the window, as the page asks for it; a change tells who listens.
    let phone = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return query.includes("width <") && phone;
      },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }));
    const user = userEvent.setup();
    const { calls } = taskApi();
    renderApp(`/tasks/${ID(7)}`);
    const wide = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    await user.type(wide, "Halb fertig @Max");
    await user.keyboard("{Enter}");
    expect(wide).toHaveValue("Halb fertig @Max Steiner ");
    // The phone is turned: the field moves to the lower edge and is another element.
    phone = true;
    act(() => {
      for (const listener of listeners) listener();
    });
    const narrow = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    expect(narrow).not.toBe(wide);
    expect(narrow.closest("[data-dock]")).not.toBeNull();
    // Text and the person picked are both still there.
    expect(narrow).toHaveValue("Halb fertig @Max Steiner ");
    // On a phone Enter is a new line (the keyboard on the screen has no Shift+Enter); the
    // arrow in the field sends.
    await user.type(narrow, "{Enter}fertig");
    expect(narrow).toHaveValue("Halb fertig @Max Steiner \nfertig");
    expect(sent(calls)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Kommentar senden" }));
    await waitFor(() => {
      expect(sent(calls)).toEqual([
        `POST /tasks/${ID(7)}/comments ${JSON.stringify({
          body: "Halb fertig @Max Steiner \nfertig",
          mentionIds: [max.id],
        })}`,
      ]);
    });
    vi.unstubAllGlobals();
  });

  it("keeps what is typed while a comment is on its way: only the sent text leaves the field (review of step 4)", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi({
      delay: (call) => (call.method === "POST" ? 300 : 0),
      handler: (call: MockCall) => {
        if (call.method === "GET") {
          if (call.path === `/tasks/${ID(7)}`) return { body: task };
          if (call.path === `/tasks/${ID(7)}/comments`) return { body: [] };
          if (call.path === `/projects/${ID(5)}/people`) return { body: [anna, max, martina] };
          if (/customers|directory|teams|labels|board|projects/.test(call.path))
            return { body: [] };
          return undefined;
        }
        return { status: 201, body: own };
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    const field = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    await user.type(field, "Hallo{Enter}");
    // While "Hallo" is on its way the next comment is begun.
    await user.type(field, " und noch etwas");
    await waitFor(() => {
      expect(sent(calls)).toEqual([`POST /tasks/${ID(7)}/comments {"body":"Hallo"}`]);
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    // "Hallo" was sent and is gone from the field; what came after it stays, also as a draft.
    expect(field).toHaveValue(" und noch etwas");
    expect(
      Object.values(window.localStorage).some((value) => value.includes("und noch etwas")),
    ).toBe(true);
  });

  it("removes a comment only after a second step", async () => {
    const user = userEvent.setup();
    const { calls } = taskApi({ onChange: () => ({ status: 204 }) });
    renderApp(`/tasks/${ID(7)}`);
    await user.click(
      await screen.findByRole("button", { name: /^Löschen: Kommentar von Anna Kern vom / }),
    );
    expect(sent(calls)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Wirklich löschen" }));
    expect(sent(calls)).toEqual([`DELETE /comments/${ID(8)}`]);
  });

  it("shows the refusal of the server and keeps the text", async () => {
    const user = userEvent.setup();
    taskApi({
      onChange: () => ({
        status: 400,
        body: { statusCode: 400, code: "MENTION_WITHOUT_ACCESS", message: "x" },
      }),
    });
    renderApp(`/tasks/${ID(7)}`);
    const field = await screen.findByRole("textbox", { name: "Kommentar schreiben" });
    await user.type(field, "Hallo{Enter}");
    const section = screen.getByRole("region", { name: "Kommentare" });
    await waitFor(() => {
      expect(within(section).getByRole("alert")).toHaveTextContent(
        "Erwähnen lässt sich nur, wer Zugriff auf das Projekt hat.",
      );
    });
    expect(field).toHaveValue("Hallo");
  });

  it("lets a reader read only", async () => {
    taskApi({ role: "READ", comments: [{ ...own, canEdit: false, canDelete: false }, foreign] });
    renderApp(`/tasks/${ID(7)}`);
    const section = await screen.findByRole("region", { name: "Kommentare" });
    expect(await within(section).findAllByRole("article")).toHaveLength(2);
    expect(within(section).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
  });

  it("says when there are none", async () => {
    taskApi({ comments: [] });
    renderApp(`/tasks/${ID(7)}`);
    expect(await screen.findByText("Noch keine Kommentare.")).toBeInTheDocument();
  });
});

describe("task list row (A11)", () => {
  it("counts the comments in words for screen readers", async () => {
    taskApi();
    renderApp(`/projects/${ID(5)}`);
    const row = (await screen.findByRole("link", { name: /Router tauschen/ })).closest("li");
    expect(within(row as HTMLElement).getByText("2 Kommentare")).toBeInTheDocument();
  });
});
