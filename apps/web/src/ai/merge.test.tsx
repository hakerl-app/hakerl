import type {
  AiMerge,
  AiStatus,
  BoardInfo,
  CommentInfo,
  MergeUndo,
  ProjectDetails,
  TaskDetails,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// K14 "Zusammenführen" from the menu of a task: the search for the second task, the preview
// with the proposal to edit, the merge and "Rückgängig". The rules at the server are tested in
// apps/api/test/ai-merge.http.spec.ts; holding a card on another on the board in
// e2e/merge.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${String(n)}`;
const anna = { id: TEST_USER.id, name: TEST_USER.name, initials: TEST_USER.initials };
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
const details = (overrides: Partial<TaskDetails>): TaskDetails => ({
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Router tauschen",
  description: "Der alte Router fällt oft aus.",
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
  ...overrides,
});
const target = details({
  subtasks: [{ id: ID(8), title: "Ersatzgerät aussuchen", done: true, position: 0, minutes: null }],
  subtaskCount: 1,
  subtaskDoneCount: 1,
});
const source = details({
  id: ID(3),
  title: "Termin für Router",
  description: "Kunde wünscht einen Termin am Morgen.",
  position: 1,
});
const repeating = details({ id: ID(2), title: "Wöchentliche Sicherung", recurring: true });
const PROPOSAL: AiMerge = {
  titel: "Router bei Zeller tauschen",
  beschreibung: "Der alte Router fällt oft aus. Termin am Morgen.",
  unteraufgaben: [
    { titel: "Ersatzgerät aussuchen", erledigt: true },
    { titel: "Termin abstimmen", erledigt: false },
  ],
  offenePunkte: ["Wer bezahlt das Gerät?"],
};
const UNDO: MergeUndo = {
  target: {
    title: target.title,
    description: target.description,
    subtasks: [{ title: "Ersatzgerät aussuchen", done: true, minutes: null }],
    assigneeIds: [],
    labelIds: [],
    dueDate: null,
    dueAt: null,
    priority: "NONE",
  },
  source: { done: false, doneAt: null, archivedAt: null },
  commentIds: [ID(4)],
};
const streamed = (result: object) =>
  [
    { type: "delta", text: JSON.stringify(result).slice(0, 25) },
    { type: "result", result, remainingToday: 29 },
  ]
    .map((event) => `${JSON.stringify(event)}\n`)
    .join("");
const board: BoardInfo = {
  columns: [{ id: ID(6), name: "Offen", position: 0, done: false }],
  tasks: [target, source, repeating],
};
const on: AiStatus = {
  available: true,
  blockedBy: null,
  remainingToday: 30,
  images: false,
  voice: false,
  webSearch: false,
};

function mergeApi(
  options: { ai?: AiStatus; task?: TaskDetails; comments?: CommentInfo[] } = {},
  extra: (call: MockCall) => { body?: unknown } | undefined = () => undefined,
) {
  const shown = options.task ?? target;
  return mockApi({
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      const merge = `/ai/tasks/${ID(7)}/merge/${ID(3)}`;
      if (call.method === "POST" && call.path === merge) return { text: streamed(PROPOSAL) };
      if (call.method === "POST" && call.path === `${merge}/apply`) {
        return {
          body: { task: { ...shown, title: (call.body as { title: string }).title }, undo: UNDO },
        };
      }
      if (call.method === "POST" && call.path === `${merge}/undo`) return { body: shown };
      if (call.method !== "GET") return undefined;
      if (call.path === `/tasks/${ID(7)}`) return { body: shown };
      if (call.path === `/tasks/${ID(3)}`) return { body: source };
      if (call.path === `/tasks/${ID(7)}/comments` && options.comments) {
        return { body: options.comments };
      }
      if (call.path === "/projects") return { body: [project] };
      if (call.path === `/projects/${ID(5)}`) return { body: project };
      if (call.path === `/projects/${ID(5)}/board`) return { body: board };
      if (call.path === `/projects/${ID(5)}/people`) return { body: [] };
      if (call.path.startsWith("/ai/status")) return { body: options.ai ?? on };
      return undefined;
    },
  });
}

