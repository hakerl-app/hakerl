import type { BoardInfo, ProjectDetails, TaskSummary } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { confettiCount } from "./confetti";
import { NO_STREAK, STREAK_GAP, streakAfterDone, streakAfterUndo, streakAt } from "./streak";

// J6: the streak of done tasks, the confetti and the pulse at the edge of a card.

const MINUTE = 60 * 1000;

describe("the streak (J6)", () => {
  it("goes on while tasks are done at most five minutes apart, and starts anew after", () => {
    const first = streakAfterDone(NO_STREAK, 0);
    expect(first).toEqual({ count: 1, last: 0 });
    const second = streakAfterDone(first, 5 * MINUTE);
    expect(second.count).toBe(2);
    const third = streakAfterDone(second, 5 * MINUTE + STREAK_GAP);
    expect(third.count).toBe(3);
    // One millisecond more than five minutes: a new streak.
    expect(streakAfterDone(third, third.last + STREAK_GAP + 1)).toEqual({
      count: 1,
      last: third.last + STREAK_GAP + 1,
    });
  });

  it("counts one back on undo, down to none", () => {
    const two = streakAfterDone(streakAfterDone(NO_STREAK, 0), MINUTE);
    expect(streakAfterUndo(two)).toEqual({ count: 1, last: MINUTE });
    expect(streakAfterUndo(streakAfterUndo(two))).toBe(NO_STREAK);
    expect(streakAfterUndo(NO_STREAK)).toBe(NO_STREAK);
  });

  it("ends five minutes after the last done task", () => {
    const two = streakAfterDone(streakAfterDone(NO_STREAK, 0), MINUTE);
    expect(streakAt(two, MINUTE + STREAK_GAP)).toBe(two);
    expect(streakAt(two, MINUTE + STREAK_GAP + 1)).toBe(NO_STREAK);
  });
});

describe("the confetti (J6)", () => {
  it("flies 12 pieces for none and low, 24 for medium and 48 for high", () => {
    expect(confettiCount("NONE")).toBe(12);
    expect(confettiCount("LOW")).toBe(12);
    expect(confettiCount("MEDIUM")).toBe(24);
    expect(confettiCount("HIGH")).toBe(48);
  });
});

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
const card = (id: string, title: string, more: Partial<TaskSummary> = {}): TaskSummary => ({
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
  ...more,
});
const board: BoardInfo = {
  // Two columns: a project with several columns opens as a board.
  columns: [
    { id: ID(6), name: "Offen", position: 0, done: false },
    { id: ID(7), name: "Erledigt", position: 1, done: true },
  ],
  tasks: [
    card(ID(1), "Router tauschen", { position: 0, priority: "HIGH" }),
    card(ID(2), "Angebot schreiben", { position: 1, dueDate: "2020-01-02" }),
    card(ID(3), "Zugang anlegen", { position: 2 }),
  ],
};

function boardApi(me = TEST_USER) {
  return mockApi({
    me,
    handler: (call) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [project] };
        if (call.path === `/projects/${ID(5)}`) return { body: project };
        if (call.path === `/projects/${ID(5)}/board`) return { body: board };
        return undefined;
      }
      const id = call.path.split("/").at(-1);
      const task = board.tasks.find((one) => one.id === id);
      return { body: { ...task, ...(call.body as object) } };
    },
  });
}

/** The counter next to the title of the page. */
const counter = () => document.querySelector("[data-streak]");

describe("the streak in the header (J6)", () => {
  it("shows „2 × Hakerl“ from the second done task, and counts back on „Rückgängig“", async () => {
    const user = userEvent.setup();
    boardApi();
    renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("checkbox", { name: "Erledigt: Router tauschen" }));
    // One done task is no streak yet.
    expect(counter()).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Erledigt: Angebot schreiben" }));
    await waitFor(() => {
      expect(counter()).toHaveTextContent("2 × Hakerl");
    });
    await user.click(screen.getByRole("checkbox", { name: "Erledigt: Zugang anlegen" }));
    await waitFor(() => {
      expect(counter()).toHaveTextContent("3 × Hakerl");
    });
    // A screen reader hears each step once, from a region of its own.
    expect(
      [...document.querySelectorAll('[aria-live="polite"]')].some(
        (region) => region.textContent === "3 × Hakerl",
      ),
    ).toBe(true);
    // The counter itself is read nowhere else.
    expect(counter()).toHaveAttribute("aria-hidden", "true");

    const notice = await waitFor(() => {
      const box = document.querySelector<HTMLElement>("[data-undo]");
      if (!box) throw new Error("no notice");
      return box;
    });
    await user.click(within(notice).getByRole("button", { name: "Rückgängig" }));
    await waitFor(() => {
      expect(counter()).toHaveTextContent("2 × Hakerl");
    });
  });

  it("has no streak and no pulse without „Bewegung und Effekte“", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi({ ...TEST_USER, effectsEnabled: false });
    renderApp(`/projects/${ID(5)}`);
    await user.click(await screen.findByRole("checkbox", { name: "Erledigt: Router tauschen" }));
    await user.click(screen.getByRole("checkbox", { name: "Erledigt: Angebot schreiben" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: `/tasks/${ID(2)}`,
        body: { done: true },
      });
    });
    expect(counter()).toBeNull();
    expect(document.querySelector("[data-pulse]")).toBeNull();
  });
});

describe("the pulse at the edge of a card (J6)", () => {
  it("beats in the colour of danger when overdue, in the accent when high, else not", async () => {
    boardApi();
    renderApp(`/projects/${ID(5)}`);
    await screen.findByRole("checkbox", { name: "Erledigt: Router tauschen" });
    const row = (id: string) => document.querySelector<HTMLElement>(`[data-task-row="${id}"]`);
    expect(row(ID(1))).toHaveAttribute("data-pulse", "accent");
    expect(row(ID(2))).toHaveAttribute("data-pulse", "danger");
    expect(row(ID(3))).not.toHaveAttribute("data-pulse");
    // All cards beat together: each starts at the same place of the beat of four seconds.
    expect(row(ID(1))?.style.getPropertyValue("--pulse-delay")).toMatch(/^-\d+ms$/);
  });
});
