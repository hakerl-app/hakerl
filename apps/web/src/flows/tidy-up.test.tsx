import type { BoardInfo, TaskSummary, ViewTask } from "@hakerl/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_INBOX, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// B11: "„Meine Aufgaben“ aufräumen" sorts one task after the other with keys, swipes and buttons.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const summary = (id: string, title: string, more: Partial<TaskSummary> = {}): TaskSummary => ({
  id,
  projectId: TEST_INBOX.id,
  columnId: ID(9),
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
  ...more,
});
const inboxBoard: BoardInfo = {
  columns: [{ id: ID(9), name: "Aufgaben", position: 0, done: false }],
  tasks: [
    summary(ID(1), "Router tauschen", { position: 0 }),
    summary(ID(2), "Angebot schreiben", { position: 1 }),
    summary(ID(3), "Zugang anlegen", { position: 2 }),
    summary(ID(4), "Schon erledigt", { position: 3, done: true }),
  ],
};

function tidyApi(
  me = TEST_USER,
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  return mockApi({
    me,
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      if (call.method === "GET" && call.path === `/projects/${TEST_INBOX.id}/board`) {
        return { body: inboxBoard };
      }
      if (call.method === "GET" && call.path.startsWith("/tasks/")) {
        const task = inboxBoard.tasks.find((one) => call.path === `/tasks/${one.id}`);
        return task ? { body: { ...task, description: `Notiz zu ${task.title}` } } : undefined;
      }
      if (call.method === "DELETE" && call.path.startsWith("/tasks/")) return { body: undefined };
      if (call.path.startsWith("/my-day"))
        return { body: { day: "2026-11-27", tasks: [], suggestions: [], schedule: [] } };
      if (call.method === "PATCH" || call.method === "POST") {
        const task = inboxBoard.tasks.find((one) => call.path.startsWith(`/tasks/${one.id}`));
        return { body: { ...task, ...(call.body as object) } };
      }
      return undefined;
    },
  });
}

type User = ReturnType<typeof userEvent.setup>;

async function openTidyUp(user: User) {
  await user.click(await screen.findByRole("button", { name: "Aufräumen" }));
  const layer = await screen.findByRole("dialog", { name: "„Meine Aufgaben“ aufräumen" });
  const card = await within(layer).findByRole("article", { name: "Aufgabe Router tauschen" });
  await waitFor(() => {
    expect(card).toHaveFocus();
  });
  return layer;
}

const shown = (layer: HTMLElement) =>
  within(layer).queryByRole("article")?.getAttribute("aria-label") ?? null;

afterEach(() => {
  vi.useRealTimers();
});

