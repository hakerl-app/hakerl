import type { ClientRect, KeyboardCoordinateGetter } from "@dnd-kit/core";
import { describe, expect, it } from "vitest";

import { boardKeyboardCoordinates } from "./board-dnd";

// Where the arrow keys take a card on the board (C1, G2). The whole way is tested in the
// browser (e2e/tests/board.spec.ts, done-column.spec.ts); here the geometry that matters:
// columns without a box (V27) stand 16 px apart, and a card is as wide as its column.

const WIDTH = 248;
const GAP = 16;

const rect = (left: number, top: number, width: number, height: number): ClientRect => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

/** Three empty columns side by side, as the lists of the board measure them. */
function board() {
  const ids = ["one", "two", "three"];
  const rects = new Map(ids.map((id, place) => [id, rect(place * (WIDTH + GAP), 100, WIDTH, 44)]));
  const entries = ids.map((id) => ({
    id,
    disabled: false,
    data: { current: { type: "column", count: 0 } },
    rect: { current: rects.get(id) ?? null },
    node: { current: null },
    key: id,
  }));
  const containers = {
    getEnabled: () => entries,
    get: (id: string) => entries.find((entry) => entry.id === id),
  };
  return { rects, containers };
}

type Args = Parameters<KeyboardCoordinateGetter>;

/** Presses an arrow key while the card in the hand stands at this place. */
function press(code: "ArrowRight" | "ArrowLeft", card: ClientRect) {
  const { rects, containers } = board();
  const event = { code, preventDefault: () => undefined } as unknown as Args[0];
  const args = {
    active: "card",
    currentCoordinates: { x: card.left, y: card.top },
    context: {
      active: { id: "card", data: { current: undefined }, rect: { current: {} } },
      collisionRect: card,
      droppableRects: rects,
      droppableContainers: containers,
    },
  } as unknown as Args[1];
  return boardKeyboardCoordinates(event, args);
}

describe("the arrow keys on a board without boxes (V27)", () => {
  it("takes a card through an empty column and on into the next one", () => {
    // From the first column to the right: into the second.
    const start = rect(0, 100, WIDTH, 60);
    const second = press("ArrowRight", start);
    expect(second).toBeDefined();
    const inSecond = rect(second?.x ?? 0, second?.y ?? 0, WIDTH, 60);
    expect(inSecond.left).toBeGreaterThanOrEqual(WIDTH + GAP);
    expect(inSecond.left).toBeLessThan(2 * WIDTH + GAP);

    // And from there on to the right: into the third, not stuck in the second.
    const third = press("ArrowRight", inSecond);
    expect(third).toBeDefined();
    expect(third?.x).toBeGreaterThanOrEqual(2 * (WIDTH + GAP));

    // Back to the left the same way: second, then first.
    const inThird = rect(third?.x ?? 0, third?.y ?? 0, WIDTH, 60);
    const back = press("ArrowLeft", inThird);
    expect(back?.x).toBeGreaterThanOrEqual(WIDTH + GAP);
    expect(back?.x).toBeLessThan(2 * WIDTH + GAP);
    const first = press("ArrowLeft", rect(back?.x ?? 0, back?.y ?? 0, WIDTH, 60));
    expect(first?.x).toBeLessThan(WIDTH);
  });
});
