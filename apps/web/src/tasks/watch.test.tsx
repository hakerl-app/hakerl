import type { TaskDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { UNDO_TIME } from "@/layout/undo-context";
import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Watching a task (D7): the eye in the top line of the task, the short hint after it (V58), and
// the line "Beobachtet von …" in the foot. Who is told what: apps/api/test/watchers.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${String(n)}`;
const person = (n: number, name: string) => ({ id: ID(n), name, initials: name.slice(0, 2) });
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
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
  role: "READ",
  watching: false,
  watchers: [],
};

/** The messages that stay on the page: alerts with a text (empty ones wait for a field). */
function alerts(): string[] {
  return screen
    .queryAllByRole("alert")
    .map((element) => element.textContent.trim())
    .filter((text) => text !== "");
}

/** The short hint with "Rückgängig" a text stands in (V58). */
function hint(text: HTMLElement): HTMLElement {
  const notice = text.closest<HTMLElement>("[data-undo]");
  if (!notice) throw new Error("The text is not in the short hint");
  return notice;
}

function watchApi(start: Partial<TaskDetails> = {}) {
  let stored: TaskDetails = { ...task, ...start };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.path === `/tasks/${ID(7)}/watch`) {
        const on = call.method === "PUT";
        const others = (stored.watchers ?? []).filter((entry) => entry.id !== anna.id);
        stored = { ...stored, watching: on, watchers: on ? [anna, ...others] : others };
        return { body: { watching: on, watchers: stored.watchers?.length ?? 0 } };
      }
      if (call.method === "GET" && call.path === `/tasks/${ID(7)}`) return { body: stored };
      if (call.method === "GET" && call.path === `/projects/${ID(5)}/board`) {
        return { body: { columns: [], tasks: [] } };
      }
      return undefined;
    },
  });
}

describe("watching a task (D7)", () => {
  it("is a toggle in the top line, also for readers, with a hint after it", async () => {
    const user = userEvent.setup();
    const { calls } = watchApi();
    renderApp(`/tasks/${ID(7)}`);
    const eye = await screen.findByRole("button", { name: "Beobachten: Router tauschen" });
    expect(eye).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText(/^Beobachtet von/)).toBeNull();

    await user.click(eye);
    const on = await screen.findByRole("button", {
      name: "Nicht mehr beobachten: Router tauschen",
    });
    expect(on).toHaveAttribute("aria-pressed", "true");
    // The short hint below, never a message that stays (V58).
    expect(hint(await screen.findByText("Du beobachtest die Aufgabe."))).toBeVisible();
    expect(alerts()).toEqual([]);
    expect(await screen.findByText("Beobachtet von Anna Kern")).toBeVisible();

    await user.click(on);
    expect(hint(await screen.findByText("Du beobachtest die Aufgabe nicht mehr."))).toBeVisible();
    expect(alerts()).toEqual([]);
    await waitFor(() => {
      expect(screen.queryByText(/^Beobachtet von/)).toBeNull();
    });
    expect(calls.filter((call) => call.path.endsWith("/watch")).map((call) => call.method)).toEqual(
      ["PUT", "DELETE"],
    );
  });

  it("says so in the short hint, which goes by itself, and takes it back (V58)", async () => {
    const user = userEvent.setup();
    const { calls } = watchApi();
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("button", { name: "Beobachten: Router tauschen" }));
    const first = hint(await screen.findByText("Du beobachtest die Aufgabe."));
    // "Rückgängig" switches back.
    await user.click(within(first).getByRole("button", { name: "Rückgängig" }));
    expect(
      await screen.findByRole("button", { name: "Beobachten: Router tauschen" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(calls.filter((call) => call.path.endsWith("/watch")).map((call) => call.method)).toEqual(
      ["PUT", "DELETE"],
    );
    // Untouched, the hint goes after five seconds; nothing stays on the page.
    await user.click(screen.getByRole("button", { name: "Beobachten: Router tauschen" }));
    await screen.findByText("Du beobachtest die Aufgabe.");
    await user.unhover(screen.getByText("Du beobachtest die Aufgabe."));
    await waitFor(
      () => {
        expect(screen.queryByText("Du beobachtest die Aufgabe.")).toBeNull();
      },
      { timeout: UNDO_TIME + 2000 },
    );
    expect(alerts()).toEqual([]);
  }, 15_000);

  it("shows a failure as a message that stays", async () => {
    const user = userEvent.setup();
    mockApi({
      handler: (call: MockCall) => {
        if (call.path === `/tasks/${ID(7)}/watch`) {
          return { status: 500, body: { code: "INTERNAL", message: "kaputt" } };
        }
        if (call.method === "GET" && call.path === `/tasks/${ID(7)}`) return { body: task };
        if (call.method === "GET" && call.path === `/projects/${ID(5)}/board`) {
          return { body: { columns: [], tasks: [] } };
        }
        return undefined;
      },
    });
    renderApp(`/tasks/${ID(7)}`);
    await user.click(await screen.findByRole("button", { name: "Beobachten: Router tauschen" }));
    await waitFor(() => {
      expect(alerts()).toHaveLength(1);
    });
    expect(screen.queryByText("Du beobachtest die Aufgabe.")).toBeNull();
  });

  it("names three watchers and counts the others", async () => {
    watchApi({
      watchers: [
        person(1, "Anna Kern"),
        person(2, "Lena Berg"),
        person(3, "Max Steiner"),
        person(4, "Sara Vogel"),
        person(5, "Tom Huber"),
      ],
    });
    renderApp(`/tasks/${ID(7)}`);
    expect(
      await screen.findByText("Beobachtet von Anna Kern, Lena Berg, Max Steiner und 2 weiteren"),
    ).toBeVisible();
  });
});
