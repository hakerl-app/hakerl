import { describe, expect, it } from "vitest";

import {
  clock,
  newTimer,
  phaseLength,
  settle,
  timeLeft,
  toggleTimer,
  withLength,
} from "./focus-timer";

// B12: the timer of the focus tunnel counts with the clock.

const MINUTE = 60 * 1000;

describe("the timer of the focus tunnel (B12)", () => {
  it("starts at 25 minutes and counts down with the clock, also without any tick", () => {
    const timer = toggleTimer(newTimer(), 0);
    expect(clock(timeLeft(timer, 0))).toBe("25:00");
    // Ten minutes in the background: nothing ticked, the time is right all the same.
    expect(clock(timeLeft(timer, 10 * MINUTE))).toBe("15:00");
    expect(clock(timeLeft(timer, 10 * MINUTE + 1))).toBe("15:00");
    expect(clock(timeLeft(timer, 10 * MINUTE + 1000))).toBe("14:59");
  });

  it("holds and goes on with the space bar", () => {
    const running = toggleTimer(newTimer(), 0);
    const held = toggleTimer(running, 4 * MINUTE);
    // Held, the time stands, however long.
    expect(timeLeft(held, 60 * MINUTE)).toBe(21 * MINUTE);
    const again = toggleTimer(held, 60 * MINUTE);
    expect(timeLeft(again, 61 * MINUTE)).toBe(20 * MINUTE);
  });

  it("offers 15, 25 and 50 minutes; a new length starts the round anew", () => {
    expect(timeLeft(withLength(toggleTimer(newTimer(), 0), 50), 5 * MINUTE)).toBe(50 * MINUTE);
    expect(phaseLength(newTimer(15))).toBe(15 * MINUTE);
  });

  it("goes on to a break of five minutes, and then to focus again", () => {
    const running = toggleTimer(newTimer(15), 0);
    expect(settle(running, 15 * MINUTE - 1).ended).toBe(false);
    // The window was in the background past the end: it is over all the same.
    const { timer: pause, ended } = settle(running, 40 * MINUTE);
    expect(ended).toBe(true);
    expect(pause.phase).toBe("break");
    expect(timeLeft(pause, 40 * MINUTE)).toBe(5 * MINUTE);
    const next = settle(toggleTimer(pause, 40 * MINUTE), 45 * MINUTE);
    expect(next.ended).toBe(true);
    expect(next.timer.phase).toBe("focus");
    expect(timeLeft(next.timer, 45 * MINUTE)).toBe(15 * MINUTE);
  });
});
