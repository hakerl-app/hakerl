import type {
  ButtonRunResult,
  ProjectButtonInfo,
  TaskDetails,
  TaskHistoryEntry,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18next from "i18next";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { historyLine, viaLine } from "./history-text";

// Buttons in the task (E4): the row below the details, a click, the short hint with
// "Rückgängig" (V58), and what was left out as an error at the buttons. What the steps do:
// apps/api/test/buttons.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000005${String(n).padStart(2, "0")}`;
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
  role: "EDIT",
  alsoIn: [],
};
const report: ProjectButtonInfo = {
  id: ID(11),
  projectId: ID(5),
  name: "Erledigt melden",
  steps: [{ kind: "CHECK_OFF" }, { kind: "SET_PRIORITY", priority: "HIGH" }],
};
const toReview: ProjectButtonInfo = {
  id: ID(12),
  projectId: ID(20),
  name: "Zur Prüfung",
  steps: [{ kind: "MOVE_TO_COLUMN", columnId: ID(21) }],
};
const undo = {
  projectId: ID(5),
  done: false,
  place: { columnId: ID(6), position: 0 },
  commentIds: [] as string[],
};

/** The short hint with "Rückgängig" a text stands in (V58). */
function hint(text: HTMLElement): HTMLElement {
  const notice = text.closest<HTMLElement>("[data-undo]");
  if (!notice) throw new Error("The text is not in the short hint");
  return notice;
}

function buttonsApi(
  start: Partial<TaskDetails> = {},
  answer: (button: string) => Omit<ButtonRunResult, "task"> = () => ({
    results: [
      { kind: "CHECK_OFF", skipped: null },
      { kind: "SET_PRIORITY", skipped: null },
    ],
    undo,
  }),
) {
  let stored: TaskDetails = { ...task, ...start };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET" && call.path === `/tasks/${ID(7)}`) return { body: stored };
      if (call.method === "GET" && call.path === `/projects/${ID(5)}/buttons`) {
        return { body: [report] };
      }
      if (call.method === "GET" && call.path === `/projects/${ID(20)}/buttons`) {
        return { body: [toReview] };
      }
      if (call.method === "POST" && call.path.startsWith(`/tasks/${ID(7)}/buttons/`)) {
        if (call.path.endsWith("/undo")) {
          stored = { ...stored, done: false, priority: "NONE" };
          return { body: stored };
        }
        const button = call.path.split("/")[4] ?? "";
        const result = answer(button);
        if (result.undo !== null) stored = { ...stored, done: true, priority: "HIGH" };
        return { body: { ...result, task: stored } };
      }
      return undefined;
    },
  });
}