describe("Eingang aufräumen (B11)", () => {
  it("shows one open task after the other, large, with how many are still to come", async () => {
    const user = userEvent.setup();
    tidyApi();
    renderApp("/inbox");
    const layer = await openTidyUp(user);
    expect(within(layer).getByText("Noch 3 Aufgaben")).toBeInTheDocument();
    expect(within(layer).getByRole("heading", { level: 2, name: "Router tauschen" })).toBeVisible();
    expect(await within(layer).findByText("Notiz zu Router tauschen")).toBeInTheDocument();
    expect(within(layer).getByText("Noch nicht eingeplant")).toBeInTheDocument();
    // Four buttons with word and arrow, all secondary.
    expect(
      within(layer)
        .getAllByRole("button")
        .map((button) => button.textContent)
        .filter((text) => text !== ""),
    ).toEqual(["Papierkorb", "Morgen", "Priorität hoch", "Mein Tag"]);
  });

  it("sorts with the arrow keys: trash, tomorrow, Mein Tag; up keeps the card", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T10:00:00+01:00"));
    const user = userEvent.setup();
    const { calls } = tidyApi();
    renderApp("/inbox");
    const layer = await openTidyUp(user);

    // ↑: priority "Hoch", the card stays and its button is off.
    await user.keyboard("{ArrowUp}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(1)}`,
      body: { priority: "HIGH" },
    });
    expect(shown(layer)).toBe("Aufgabe Router tauschen");
    expect(within(layer).getByRole("button", { name: "Priorität hoch" })).toBeDisabled();
    expect(within(layer).getByText("Hoch")).toBeInTheDocument();

    // ←: into the trash; the next one comes.
    await user.keyboard("{ArrowLeft}");
    expect(calls).toContainEqual({ method: "DELETE", path: `/tasks/${ID(1)}`, body: undefined });
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Angebot schreiben");
    });
    expect(within(layer).getByText("Noch 2 Aufgaben")).toBeInTheDocument();

    // ↓: due tomorrow.
    await user.keyboard("{ArrowDown}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(2)}`,
      body: { due: { date: "2026-11-28", time: null } },
    });
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Zugang anlegen");
    });
    expect(within(layer).getByText("Letzte Aufgabe")).toBeInTheDocument();

    // →: into "Mein Tag". Then the end, with the number of sorted tasks.
    await user.keyboard("{ArrowRight}");
    expect(calls).toContainEqual({ method: "POST", path: "/my-day", body: { taskId: ID(3) } });
    expect(
      await within(layer).findByRole("heading", { name: "3 Aufgaben eingeordnet" }),
    ).toBeInTheDocument();
    expect(within(layer).getByText("Alles ist eingeordnet.")).toBeInTheDocument();
    expect(within(layer).getByText("Fertig")).toBeInTheDocument();
  });

  it("does the same with the buttons, skips with the space bar and says what was skipped", async () => {
    const user = userEvent.setup();
    const { calls } = tidyApi();
    renderApp("/inbox");
    const layer = await openTidyUp(user);
    await user.keyboard(" ");
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Angebot schreiben");
    });
    await user.click(within(layer).getByRole("button", { name: "Mein Tag" }));
    expect(calls).toContainEqual({ method: "POST", path: "/my-day", body: { taskId: ID(2) } });
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Zugang anlegen");
    });
    await user.click(within(layer).getByRole("button", { name: "Papierkorb" }));
    expect(calls).toContainEqual({ method: "DELETE", path: `/tasks/${ID(3)}`, body: undefined });
    expect(
      await within(layer).findByRole("heading", { name: "2 Aufgaben eingeordnet" }),
    ).toBeInTheDocument();
    expect(
      within(layer).getByText("Eine Aufgabe ist übersprungen und bleibt, wie sie war."),
    ).toBeInTheDocument();
    // Nothing happened to the skipped one.
    expect(calls.filter((call) => call.path.includes(ID(1)) && call.method !== "GET")).toEqual([]);
  });

  it("takes the last step back with Ctrl+Z: the card stands there again", async () => {
    const user = userEvent.setup();
    const { calls } = tidyApi();
    renderApp("/inbox");
    const layer = await openTidyUp(user);
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Angebot schreiben");
    });
    expect(await screen.findByText("„Router tauschen“ liegt im Papierkorb.")).toBeInTheDocument();
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/tasks/${ID(1)}/restore`,
        body: undefined,
      });
    });
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Router tauschen");
    });
    expect(within(layer).getByText("Noch 3 Aufgaben")).toBeInTheDocument();
  });

  it("brings back only the card the server refused, and counts nothing for it", async () => {
    const user = userEvent.setup();
    tidyApi(TEST_USER, (call) =>
      call.method === "DELETE" && call.path === `/tasks/${ID(1)}`
        ? { status: 403, body: { statusCode: 403, code: "FORBIDDEN" } }
        : undefined,
    );
    renderApp("/inbox");
    const layer = await openTidyUp(user);
    await user.keyboard("{ArrowLeft}");
    expect(await screen.findByText(/^„Router tauschen“ ließ sich nicht einordnen/)).toBeVisible();
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Router tauschen");
    });
    expect(within(layer).getByText("Noch 3 Aufgaben")).toBeInTheDocument();
  });

  it("after skips, „Rückgängig“ brings back the sorted card only, and counts stay right", async () => {
    const user = userEvent.setup();
    tidyApi();
    renderApp("/inbox");
    const layer = await openTidyUp(user);
    await user.keyboard("{ArrowRight}");
    await user.keyboard(" ");
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Zugang anlegen");
    });
    // The notice of "Mein Tag" still stands: Ctrl+Z takes that step back.
    await screen.findByText("„Router tauschen“ ist in Mein Tag.");
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Router tauschen");
    });
    expect(within(layer).getByText("Noch 2 Aufgaben")).toBeInTheDocument();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Zugang anlegen");
    });
    await user.keyboard("{ArrowRight}");
    expect(
      await within(layer).findByRole("heading", { name: "2 Aufgaben eingeordnet" }),
    ).toBeVisible();
    expect(
      within(layer).getByText("Eine Aufgabe ist übersprungen und bleibt, wie sie war."),
    ).toBeInTheDocument();
  });

  it("leaves a task that is in „Mein Tag“ already where it is, also after „Rückgängig“", async () => {
    const user = userEvent.setup();
    const { calls } = tidyApi(TEST_USER, (call) =>
      call.method === "GET" && call.path === "/my-day"
        ? {
            body: {
              day: "2026-11-27",
              tasks: [inboxBoard.tasks[0]],
              suggestions: [],
              schedule: [],
            },
          }
        : undefined,
    );
    renderApp("/inbox");
    await openTidyUp(user);
    await user.keyboard("{ArrowRight}");
    await screen.findByText("„Router tauschen“ ist in Mein Tag.");
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => {
      expect(screen.queryByText("„Router tauschen“ ist in Mein Tag.")).not.toBeInTheDocument();
    });
    expect(
      calls.filter((call) => call.path.startsWith("/my-day") && call.method !== "GET"),
    ).toEqual([]);
  });

  it("does not sort card after card while a key is held down", async () => {
    const user = userEvent.setup();
    const { calls } = tidyApi();
    renderApp("/inbox");
    const layer = await openTidyUp(user);
    const card = within(layer).getByRole("article", { name: "Aufgabe Router tauschen" });
    fireEvent.keyDown(card, { key: "ArrowLeft" });
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Angebot schreiben");
    });
    const next = within(layer).getByRole("article", { name: "Aufgabe Angebot schreiben" });
    fireEvent.keyDown(next, { key: "ArrowLeft", repeat: true });
    fireEvent.keyDown(next, { key: "ArrowLeft", repeat: true });
    expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
    expect(shown(layer)).toBe("Aufgabe Angebot schreiben");
  });

  it("opens the task with Enter, and closes with Escape back to the button", async () => {
    const user = userEvent.setup();
    tidyApi();
    const { router } = renderApp("/inbox");
    await openTidyUp(user);
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "„Meine Aufgaben“ aufräumen" }),
      ).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Aufräumen" })).toHaveFocus();
    });

    await openTidyUp(user);
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/tasks/${ID(1)}`);
    });
    expect(router.state.location.state).toMatchObject({ background: { pathname: "/inbox" } });
    expect(
      screen.queryByRole("dialog", { name: "„Meine Aufgaben“ aufräumen" }),
    ).not.toBeInTheDocument();
  });

  it("sorts with a swipe too, and a tap opens the task", async () => {
    const user = userEvent.setup();
    const { calls } = tidyApi();
    const { router } = renderApp("/inbox");
    const layer = await openTidyUp(user);
    const card = within(layer).getByRole("article", { name: "Aufgabe Router tauschen" });
    fireEvent.pointerDown(card, { button: 0, clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(card, { clientX: 300, clientY: 210, pointerId: 1 });
    // While pulled, the card says where it goes.
    expect(within(card).getByText("Mein Tag")).toBeInTheDocument();
    fireEvent.pointerUp(card, { clientX: 300, clientY: 210, pointerId: 1 });
    await waitFor(() => {
      expect(calls).toContainEqual({ method: "POST", path: "/my-day", body: { taskId: ID(1) } });
    });
    await waitFor(() => {
      expect(shown(layer)).toBe("Aufgabe Angebot schreiben");
    });
    // Not far enough: back to its place, nothing happens.
    const next = within(layer).getByRole("article", { name: "Aufgabe Angebot schreiben" });
    fireEvent.pointerDown(next, { button: 0, clientX: 200, clientY: 200, pointerId: 2 });
    fireEvent.pointerMove(next, { clientX: 240, clientY: 200, pointerId: 2 });
    fireEvent.pointerUp(next, { clientX: 240, clientY: 200, pointerId: 2 });
    expect(next.style.transform).toBe("");
    expect(shown(layer)).toBe("Aufgabe Angebot schreiben");
    // A tap opens it.
    fireEvent.pointerDown(next, { button: 0, clientX: 200, clientY: 200, pointerId: 3 });
    fireEvent.pointerUp(next, { clientX: 200, clientY: 200, pointerId: 3 });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/tasks/${ID(2)}`);
    });
  });

  it("lets the card fly with effects, and changes it without a flight when they are off", async () => {
    const animate = vi.fn((keyframes: Keyframe[]) => {
      const animation = { keyframes, onfinish: null as (() => void) | null, oncancel: null };
      queueMicrotask(() => animation.onfinish?.());
      return animation as unknown as Animation;
    });
    // jsdom has no animations of its own: the stand-in ends each one at once.
    Object.defineProperty(HTMLElement.prototype, "animate", {
      value: animate,
      configurable: true,
      writable: true,
    });
    try {
      const user = userEvent.setup();
      tidyApi();
      const first = renderApp("/inbox");
      const layer = await openTidyUp(user);
      await user.keyboard("{ArrowLeft}");
      await waitFor(() => {
        expect(shown(layer)).toBe("Aufgabe Angebot schreiben");
      });
      expect(animate.mock.calls.map(([frames]) => frames.at(-1)?.["transform"])).toContain(
        "translate(-130%, 0) rotate(-14deg)",
      );
      first.unmount();

      animate.mockClear();
      tidyApi({ ...TEST_USER, effectsEnabled: false });
      renderApp("/inbox");
      const calm = await openTidyUp(user);
      await user.keyboard("{ArrowLeft}");
      await waitFor(() => {
        expect(shown(calm)).toBe("Aufgabe Angebot schreiben");
      });
      expect(animate).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "animate");
    }
  });
});

describe("Überfällig aufräumen (B11)", () => {
  const view = (id: string, title: string, role: ViewTask["role"]): ViewTask => ({
    ...summary(id, title, {
      projectId: ID(8),
      dueDate: "2026-11-20",
      assignees: [{ id: TEST_USER.id, name: TEST_USER.name, initials: TEST_USER.initials }],
    }),
    projectName: "Kunden-Onboarding",
    role,
  });
  const overdue = [view(ID(5), "Nur zum Lesen", "READ"), view(ID(6), "Fremde Aufgabe", "EDIT")];
  // The second is overdue but assigned to somebody else: it is not part of the flow.
  overdue[1] = {
    ...overdue[1],
    assignees: [{ id: ID(7), name: "Max Steiner", initials: "MS" }],
  } as ViewTask;

  it("goes through the overdue tasks assigned to the user, without the trash for a reader", async () => {
    const user = userEvent.setup();
    const { calls } = tidyApi(TEST_USER, (call) =>
      call.method === "GET" && call.path === "/views/overdue" ? { body: overdue } : undefined,
    );
    renderApp("/planned?zeige=overdue");
    await user.click(await screen.findByRole("button", { name: "Aufräumen" }));
    const layer = await screen.findByRole("dialog", { name: "Überfällig aufräumen" });
    expect(within(layer).getByText("Letzte Aufgabe")).toBeInTheDocument();
    await within(layer).findByRole("article", { name: "Aufgabe Nur zum Lesen" });
    // A reader may only plan it for today.
    expect(within(layer).queryByRole("button", { name: "Papierkorb" })).not.toBeInTheDocument();
    expect(within(layer).queryByRole("button", { name: "Morgen" })).not.toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await act(async () => {
      await user.keyboard("{ArrowRight}");
    });
    expect(calls).toContainEqual({ method: "POST", path: "/my-day", body: { taskId: ID(5) } });
  });
});
