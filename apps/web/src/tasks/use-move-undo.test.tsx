import type { BoardInfo, ProjectInfo, TaskDetails } from "@hakerl/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { UndoContext, type UndoOffer } from "@/layout/undo-context";
import { mockApi, TEST_USER } from "@/test/api-mock";

import { moveBack, type PlaceBefore } from "./queries";
import { useOfferMoveUndo } from "./use-move-undo";

// The way back after a move (V52), and when it is not offered (review of step 5).

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const me = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(90), name: "Max Bauer", initials: "MB" };
const project = (id: string, owner: typeof me, role: ProjectInfo["role"]): ProjectInfo => ({
  id,
  name: `Projekt ${id.slice(-2)}`,
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner,
  customer: null,
  role,
  archivedAt: null,
});
const mine = project(ID(1), me, "OWNER");
const hers = project(ID(2), max, "EDIT");
const before: PlaceBefore = {
  projectId: mine.id,
  columnId: ID(11),
  index: 1,
  position: 1,
  done: false,
  assigneeIds: [],
};
const moved = (changes: Partial<TaskDetails>) => ({ id: ID(30), ...changes }) as TaskDetails;

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["projects"], [mine, hers]);
  const offers: UndoOffer[] = [];
  const undo = { offer: (offer: UndoOffer) => offers.push(offer), take: () => null };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <UndoContext value={undo}>{children}</UndoContext>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => useOfferMoveUndo(), { wrapper });
  return { queryClient, offers, offer: result.current };
}

describe("the way back after a move (V52, review of step 5)", () => {
  it("is offered for a move in the project and for one into a project of the same owner", () => {
    const { offers, offer } = setup();
    offer("Beta", before, moved({ projectId: mine.id, columnId: ID(12), done: false }));
    expect(offers).toHaveLength(1);
  });

  it("is not offered after a move into a project of another owner, where only its owner may move it back", () => {
    const { offers, offer } = setup();
    offer("Beta", before, moved({ projectId: hers.id, role: "EDIT", columnId: ID(21) }));
    expect(offers).toHaveLength(0);
  });

  it("is not offered for a done card put into the done column: the way back would open it", () => {
    const { queryClient, offers, offer } = setup();
    const board: BoardInfo = {
      columns: [
        { id: ID(11), name: "Erledigt (alt)", position: 0, done: false },
        { id: ID(12), name: "Erledigt", position: 1, done: true },
      ],
      tasks: [],
    };
    queryClient.setQueryData(["board", mine.id], board);
    offer(
      "Beta",
      { ...before, done: true },
      moved({ projectId: mine.id, columnId: ID(12), done: true }),
    );
    expect(offers).toHaveLength(0);
  });

  it("refreshes the boards when the task is back in its project but not at its place", async () => {
    mockApi({
      handler: (call) =>
        call.method === "PATCH" && (call.body as { columnId?: string }).columnId
          ? { status: 400, body: { statusCode: 400, code: "INVALID_INPUT", message: "gone" } }
          : call.method === "PATCH"
            ? { body: { ...moved({ projectId: mine.id }) } }
            : undefined,
    });
    const queryClient = new QueryClient();
    const refresh = vi.spyOn(queryClient, "invalidateQueries");
    await expect(
      moveBack(queryClient, moved({ projectId: hers.id, role: "OWNER" }), before),
    ).rejects.toThrow();
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledWith({ queryKey: ["board"] });
    });
  });
});
