import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reset = vi.fn();
const launch = Object.assign(
  vi.fn(() => new Promise<null>(() => undefined)),
  { reset },
);
vi.mock("canvas-confetti", () => ({ default: { create: () => launch } }));

import { burst, BURST_MS } from "./confetti";

describe("confetti (J6)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("is over after 1.2 seconds, also where the device draws few frames", async () => {
    void burst({ x: 10, y: 10 }, "HIGH");
    await vi.waitFor(() => {
      expect(launch).toHaveBeenCalledTimes(1);
    });
    vi.advanceTimersByTime(BURST_MS - 100);
    expect(reset).not.toHaveBeenCalled();
    // A second tick in between: its own burst gets its full time.
    void burst({ x: 10, y: 10 }, "LOW");
    await vi.waitFor(() => {
      expect(launch).toHaveBeenCalledTimes(2);
    });
    vi.advanceTimersByTime(BURST_MS - 200);
    expect(reset).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
