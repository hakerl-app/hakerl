import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { swallowNextClick } from "./swallow-click";

describe("swallowNextClick", () => {
  const clicked = vi.fn();
  let button: HTMLButtonElement;
  beforeEach(() => {
    button = document.body.appendChild(document.createElement("button"));
    button.addEventListener("click", clicked);
  });
  afterEach(() => {
    button.remove();
    clicked.mockReset();
    vi.useRealTimers();
  });

  it("swallows one click, also one that comes a moment later, and no second one", () => {
    vi.useFakeTimers();
    swallowNextClick();
    vi.advanceTimersByTime(50);
    button.click();
    expect(clicked).not.toHaveBeenCalled();
    button.click();
    expect(clicked).toHaveBeenCalledOnce();
  });

  it("lets a click pass that begins after the drop", () => {
    swallowNextClick();
    button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    button.click();
    expect(clicked).toHaveBeenCalledOnce();
  });
});
