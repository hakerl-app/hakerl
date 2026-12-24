import type { BoardInfo, TaskSummary } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { laneOf, lanesOf, moveAcross, moveWithin, withLanes } from "./lanes";

const task = (id: string, columnId: string, position: number): TaskSummary => ({
  id,
  projectId: "p",
  columnId,
  title: id,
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
    { id: "open", name: "Offen", position: 0, done: false },
    { id: "work", name: "In Arbeit", position: 1, done: false },
    { id: "done", name: "Erledigt", position: 2, done: false },
  ],
  // Out of order on purpose, with a gap and a tie in the positions.
  tasks: [task("c", "open", 7), task("a", "open", 0), task("b", "open", 7), task("x", "work", 0)],
};

describe("lanes of a board (C1)", () => {
  it("lists the cards of each column in their order, empty columns too", () => {
    expect(lanesOf(board)).toEqual({ open: ["a", "b", "c"], work: ["x"], done: [] });
  });

  it("finds the lane of a card and of a column", () => {
    const lanes = lanesOf(board);
    expect(laneOf(lanes, "b")).toBe("open");
    expect(laneOf(lanes, "done")).toBe("done");
    expect(laneOf(lanes, "nope")).toBeUndefined();
  });

  it("moves a card in front of the card it hovers over in another lane", () => {
    const lanes = lanesOf(board);
    expect(moveAcross(lanes, "b", "x")).toEqual({ open: ["a", "c"], work: ["b", "x"], done: [] });
    // Over the column itself: to the end, also into an empty column.
    expect(moveAcross(lanes, "b", "work")).toEqual({
      open: ["a", "c"],
      work: ["x", "b"],
      done: [],
    });
    expect(moveAcross(lanes, "b", "done")).toEqual({ open: ["a", "c"], work: ["x"], done: ["b"] });
    // Within its own lane nothing moves here.
    expect(moveAcross(lanes, "b", "c")).toBe(lanes);
  });

  it("moves a card within its lane", () => {
    const lanes = lanesOf(board);
    expect(moveWithin(lanes, "a", "c")).toEqual({ open: ["b", "c", "a"], work: ["x"], done: [] });
    expect(moveWithin(lanes, "c", "a")).toEqual({ open: ["c", "a", "b"], work: ["x"], done: [] });
    expect(moveWithin(lanes, "a", "x")).toBe(lanes);
    expect(moveWithin(lanes, "a", "open")).toBe(lanes);
  });

  it("writes the lanes back into the board", () => {
    const moved = withLanes(board, { open: ["c", "a"], work: ["x", "b"], done: [] });
    expect(moved.tasks.map((entry) => [entry.id, entry.columnId, entry.position])).toEqual([
      ["c", "open", 0],
      ["a", "open", 1],
      ["b", "work", 1],
      ["x", "work", 0],
    ]);
    expect(lanesOf(moved)).toEqual({ open: ["c", "a"], work: ["x", "b"], done: [] });
  });
});

describe("a card moved in a swimlane (C8)", () => {
  // The column "open" holds a, b and c; b belongs to another swimlane and is not shown there.
  // The order of a column is the same for every lane: a move lands next to the card of its
  // own lane, and the cards of the other lanes keep their order around it.
  const order = { open: ["a", "b", "c"], work: ["x", "y"] };

  it("goes right in front of the card of its lane it was dropped on", () => {
    expect(moveWithin(order, "c", "a")).toEqual({ open: ["c", "a", "b"], work: ["x", "y"] });
    expect(moveAcross(order, "y", "c")).toEqual({ open: ["a", "b", "y", "c"], work: ["x"] });
  });

  it("goes to the end of the whole column when dropped on the column itself", () => {
    expect(moveAcross(order, "x", "open")).toEqual({ open: ["a", "b", "c", "x"], work: ["y"] });
  });
});

describe("the done column while a card is moved (C11, SPEC 4.4)", () => {
  const marked: BoardInfo = {
    columns: board.columns.map((column) => ({ ...column, done: column.id === "done" })),
    tasks: [
      task("a", "open", 0),
      task("x", "work", 0),
      { ...task("d", "done", 0), done: true },
      // Done, but not in the done column: marking a column does not move tasks.
      { ...task("e", "work", 1), done: true },
    ],
  };
  const stateOf = (result: BoardInfo) =>
    Object.fromEntries(result.tasks.map((entry) => [entry.id, `${entry.columnId} ${entry.done}`]));

  it("shows a card as done once it lies in the done column, and open once it left it", () => {
    const moved = withLanes(marked, { open: ["d"], work: ["x", "e"], done: ["a"] });
    expect(stateOf(moved)).toEqual({
      a: "done true",
      x: "work false",
      d: "open false",
      e: "work true",
    });
  });

  it("leaves the state alone between other columns and within the done column", () => {
    const moved = withLanes(marked, { open: ["e", "x"], work: ["a"], done: ["d"] });
    expect(stateOf(moved)).toEqual({
      a: "work false",
      x: "open false",
      d: "done true",
      e: "open true",
    });
  });

  it("changes nothing about done on a board without a done column", () => {
    const moved = withLanes(board, { open: [], work: ["x"], done: ["a", "b", "c"] });
    expect(moved.tasks.every((entry) => !entry.done)).toBe(true);
  });
});
