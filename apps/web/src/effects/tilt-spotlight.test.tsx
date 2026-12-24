import { fireEvent, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { UserContext } from "@/auth/user-context";
import { TEST_USER } from "@/test/api-mock";

import { Spotlight } from "./spotlight";
import { MAX_TILT, tiltFor, useTilt } from "./use-tilt";

// J6: the card in the hand leans, and in "Overdrive" a light follows the mouse over the board.

function withEffects(on: boolean) {
  return ({ children }: { children: ReactNode }) => (
    <UserContext value={{ ...TEST_USER, effectsEnabled: on }}>{children}</UserContext>
  );
}

describe("the lean of the card in the hand (J6)", () => {
  it("leans towards the movement, at most six degrees", () => {
    expect(tiltFor(2)).toBeCloseTo(1.8);
    expect(tiltFor(-3)).toBeCloseTo(-2.7);
    expect(tiltFor(40)).toBe(MAX_TILT);
    expect(tiltFor(-40)).toBe(-MAX_TILT);
  });

  it("leans while pulled, stands straight when it stops, and springs back when put down", () => {
    vi.useFakeTimers();
    try {
      const card = document.createElement("li");
      const { result, rerender } = renderHook(
        ({ dragging, x }: { dragging: boolean; x: number }) => useTilt(dragging, x),
        { initialProps: { dragging: true, x: 0 }, wrapper: withEffects(true) },
      );
      result.current.ref(card);
      // The first place in the hand is where the lean is measured from.
      rerender({ dragging: true, x: 1 });
      expect(card.style.rotate).toBe("");
      rerender({ dragging: true, x: 5 });
      expect(card.style.rotate).toBe("3.6deg");
      rerender({ dragging: true, x: -20 });
      expect(card.style.rotate).toBe("-6deg");
      vi.advanceTimersByTime(100);
      expect(card.style.rotate).toBe("0deg");
      // Its own transition lets it spring; the card adds it to the one of dnd-kit.
      expect(result.current.transition).toBe("rotate var(--dur-move) var(--ease-spring)");
      rerender({ dragging: false, x: 0 });
      expect(card.style.rotate).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not lean without „Bewegung und Effekte“", () => {
    const card = document.createElement("li");
    const { result, rerender } = renderHook(({ x }: { x: number }) => useTilt(true, x), {
      initialProps: { x: 0 },
      wrapper: withEffects(false),
    });
    result.current.ref(card);
    rerender({ x: 1 });
    rerender({ x: 10 });
    expect(card.style.rotate).toBe("");
    expect(result.current.transition).toBeUndefined();
  });
});

describe("the light cone over the board (J6)", () => {
  it("follows the mouse and the pen, not a finger, and fades when the pointer leaves", () => {
    const { container } = render(
      <Spotlight>
        <p>Board</p>
      </Spotlight>,
      { wrapper: withEffects(true) },
    );
    const area = container.firstElementChild as HTMLElement;
    const layer = container.querySelector<HTMLElement>("[data-spotlight]");
    const light = layer?.firstElementChild as HTMLElement;
    // It lies behind the content, is no part of what a screen reader hears and takes no click.
    expect(layer).toHaveAttribute("aria-hidden", "true");
    expect(layer).toHaveClass("pointer-events-none", "-z-10");

    fireEvent.pointerMove(area, { pointerType: "touch", clientX: 50, clientY: 60 });
    expect(light).not.toHaveAttribute("data-on");
    fireEvent.pointerMove(area, { pointerType: "mouse", clientX: 50, clientY: 60 });
    expect(light).toHaveAttribute("data-on");
    expect(light.style.getPropertyValue("--spot-x")).toBe("50px");
    expect(light.style.getPropertyValue("--spot-y")).toBe("60px");
    fireEvent.pointerLeave(area);
    expect(light).not.toHaveAttribute("data-on");
  });

  it("is not there without „Bewegung und Effekte“: the board stays as it was", () => {
    const { container } = render(
      <Spotlight>
        <p>Board</p>
      </Spotlight>,
      { wrapper: withEffects(false) },
    );
    expect(container.querySelector("[data-spotlight]")).toBeNull();
    // Only a wrapper without a box of its own, so the board keeps its place in the tree.
    expect(container.innerHTML).toBe('<div class="contents"><p>Board</p></div>');
  });
});
