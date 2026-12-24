import type { BoardInfo, TaskDetails } from "@hakerl/shared";
import { createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_INBOX, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Several pasted lines become tasks after a question (B8, plan step 3): in
// the order of the lines, with quick entry (B4), one "Rückgängig" for all, and a stop at the
// first refusal.

const ID = (n: number) => `018f0000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const COLUMN = ID(4);
const inboxBoard: BoardInfo = {
  columns: [{ id: COLUMN, name: "Aufgaben", position: 0, done: false }],
  tasks: [],
};

function made(id: string, title: string): TaskDetails {
  return {
    id,
    projectId: TEST_INBOX.id,
    columnId: COLUMN,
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
    description: "",
    doneAt: null,
    subtasks: [],
    attachments: [],
    recurrence: null,
    nextTask: null,
    customerInherited: true,
    projectArchived: false,
    creator: anna,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    projectName: TEST_INBOX.name,
    role: "OWNER",
  } as unknown as TaskDetails;
}

/** The inbox with an API that makes tasks, and refuses the titles in `refuse`. */
function pasteApi(refuse: readonly string[] = []) {
  let next = 100;
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET" && call.path === "/projects") return { body: [TEST_INBOX] };
      if (call.method === "GET" && call.path === `/projects/${TEST_INBOX.id}/board`) {
        return { body: inboxBoard };
      }
      if (call.method === "POST" && call.path === `/projects/${TEST_INBOX.id}/tasks`) {
        const { title } = call.body as { title: string };
        if (refuse.includes(title)) {
          return {
            status: 400,
            body: { statusCode: 400, code: "INVALID_INPUT", message: "Invalid input" },
          };
        }
        next += 1;
        return { status: 201, body: made(ID(next), title) };
      }
      if (call.method === "POST" && call.path === "/tasks/bulk") {
        return { body: { tasks: [] } };
      }
      return undefined;
    },
  });
}

function paste(field: HTMLElement, text: string) {
  fireEvent(
    field,
    createEvent.paste(field, {
      clipboardData: { getData: (type: string) => (type === "text/plain" ? text : "") },
    }),
  );
}

const created = (calls: readonly MockCall[]) =>
  calls
    .filter((call) => call.method === "POST" && call.path === `/projects/${TEST_INBOX.id}/tasks`)
    .map((call) => call.body as { title: string; priority?: string; description?: string });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pasting several lines into the inbox (B8)", () => {
  it("asks, then makes one task per line in order, with quick entry and one „Rückgängig“", async () => {
    const user = userEvent.setup();
    const { calls } = pasteApi();
    renderApp("/inbox");
    const field = await screen.findByRole("textbox", { name: "Neue Aufgabe" });
    paste(field, "- Drucker prüfen\n- Angebot schicken !hoch\n- Vertrag lesen");

    const dialog = await screen.findByRole("dialog", { name: "3 Aufgaben anlegen?" });
    expect(dialog).toHaveTextContent("Jede Zeile wird eine Aufgabe in „Meine Aufgaben“.");
    const lines = within(dialog).getByRole("region", { name: "Zeilen" });
    expect(
      within(lines)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Drucker prüfen", "Angebot schickenHoch", "Vertrag lesen"]);
    const main = within(dialog).getByRole("button", { name: "3 Aufgaben anlegen" });
    await waitFor(() => {
      expect(main).toHaveFocus();
    });
    expect(field).toHaveValue("");

    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(created(calls)).toEqual([
      { title: "Drucker prüfen" },
      { title: "Angebot schicken", priority: "HIGH" },
      { title: "Vertrag lesen" },
    ]);
    const notice = (await screen.findByText("3 Aufgaben angelegt.")).closest<HTMLElement>(
      "[data-undo]",
    );
    if (!notice) throw new Error("no notice");
    await user.click(within(notice).getByRole("button", { name: "Rückgängig" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: "/tasks/bulk",
        body: { taskIds: [ID(101), ID(102), ID(103)], change: { kind: "trash" } },
      });
    });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
  });

  it("leaves the field as it was with Escape, and makes nothing", async () => {
    const user = userEvent.setup();
    const { calls } = pasteApi();
    renderApp("/inbox");
    const field = await screen.findByRole("textbox", { name: "Neue Aufgabe" });
    await user.type(field, "Notiz");
    paste(field, "Eins\nZwei");
    await screen.findByRole("dialog", { name: "2 Aufgaben anlegen?" });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(field).toHaveValue("Notiz");
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(created(calls)).toEqual([]);
  });

  it("stops at the first refusal, keeps the rest, and offers the way back for what was made", async () => {
    const user = userEvent.setup();
    const { calls } = pasteApi(["Zwei"]);
    renderApp("/inbox");
    const field = await screen.findByRole("textbox", { name: "Neue Aufgabe" });
    paste(field, "Eins\nZwei\nDrei");
    const dialog = await screen.findByRole("dialog", { name: "3 Aufgaben anlegen?" });
    await user.click(within(dialog).getByRole("button", { name: "3 Aufgaben anlegen" }));

    const rest = await screen.findByRole("dialog", { name: "2 Aufgaben anlegen?" });
    expect(within(rest).getByRole("button", { name: "Restliche 2 anlegen" })).toBeVisible();
    expect(rest).toHaveTextContent("Die Eingabe ist ungültig.");
    expect(created(calls).map((body) => body.title)).toEqual(["Eins", "Zwei"]);

    await user.click(within(rest).getByRole("button", { name: "Abbrechen" }));
    const notice = (await screen.findByText("1 Aufgabe angelegt.")).closest<HTMLElement>(
      "[data-undo]",
    );
    expect(notice).not.toBeNull();
  });

  it("takes every line as it is with „Angaben erkennen“ off", async () => {
    const user = userEvent.setup();
    const { calls } = pasteApi();
    renderApp("/inbox");
    const field = await screen.findByRole("textbox", { name: "Neue Aufgabe" });
    paste(field, "Angebot schicken !hoch\nmorgen Vertrag lesen");
    const dialog = await screen.findByRole("dialog", { name: "2 Aufgaben anlegen?" });
    await user.click(within(dialog).getByRole("switch", { name: "Angaben erkennen" }));
    await user.click(within(dialog).getByRole("button", { name: "2 Aufgaben anlegen" }));
    await waitFor(() => {
      expect(created(calls)).toEqual([
        { title: "Angebot schicken !hoch" },
        { title: "morgen Vertrag lesen" },
      ]);
    });
  });

  it("puts the lines in as one line where the cursor was", async () => {
    const user = userEvent.setup();
    pasteApi();
    renderApp("/inbox");
    const field = await screen.findByRole<HTMLInputElement>("textbox", { name: "Neue Aufgabe" });
    await user.type(field, "Vorher  nachher");
    field.setSelectionRange(7, 7);
    paste(field, "eins\nzwei");
    const dialog = await screen.findByRole("dialog", { name: "2 Aufgaben anlegen?" });
    await user.click(within(dialog).getByRole("button", { name: "Als eine Zeile einfügen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(field).toHaveValue("Vorher eins zwei nachher");
  });

  it("takes at most 100 lines at once, and cuts a long line with the whole line kept", async () => {
    const user = userEvent.setup();
    const { calls } = pasteApi();
    renderApp("/inbox");
    const field = await screen.findByRole("textbox", { name: "Neue Aufgabe" });
    paste(field, Array.from({ length: 101 }, (_, n) => `Zeile ${String(n)}`).join("\n"));
    const many = await screen.findByRole("dialog", { name: "101 Aufgaben anlegen?" });
    expect(many).toHaveTextContent("Auf einmal gehen höchstens 100 Zeilen. Das sind 101.");
    expect(within(many).getByRole("button", { name: "101 Aufgaben anlegen" })).toBeDisabled();
    await user.click(within(many).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    const long = `${"Wort ".repeat(100)}Ende`;
    paste(field, `${long}\nKurz`);
    const dialog = await screen.findByRole("dialog", { name: "2 Aufgaben anlegen?" });
    expect(within(dialog).getByRole("region", { name: "Zeilen" })).toHaveTextContent("gekürzt");
    await user.click(within(dialog).getByRole("button", { name: "2 Aufgaben anlegen" }));
    await waitFor(() => {
      expect(created(calls)).toHaveLength(2);
    });
    const [first] = created(calls);
    expect(first?.title.length).toBeLessThanOrEqual(300);
    expect(first?.title.endsWith("…")).toBe(true);
    expect(first?.description).toBe(long);
  });

  it("asks inside „Neue Aufgabe“ in place of the form, which comes back with Escape", async () => {
    const user = userEvent.setup();
    const { calls } = pasteApi();
    renderApp("/inbox");
    await user.click(await screen.findByRole("button", { name: "Neue Aufgabe" }));
    const dialog = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    const field = within(dialog).getByRole("textbox", { name: "Titel der neuen Aufgabe" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    paste(field, "Eins\nZwei");
    const asking = await screen.findByRole("dialog", { name: "2 Aufgaben anlegen?" });
    expect(within(asking).queryByRole("textbox", { name: "Titel der neuen Aufgabe" })).toBeNull();
    await waitFor(() => {
      expect(within(asking).getByRole("button", { name: "2 Aufgaben anlegen" })).toHaveFocus();
    });
    // A click beside the dialog does not close it: that would skip "Anhalten" and the way back.
    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.click(document.body);
    expect(screen.getByRole("dialog", { name: "2 Aufgaben anlegen?" })).toBeVisible();
    await user.keyboard("{Escape}");
    const back = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    await waitFor(() => {
      expect(within(back).getByRole("textbox", { name: "Titel der neuen Aufgabe" })).toHaveFocus();
    });
    expect(created(calls)).toEqual([]);

    // Pasted again and made: the dialog closes as a whole, and the notice offers the way back.
    paste(within(back).getByRole("textbox", { name: "Titel der neuen Aufgabe" }), "Drei\nVier");
    const again = await screen.findByRole("dialog", { name: "2 Aufgaben anlegen?" });
    await user.click(within(again).getByRole("button", { name: "2 Aufgaben anlegen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(created(calls).map((body) => body.title)).toEqual(["Drei", "Vier"]);
    expect(await screen.findByText("2 Aufgaben angelegt.")).toBeVisible();
  });
});