type User = ReturnType<typeof userEvent.setup>;
const openMenu = async (user: User) => {
  await user.click(await screen.findByRole("button", { name: "Menü der Aufgabe" }));
  await screen.findByRole("menuitem", { name: "In den Papierkorb" });
};
const pick = async (user: User) => {
  await openMenu(user);
  await user.click(screen.getByRole("menuitem", { name: "Zusammenführen mit …" }));
  const picker = await screen.findByRole("dialog", { name: "Zusammenführen mit …" });
  await user.click(await within(picker).findByRole("button", { name: /^Termin für Router/ }));
  return screen.findByRole("dialog", { name: "Zusammenführen" });
};

describe("Zusammenführen from the menu of a task (K14)", () => {
  it("is offered only while the AI is on, to those who may change, and not for a repeating task", async () => {
    const user = userEvent.setup();
    mergeApi({ ai: { ...on, available: false, blockedBy: "OFF" } });
    const first = renderApp(`/tasks/${ID(7)}`);
    await openMenu(user);
    expect(screen.queryByRole("menuitem", { name: "Zusammenführen mit …" })).toBeNull();
    first.unmount();

    mergeApi({ task: { ...target, recurring: true } });
    const second = renderApp(`/tasks/${ID(7)}`);
    await openMenu(user);
    expect(screen.queryByRole("menuitem", { name: "Zusammenführen mit …" })).toBeNull();
    second.unmount();

    mergeApi({ task: { ...target, role: "READ" } });
    renderApp(`/tasks/${ID(7)}`);
    await screen.findAllByText("Router tauschen");
    const menu = screen.queryByRole("button", { name: "Menü der Aufgabe" });
    if (menu) await user.click(menu);
    expect(screen.queryByRole("menuitem", { name: "Zusammenführen mit …" })).toBeNull();
  });

  it("offers the other open tasks of the project, without the repeating one", async () => {
    const user = userEvent.setup();
    const { calls } = mergeApi();
    renderApp(`/tasks/${ID(7)}`);
    await openMenu(user);
    await user.click(screen.getByRole("menuitem", { name: "Zusammenführen mit …" }));
    const picker = await screen.findByRole("dialog", { name: "Zusammenführen mit …" });
    expect(within(picker).getByRole("searchbox", { name: "Aufgabe suchen" })).toHaveFocus();
    const list = within(picker).getByRole("list", { name: "Aufgaben zur Wahl" });
    await within(list).findByRole("button", { name: /^Termin für Router/ });
    expect(
      within(list)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Termin für RouterKunden-Onboarding"]);
    // Choosing is not sending yet: nothing went to the AI so far.
    expect(calls.some((call) => call.path.includes("/merge/"))).toBe(false);
  });

  it("shows both tasks and the proposal to edit, merges as edited and offers the way back", async () => {
    const user = userEvent.setup();
    const { calls } = mergeApi();
    renderApp(`/tasks/${ID(7)}`);
    const dialog = await pick(user);
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/tasks/${ID(7)}/merge/${ID(3)}`,
    });
    // Left: both tasks as they are.
    expect(await within(dialog).findByRole("region", { name: "Router tauschen" })).toBeVisible();
    expect(within(dialog).getByRole("region", { name: "Termin für Router" })).toBeVisible();
    expect(within(dialog).getByText("Kunde wünscht einen Termin am Morgen.")).toBeVisible();
    // Right: the proposal, with the open points at the end of the description.
    const title = await within(dialog).findByRole("textbox", { name: "Titel" });
    expect(title).toHaveValue("Router bei Zeller tauschen");
    expect(within(dialog).getByRole("textbox", { name: "Beschreibung" })).toHaveValue(
      "Der alte Router fällt oft aus. Termin am Morgen.\n\nOffene Punkte:\n- Wer bezahlt das Gerät?",
    );
    expect(within(dialog).getByRole("checkbox", { name: "Unteraufgabe 1 erledigt" })).toBeChecked();
    expect(calls.some((call) => call.path.endsWith("/apply"))).toBe(false);

    await user.clear(title);
    await user.type(title, "Router tauschen und Termin");
    await user.click(within(dialog).getByRole("checkbox", { name: "Unteraufgabe 2 erledigt" }));
    await user.click(within(dialog).getByRole("button", { name: "Zusammenführen" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/tasks/${ID(7)}/merge/${ID(3)}/apply`,
      body: {
        title: "Router tauschen und Termin",
        description:
          "Der alte Router fällt oft aus. Termin am Morgen.\n\nOffene Punkte:\n- Wer bezahlt das Gerät?",
        subtasks: [
          { title: "Ersatzgerät aussuchen", done: true },
          { title: "Termin abstimmen", done: true },
        ],
      },
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Zusammenführen" })).toBeNull();
    });
    const notices = document.querySelector<HTMLElement>("[data-notices]");
    if (!notices) throw new Error("no notices");
    expect(
      await within(notices).findByText("Zusammengeführt zu „Router tauschen und Termin“."),
    ).toBeVisible();
    await user.click(within(notices).getByRole("button", { name: "Rückgängig" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: `/ai/tasks/${ID(7)}/merge/${ID(3)}/undo`,
      body: UNDO,
    });
  });

  it("removes an item, locks the button without a title, and closes without a merge", async () => {
    const user = userEvent.setup();
    const { calls } = mergeApi();
    renderApp(`/tasks/${ID(7)}`);
    const dialog = await pick(user);
    await user.click(
      await within(dialog).findByRole("button", { name: "Unteraufgabe 2 entfernen" }),
    );
    expect(within(dialog).queryByRole("textbox", { name: "Unteraufgabe 2" })).toBeNull();
    await user.clear(within(dialog).getByRole("textbox", { name: "Titel" }));
    expect(within(dialog).getByRole("button", { name: "Zusammenführen" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Zusammenführen" })).toBeNull();
    });
    expect(calls.some((call) => call.path.endsWith("/apply"))).toBe(false);
    expect(screen.getByRole("button", { name: "Menü der Aufgabe" })).toHaveFocus();
  });

  it("says why the server refused, e.g. for two customers", async () => {
    const user = userEvent.setup();
    mergeApi({}, (call) =>
      call.method === "POST" && call.path.endsWith(`/merge/${ID(3)}`)
        ? {
            status: 409,
            body: { statusCode: 409, code: "MERGE_CUSTOMERS", message: "different customers" },
          }
        : undefined,
    );
    renderApp(`/tasks/${ID(7)}`);
    const dialog = await pick(user);
    expect(
      await within(dialog).findByText(
        "Die beiden Aufgaben gehören zu verschiedenen Kunden. Sie lassen sich nicht zusammenführen.",
      ),
    ).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Zusammenführen" })).toBeDisabled();
  });
});

describe("the comment of a merge", () => {
  it("links to the other task", async () => {
    mergeApi({
      comments: [
        {
          id: ID(4),
          taskId: ID(7),
          body: `Zusammengeführt mit „Termin für Router“ (/tasks/${ID(3)})`,
          author: anna,
          mentions: [],
          createdAt: "2026-11-29T09:00:00.000Z",
          editedAt: null,
          canEdit: true,
          canDelete: true,
        },
      ],
    });
    renderApp(`/tasks/${ID(7)}`);
    expect(await screen.findByRole("link", { name: `/tasks/${ID(3)}` })).toHaveAttribute(
      "href",
      `/tasks/${ID(3)}`,
    );
  });
});

describe("Nachschärfen at the proposal (K9)", () => {
  it("asks again about the proposal, and the new one takes the place of the edited one", async () => {
    const user = userEvent.setup();
    const { calls } = mergeApi();
    renderApp(`/tasks/${ID(7)}`);
    const dialog = await pick(user);
    const title = await within(dialog).findByRole("textbox", { name: "Titel" });
    await user.clear(title);
    await user.type(title, "Eigener Titel");
    await user.click(within(dialog).getByRole("button", { name: "Nachschärfen" }));
    await user.click(within(dialog).getByRole("button", { name: "Einfacher" }));
    expect(
      calls.filter((call) => call.path === `/ai/tasks/${ID(7)}/merge/${ID(3)}`).at(-1)?.body,
    ).toEqual({ refine: { wish: "Einfacher", previous: PROPOSAL } });
    await waitFor(() => {
      expect(within(dialog).getByRole("textbox", { name: "Titel" })).toHaveValue(
        "Router bei Zeller tauschen",
      );
    });
    expect(calls.some((call) => call.path.endsWith("/apply"))).toBe(false);
  });
});