describe("buttons in the task (E4)", () => {
  it("carries out the steps with one click, says so and takes them back", async () => {
    const user = userEvent.setup();
    const { calls } = buttonsApi();
    renderApp(`/tasks/${ID(7)}`);
    const row = within(await screen.findByRole("group", { name: "Buttons" }));
    await user.click(await row.findByRole("button", { name: "Erledigt melden" }));
    const notice = hint(await screen.findByText("„Erledigt melden“ ausgeführt."));
    expect(calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual([
      `/tasks/${ID(7)}/buttons/${report.id}/run`,
    ]);
    await user.click(within(notice).getByRole("button", { name: "Rückgängig" }));
    await waitFor(() => {
      expect(
        calls.filter((call) => call.method === "POST").map((call) => [call.path, call.body]),
      ).toEqual([
        [`/tasks/${ID(7)}/buttons/${report.id}/run`, undefined],
        [`/tasks/${ID(7)}/buttons/undo`, undo],
      ]);
    });
    // Nothing that stays: a run is a success, said in the short hint.
    expect(
      screen
        .queryAllByRole("alert")
        .map((element) => element.textContent.trim())
        .filter((text) => text !== ""),
    ).toEqual([]);
  });

  it("names the steps that were left out as an error at the buttons", async () => {
    const user = userEvent.setup();
    buttonsApi({}, () => ({
      results: [
        { kind: "CHECK_OFF", skipped: null },
        { kind: "SET_PRIORITY", skipped: null },
        { kind: "MOVE_TO_COLUMN", skipped: "COLUMN_GONE" },
      ],
      undo,
    }));
    renderApp(`/tasks/${ID(7)}`);
    const row = within(await screen.findByRole("group", { name: "Buttons" }));
    await user.click(await row.findByRole("button", { name: "Erledigt melden" }));
    const failure = await screen.findByText(/„Erledigt melden“: nicht alles ging\./);
    expect(failure).toHaveTextContent("In Spalte legen: Die Spalte gibt es nicht mehr.");
    expect(failure.closest("[role=alert]")).not.toBeNull();
    // The rest happened all the same, with its way back.
    expect(hint(await screen.findByText("„Erledigt melden“ ausgeführt."))).toBeVisible();
  });

  it("says when there was nothing to change, without a way back", async () => {
    const user = userEvent.setup();
    buttonsApi({}, () => ({
      results: [
        { kind: "CHECK_OFF", skipped: null },
        { kind: "SET_PRIORITY", skipped: null },
      ],
      undo: null,
    }));
    renderApp(`/tasks/${ID(7)}`);
    const row = within(await screen.findByRole("group", { name: "Buttons" }));
    await user.click(await row.findByRole("button", { name: "Erledigt melden" }));
    expect(await screen.findByText("Es gab nichts zu ändern.")).toBeVisible();
    expect(screen.queryByText("„Erledigt melden“ ausgeführt.")).toBeNull();
  });

  it("shows the buttons of a further project with its name, and none to readers", async () => {
    buttonsApi({ alsoIn: [{ id: ID(20), name: "Prüfung", color: null }] });
    const { unmount } = renderApp(`/tasks/${ID(7)}`);
    const row = within(await screen.findByRole("group", { name: "Buttons" }));
    expect(await row.findByRole("button", { name: "Zur Prüfung (Prüfung)" })).toBeVisible();
    expect(row.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Erledigt melden",
      "Zur Prüfung (Prüfung)",
    ]);
    unmount();

    buttonsApi({ role: "READ" });
    renderApp(`/tasks/${ID(7)}`);
    await screen.findByRole("heading", { name: "Router tauschen" });
    expect(screen.queryByRole("group", { name: "Buttons" })).toBeNull();
  });
});

describe("the history says when a button or a rule did it (E3, E4)", () => {
  const t = i18next.getFixedT("de");
  const entry = (via: TaskHistoryEntry["via"]): TaskHistoryEntry => ({
    id: ID(40),
    at: "2026-12-17T09:00:00.000Z",
    actor: anna,
    kind: "DONE",
    field: null,
    before: null,
    after: null,
    batch: false,
    via,
  });
  it("adds a second sentence with the name, or without when the reader does not see it", () => {
    expect(viaLine(entry(null), t)).toBeNull();
    expect(
      `${historyLine(entry({ kind: "BUTTON", name: "Erledigt melden" }), t, "de", "Europe/Vienna")} ${viaLine(entry({ kind: "BUTTON", name: "Erledigt melden" }), t) ?? ""}`,
    ).toBe("Anna Kern hat die Aufgabe erledigt. Über den Button „Erledigt melden“.");
    expect(viaLine(entry({ kind: "BUTTON", name: null }), t)).toBe("Über einen Button.");
  });

  it("names a rule (E3) the same way", () => {
    expect(viaLine(entry({ kind: "RULE", name: "Dringend nach oben" }), t)).toBe(
      "Über die Regel „Dringend nach oben“.",
    );
    expect(viaLine(entry({ kind: "RULE", name: null }), t)).toBe("Über eine Regel.");
  });

  it("says when a task came in by e-mail (F6)", () => {
    expect(viaLine(entry({ kind: "EMAIL", name: "" }), t)).toBe("Per E-Mail.");
    expect(viaLine(entry({ kind: "EMAIL", name: null }), t)).toBe("Per E-Mail.");
  });
});
