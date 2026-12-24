import { describe, expect, it } from "vitest";

import { boardsOf } from "./live-keys";

// Which boards a query belongs to, for waiting while a card or row is in the hand (D6). The
// matrix (B10) is one of them: no refresh moves a row away that is being dragged.

describe("the boards of a query key", () => {
  it("names the board of a project, „Mein Tag“ and the matrix", () => {
    expect(boardsOf(["board", "p1"])).toEqual(["p1"]);
    expect(boardsOf(["board"])).toEqual(["*"]);
    expect(boardsOf(["views", "my-day"])).toEqual(["my-day"]);
    expect(boardsOf(["views", "matrix"])).toEqual(["matrix"]);
    expect(boardsOf(["views"])).toEqual(["my-day", "matrix"]);
    expect(boardsOf(["views", "planned"])).toEqual([]);
    expect(boardsOf(["task", "t1"])).toEqual([]);
  });
});
