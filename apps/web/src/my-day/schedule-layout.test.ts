import { describe, expect, it } from "vitest";

import { clock, HOUR_HEIGHT, nextFree, placeBlocks, startAt } from "./schedule-layout";

describe("the schedule of the day (B14)", () => {
  it("writes minutes as a time of the day", () => {
    expect([0, 570, 1425, 1440].map(clock)).toEqual(["00:00", "09:30", "23:45", "24:00"]);
  });

  it("snaps to quarters and keeps a block inside the day", () => {
    expect(startAt(HOUR_HEIGHT * 9 + 3, 30)).toBe(540);
    expect(startAt(HOUR_HEIGHT * 9 + 14, 30)).toBe(555);
    expect(startAt(-40, 30)).toBe(0);
    expect(startAt(HOUR_HEIGHT * 24, 60)).toBe(1380);
  });

  it("puts what overlaps side by side and leaves the rest its full width", () => {
    const places = (blocks: { start: number; minutes: number }[]) =>
      placeBlocks(blocks).map(({ start, lane, lanes }) => [start, lane, lanes]);
    expect(
      places([
        { start: 600, minutes: 30 },
        { start: 540, minutes: 60 },
        { start: 555, minutes: 15 },
        { start: 585, minutes: 60 },
      ]),
    ).toEqual([
      [540, 0, 2],
      [555, 1, 2],
      [585, 1, 2],
      [600, 0, 2],
    ]);
    // A quarter of an hour is drawn as tall as half an hour: it needs that much room.
    expect(
      places([
        { start: 540, minutes: 15 },
        { start: 555, minutes: 15 },
      ]),
    ).toEqual([
      [540, 0, 2],
      [555, 1, 2],
    ]);
    expect(
      places([
        { start: 540, minutes: 30 },
        { start: 570, minutes: 30 },
      ]),
    ).toEqual([
      [540, 0, 1],
      [570, 0, 1],
    ]);
  });

  it("finds the next time that is free", () => {
    const taken = [
      { start: 600, minutes: 60 },
      { start: 540, minutes: 60 },
    ];
    expect(nextFree(taken, 547, 30)).toBe(660);
    expect(nextFree(taken, 500, 30)).toBe(510);
    expect(nextFree(taken, 500, 45)).toBe(660);
    expect(nextFree([], 1433, 30)).toBe(1410);
    expect(nextFree([{ start: 1380, minutes: 60 }], 1390, 30)).toBe(1410);
  });
});
