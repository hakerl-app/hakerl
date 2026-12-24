import type { BoardInfo, TaskSummary } from "@hakerl/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi } from "@/test/api-mock";

import type { Lanes } from "./lanes";
import { useMoveCard } from "./queries";

// Moving cards when several moves are on their way at once (review of phase 5).

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const projectId = ID(5);
const [open, work] = [ID(11), ID(12)];
const card = (n: number, title: string, columnId: string, position: number): TaskSummary => ({
  id: ID(n),
  projectId,
  columnId,
  title,
  done: false,
  position,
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
});
const board: BoardInfo = {
  columns: [
    { id: open, name: "Offen", position: 0, done: false },
    { id: work, name: "In Arbeit", position: 1, done: false },
  ],
  tasks: [card(21, "Alpha", open, 0), card(22, "Beta", open, 1), card(23, "Gamma", open, 2)],
};
const [alpha, beta, gamma] = [ID(21), ID(22), ID(23)];

function setup(answer: (call: MockCall) => { status?: number; body?: unknown } | undefined) {
  const { calls } = mockApi({
    delay: (call) => (call.method === "PATCH" ? 30 : 0),
    handler: (call) => (call.method === "PATCH" ? (answer(call) ?? { body: {} }) : undefined),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["board", projectId], board);
  const refresh = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useMoveCard(projectId, refresh), { wrapper });
  const shown = () => {
    const now = queryClient.getQueryData<BoardInfo>(["board", projectId]);
    return Object.fromEntries(
      (now?.columns ?? []).map((column) => [
        column.name,
        (now?.tasks ?? [])
          .filter((task) => task.columnId === column.id)
          .sort((a, b) => a.position - b.position)
          .map((task) => task.title),
      ]),
    );
  };
  return { calls, hook, refresh, shown, queryClient };
}
const refused = { status: 409, body: { statusCode: 409, code: "PROJECT_ARCHIVED" } };
const betaOver: Lanes = { [open]: [alpha, gamma], [work]: [beta] };
const gammaUp: Lanes = { [open]: [gamma, alpha], [work]: [beta] };

describe("two cards moved shortly after each other", () => {
  it("reports the first move when it is refused, also though a second one followed", async () => {
    const { calls, hook, refresh, shown } = setup((call) =>
      call.path === `/tasks/${beta}` ? refused : undefined,
    );
    act(() => {
      hook.result.current.move(beta, work, 0, betaOver);
      hook.result.current.move(gamma, open, 0, gammaUp);
    });
    // Both are shown at once.
    expect(shown()).toEqual({ Offen: ["Gamma", "Alpha"], "In Arbeit": ["Beta"] });

    await waitFor(() => {
      expect(hook.result.current.error).toMatchObject({ code: "PROJECT_ARCHIVED" });
    });
    expect(hook.result.current.failedTaskId).toBe(beta);
    // One after the other, in the order of the drops.
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH").map((call) => call.path)).toEqual([
        `/tasks/${beta}`,
        `/tasks/${gamma}`,
      ]);
    });
    // The board is asked again once, after the last move; the refusal stays reported.
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledTimes(1);
    });
    expect(hook.result.current.error).toMatchObject({ code: "PROJECT_ARCHIVED" });
  });

  it("asks for the board once, after the last of them", async () => {
    const { hook, refresh, shown } = setup(() => undefined);
    act(() => {
      hook.result.current.move(beta, work, 0, betaOver);
      hook.result.current.move(gamma, open, 0, gammaUp);
    });
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledTimes(1);
    });
    // Nothing in between took the second move off the screen.
    expect(shown()).toEqual({ Offen: ["Gamma", "Alpha"], "In Arbeit": ["Beta"] });
    expect(hook.result.current.error).toBeNull();
  });
});

describe("a single move that is refused", () => {
  it("puts the cards back at once and says so", async () => {
    const { hook, shown } = setup(() => refused);
    act(() => {
      hook.result.current.move(beta, work, 0, betaOver);
    });
    expect(shown()).toEqual({ Offen: ["Alpha", "Gamma"], "In Arbeit": ["Beta"] });
    await waitFor(() => {
      expect(hook.result.current.error).toMatchObject({ code: "PROJECT_ARCHIVED" });
    });
    expect(shown()).toEqual({ Offen: ["Alpha", "Beta", "Gamma"], "In Arbeit": [] });
    // The next move starts with a clean slate.
    act(() => {
      hook.result.current.move(gamma, open, 0, { [open]: [gamma, alpha, beta], [work]: [] });
    });
    expect(hook.result.current.error).toBeNull();
  });
});

describe("a card moved into the done column (review of phase 5b)", () => {
  it("renews what else knows the task: the views with their counters and the task itself", async () => {
    // The server checks the task off because of the column it went to (C11).
    const answered = { ...card(22, "Beta", work, 0), done: true };
    const { hook, queryClient } = setup(() => ({ body: answered }));
    // The sidebar shows counters and a task view holds the task: both are in the cache.
    queryClient.setQueryData(["views", "counts"], { planned: 5 });
    queryClient.setQueryData(["task", beta], card(22, "Beta", open, 1));
    expect(queryClient.getQueryState(["views", "counts"])?.isInvalidated).toBe(false);

    act(() => {
      hook.result.current.move(beta, work, 0, betaOver);
    });
    // The counters count open tasks only: they are asked again.
    await waitFor(() => {
      expect(queryClient.getQueryState(["views", "counts"])?.isInvalidated).toBe(true);
    });
    // The task as the server answered it: done, in its new column.
    expect(queryClient.getQueryData(["task", beta])).toMatchObject({ done: true, columnId: work });
  });

  it("leaves the cached task alone when the move is refused", async () => {
    const { hook, queryClient } = setup(() => refused);
    queryClient.setQueryData(["task", beta], card(22, "Beta", open, 1));
    act(() => {
      hook.result.current.move(beta, work, 0, betaOver);
    });
    await waitFor(() => {
      expect(hook.result.current.error).toMatchObject({ code: "PROJECT_ARCHIVED" });
    });
    expect(queryClient.getQueryData(["task", beta])).toMatchObject({ done: false, columnId: open });
  });
});
