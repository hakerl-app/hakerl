import type { NoteInfo, NoteSummary, ProjectInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { mockApi, type MockCall, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { keepDraft } from "./drafts";

// Notes (C19) in the interface: the list, a new note, writing, two people at once, the links.

const PROJECT = "018f0000-0000-7000-8000-000000000001";
const NOTE = "018f0000-0000-7000-8000-000000000002";
const TASK = "018f0000-0000-7000-8000-000000000003";
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: "018f0000-0000-7000-8000-000000000009", name: "Max Steiner", initials: "MS" };
const project: ProjectInfo = {
  id: PROJECT,
  name: "Kunden-Onboarding",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  parentId: null,
};
const note = (extra: Partial<NoteInfo> = {}): NoteInfo => ({
  id: NOTE,
  projectId: PROJECT,
  projectName: project.name,
  role: "OWNER",
  title: "Übergabe",
  body: "Der **Schlüssel** liegt bereit.",
  version: 1,
  createdAt: "2026-07-01T08:00:00.000Z",
  createdBy: anna,
  updatedAt: "2026-07-01T08:00:00.000Z",
  updatedBy: anna,
  tasks: [],
  ...extra,
});
const base = `/projects/${PROJECT}/notes`;

/** One note on the server; `list` is what the page of the project shows. */
function notesApi(options: {
  current?: NoteInfo;
  list?: NoteSummary[];
  role?: ProjectInfo["role"];
  on?: (
    call: MockCall,
    set: (next: NoteInfo) => void,
  ) => { status?: number; body?: unknown } | undefined;
}) {
  let current = options.current ?? note();
  const mine = { ...project, role: options.role ?? "OWNER" };
  return mockApi({
    handler: (call) => {
      const own = options.on?.(call, (next) => {
        current = next;
      });
      if (own) return own;
      if (call.method === "PATCH" && call.path === `/notes/${NOTE}`) {
        const { version, ...changes } = call.body as { version: number } & Partial<NoteInfo>;
        if (version !== current.version) {
          return { status: 409, body: { statusCode: 409, code: "NOTE_CHANGED", message: "" } };
        }
        current = { ...current, ...changes, version: version + 1 };
        return { body: current };
      }
      if (call.method !== "GET") return undefined;
      if (call.path === "/projects") return { body: [mine] };
      if (call.path === `/projects/${PROJECT}`) return { body: { ...mine, shares: [] } };
      if (call.path === base) return { body: options.list ?? [] };
      if (call.path === `/notes/${NOTE}`) return { body: current };
      return undefined;
    },
  });
}

beforeEach(() => {
  keepDraft(TEST_USER.id, NOTE, null);
});

describe("notes", () => {
  it("lists them with the beginning of the text", async () => {
    notesApi({
      list: [
        {
          id: NOTE,
          title: "Übergabe",
          excerpt: "Der Schlüssel liegt bereit.",
          updatedAt: "2026-07-01T08:00:00.000Z",
          updatedBy: null,
        },
      ],
    });
    renderApp(base);
    const link = await screen.findByRole("link", { name: /Übergabe/ });
    expect(link).toHaveAttribute("href", `${base}/${NOTE}`);
    expect(link).toHaveTextContent("Der Schlüssel liegt bereit.");
    expect(link).toHaveTextContent("Gelöschtes Konto");
  });

  it("offers a reader nothing to change", async () => {
    notesApi({ role: "READ", current: note({ role: "READ" }) });
    const { unmount } = renderApp(base);
    expect(await screen.findByText("Noch keine Notizen")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Notiz anlegen" })).not.toBeInTheDocument();
    unmount();
    renderApp(`${base}/${NOTE}`);
    expect(await screen.findByText("Schlüssel")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aufgabe verknüpfen" })).not.toBeInTheDocument();
  });

  it("makes a note and opens it for writing", async () => {
    const user = userEvent.setup();
    const { calls } = notesApi({
      current: note({ title: "Protokoll", body: "" }),
      on: (call) =>
        call.method === "POST" && call.path === base
          ? { status: 201, body: note({ title: "Protokoll", body: "" }) }
          : undefined,
    });
    renderApp(base);
    await user.click(await screen.findByRole("button", { name: "Notiz anlegen" }));
    await user.type(await screen.findByRole("textbox", { name: "Titel" }), "Protokoll{Enter}");
    const text = await screen.findByRole("textbox", { name: "Text" });
    expect(calls).toContainEqual({
      method: "POST",
      path: base,
      body: { title: "Protokoll", body: "" },
    });
    await user.type(text, "Erster Punkt");
    await user.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Erster Punkt")).toBeInTheDocument();
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/notes/${NOTE}`,
      body: { version: 1, title: "Protokoll", body: "Erster Punkt" },
    });
    expect(screen.getByRole("button", { name: "Bearbeiten" })).toHaveFocus();
  });

  it("keeps what was written on the way to another page and back", async () => {
    const user = userEvent.setup();
    notesApi({});
    renderApp(`${base}/${NOTE}`);
    await user.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    await user.type(screen.getByRole("textbox", { name: "Text" }), " Neu.");
    await user.click(screen.getByRole("link", { name: "Zurück zu den Notizen" }));
    expect(await screen.findByText("Noch keine Notizen")).toBeInTheDocument();
    window.history.back();
    // The router of the test keeps its own history: open the note once more.
    renderApp(`${base}/${NOTE}`);
    expect(await screen.findByRole("textbox", { name: "Text" })).toHaveValue(
      "Der **Schlüssel** liegt bereit. Neu.",
    );
  });

  it("shows both texts when somebody was faster, and saves only what was decided", async () => {
    const user = userEvent.setup();
    const { calls } = notesApi({
      on: (call, set) => {
        const sent = call.body as { version?: number } | undefined;
        if (call.method === "PATCH" && sent?.version === 1) {
          set(note({ version: 2, body: "Von Max.", updatedBy: max }));
          return { status: 409, body: { statusCode: 409, code: "NOTE_CHANGED", message: "" } };
        }
        return undefined;
      },
    });
    renderApp(`${base}/${NOTE}`);
    await user.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    const field = screen.getByRole("textbox", { name: "Text" });
    await user.clear(field);
    await user.type(field, "Von Anna.");
    await user.click(screen.getByRole("button", { name: "Speichern" }));
    const both = await screen.findByRole("region", { name: "Zwei Fassungen" });
    expect(
      within(both).getByRole("textbox", { name: "Gespeicherte Fassung von Max Steiner" }),
    ).toHaveValue("Von Max.");
    expect(within(both).getByRole("alert")).toHaveTextContent("Max Steiner hat die Notiz");
    expect(screen.getByRole("textbox", { name: "Deine Fassung" })).toHaveValue("Von Anna.");
    await user.click(within(both).getByRole("button", { name: "Meine Fassung speichern" }));
    expect(await screen.findByText("Von Anna.")).toBeInTheDocument();
    expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
      { version: 1, title: "Übergabe", body: "Von Anna." },
      { version: 2, title: "Übergabe", body: "Von Anna." },
    ]);
  });

  it("puts a note into the trash and offers the way back", async () => {
    const user = userEvent.setup();
    const { calls } = notesApi({
      on: (call) => {
        if (call.method === "DELETE") return { status: 204 };
        if (call.path === `/notes/${NOTE}/restore`) return { body: note() };
        return undefined;
      },
    });
    renderApp(`${base}/${NOTE}`);
    await user.click(await screen.findByRole("button", { name: "In den Papierkorb" }));
    expect(await screen.findByText("Noch keine Notizen")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rückgängig" }));
    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({ method: "POST", path: `/notes/${NOTE}/restore` }),
      );
    });
  });

  it("names its tasks and takes a link away", async () => {
    const user = userEvent.setup();
    const { calls } = notesApi({
      current: note({ tasks: [{ id: TASK, title: "Router tauschen", done: true }] }),
      on: (call) => (call.method === "DELETE" ? { body: note() } : undefined),
    });
    renderApp(`${base}/${NOTE}`);
    const tasks = await screen.findByRole("list", { name: "Verknüpfte Aufgaben" });
    expect(within(tasks).getByRole("link")).toHaveTextContent("Router tauschen, erledigt");
    await user.click(
      within(tasks).getByRole("button", { name: "Verknüpfung entfernen: Router tauschen" }),
    );
    await waitFor(() => {
      expect(screen.queryByText("Router tauschen")).not.toBeInTheDocument();
    });
    expect(calls).toContainEqual(
      expect.objectContaining({ method: "DELETE", path: `/notes/${NOTE}/tasks/${TASK}` }),
    );
    expect(screen.getByRole("button", { name: "Aufgabe verknüpfen" })).toHaveFocus();
  });
});
