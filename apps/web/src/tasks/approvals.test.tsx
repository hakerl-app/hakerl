import type { ApprovalInfo, TaskDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// Approvals (D13) in the task view and in "Mein Tag". Who may ask and decide is tested in
// apps/api/test/approvals.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(8), name: "Max Steiner", initials: "MS" };

const task: TaskDetails = {
  id: ID(7),
  projectId: ID(5),
  columnId: ID(6),
  title: "Angebot",
  description: "",
  done: false,
  doneAt: null,
  position: 0,
  dueDate: "2099-12-15",
  dueAt: null,
  startDate: null,
  deadline: null,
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
  creator: { id: TEST_USER.id, name: "Anna Kern", initials: "AK" },
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: "Website",
  role: "OWNER",
};

const request = (extra: Partial<ApprovalInfo> = {}): ApprovalInfo => ({
  id: ID(9),
  state: "PENDING",
  askedBy: anna,
  decider: max,
  question: "Passt der Preis?",
  askedAt: "2026-11-25T09:00:00.000Z",
  closedAt: null,
  remark: "",
  canDecide: false,
  canWithdraw: true,
  ...extra,
});

function startApi(
  stored: ApprovalInfo[],
  answer: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
  role: TaskDetails["role"] = "OWNER",
) {
  return mockApi({
    handler: (call) => {
      const own = answer(call);
      if (own) return own;
      if (call.path === `/tasks/${task.id}`) return { body: { ...task, role } };
      if (call.path === `/tasks/${task.id}/approvals`) return { body: stored };
      if (call.path === `/projects/${task.projectId}/people`) return { body: [anna, max] };
      if (call.path === `/projects/${task.projectId}/board`) {
        return { body: { columns: [], tasks: [] } };
      }
      return undefined;
    },
  });
}

describe("approvals in the task view (D13)", () => {
  it("asks one other person, then shows who it waits for and takes the focus there", async () => {
    const user = userEvent.setup();
    const api = startApi([], (call) =>
      call.method === "POST" ? { status: 201, body: [request()] } : undefined,
    );
    renderApp(`/tasks/${task.id}`);
    await user.click(await screen.findByRole("button", { name: "Um Freigabe bitten" }));
    await user.click(screen.getByRole("button", { name: "Bitte senden" }));
    expect(screen.getByText("Wähle, wer entscheiden soll.")).toBeVisible();
    await choose(user, screen.getByRole("combobox", { name: "Wer entscheidet?" }), "Max Steiner");
    await user.type(
      screen.getByRole("textbox", { name: "Was soll entschieden werden? (optional)" }),
      " Passt der Preis? ",
    );
    await user.click(screen.getByRole("button", { name: "Bitte senden" }));
    const open = await screen.findByRole("region", {
      name: "Wartet auf die Freigabe von Max Steiner",
    });
    expect(api.calls.find((call) => call.method === "POST")).toMatchObject({
      path: `/tasks/${task.id}/approvals`,
      body: { deciderId: max.id, question: "Passt der Preis?" },
    });
    await waitFor(() => {
      expect(open).toHaveFocus();
    });
    expect(within(open).queryByRole("button", { name: "Genehmigen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Um Freigabe bitten" })).toBeNull();
  });

  it("lets the person who was asked decide; a no needs its reason", async () => {
    const user = userEvent.setup();
    const mine = request({ askedBy: max, decider: anna, canDecide: true, canWithdraw: false });
    const api = startApi(
      [mine],
      (call) =>
        call.method === "POST"
          ? {
              body: [
                {
                  ...mine,
                  state: "REFUSED",
                  remark: "Zu teuer",
                  closedAt: "2026-11-26T09:00:00.000Z",
                  canDecide: false,
                },
              ],
            }
          : undefined,
      "READ",
    );
    renderApp(`/tasks/${task.id}`);
    const open = await screen.findByRole("region", { name: "Deine Freigabe ist gefragt" });
    expect(within(open).getByText("Passt der Preis?")).toBeVisible();
    await user.click(within(open).getByRole("button", { name: "Ablehnen" }));
    const remark = within(open).getByRole("textbox", { name: /^Anmerkung/ });
    expect(remark).toHaveFocus();
    expect(remark).toHaveAccessibleDescription("Schreib dazu, warum du ablehnst.");
    expect(api.calls.some((call) => call.method === "POST")).toBe(false);
    await user.type(remark, "Zu teuer");
    await user.click(within(open).getByRole("button", { name: "Ablehnen" }));
    const section = await screen.findByRole("region", { name: "Freigabe" });
    expect(within(section).getByText("Abgelehnt")).toBeVisible();
    expect(within(section).getByText("Anmerkung: Zu teuer")).toBeVisible();
    expect(api.calls.find((call) => call.method === "POST")).toMatchObject({
      path: `/approvals/${mine.id}/decision`,
      body: { decision: "REFUSED", remark: "Zu teuer" },
    });
    // A reader does not ask.
    expect(screen.queryByRole("button", { name: "Um Freigabe bitten" })).toBeNull();
  });

  it("says that somebody was faster, and shows how it stands", async () => {
    const user = userEvent.setup();
    let stored = [request()];
    startApi(stored, (call) => {
      if (call.method === "POST") {
        stored = [request({ state: "GRANTED", closedAt: "2026-11-26T09:00:00.000Z" })];
        return { status: 409, body: { statusCode: 409, code: "APPROVAL_CLOSED", message: "" } };
      }
      return call.path === `/tasks/${task.id}/approvals` ? { body: stored } : undefined;
    });
    renderApp(`/tasks/${task.id}`);
    await user.click(await screen.findByRole("button", { name: "Bitte zurückziehen" }));
    expect(await screen.findByText("Genehmigt")).toBeVisible();
    expect(screen.getByText(/Darüber wurde schon entschieden/)).toBeVisible();
  });

  it("shows nothing to readers of a task without a request", async () => {
    startApi([], undefined, "READ");
    renderApp(`/tasks/${task.id}`);
    expect(await screen.findByRole("region", { name: "Kommentare" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Freigabe" })).toBeNull();
  });
});

describe("approvals in „Mein Tag“ (D13)", () => {
  it("lists what waits for the user, above the day, with the way to the task", async () => {
    mockApi({
      handler: (call) => {
        if (call.path === "/my-day") {
          return { body: { day: "2026-11-25", tasks: [], suggestions: [], schedule: [] } };
        }
        if (call.path !== "/approvals/waiting") return undefined;
        return {
          body: [
            {
              id: ID(9),
              taskId: task.id,
              title: "Angebot",
              askedBy: null,
              question: "Passt der Preis?",
              askedAt: "2026-11-25T09:00:00.000Z",
            },
          ],
        };
      },
    });
    renderApp("/my-day");
    const section = await screen.findByRole("region", { name: /Wartet auf deine Freigabe/ });
    const link = within(section).getByRole("link", { name: /Angebot/ });
    expect(link).toHaveTextContent("Gefragt von Gelöschtes Konto · Passt der Preis?");
    expect(link).toHaveAttribute("href", `/tasks/${task.id}`);
  });
});
