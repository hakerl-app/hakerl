import type { CurrentUser } from "@hakerl/shared";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UserContext } from "@/auth/user-context";
import { TEST_USER } from "@/test/api-mock";

import {
  type AudioContextLike,
  createSoundEngine,
  LONGEST,
  type Sound,
  STREAK_STEPS,
  tonesOf,
} from "./sound-engine";
import { useEffects } from "./use-effects";

// J6: the one hook that decides about effects and sounds, and the sounds themselves.

function withUser(user: CurrentUser | null) {
  return ({ children }: { children: ReactNode }) => (
    <UserContext value={user}>{children}</UserContext>
  );
}

/** A device that asks for less motion, or not. */
function reduceMotion(reduce: boolean) {
  const listeners = new Set<() => void>();
  let matches = reduce;
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      get matches() {
        return matches;
      },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    })),
  );
  return (next: boolean) => {
    matches = next;
    for (const listener of listeners) listener();
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

describe("useEffects (J6)", () => {
  it("lets effects and sounds run by the user's switches", () => {
    reduceMotion(false);
    const on = renderHook(() => useEffects(), { wrapper: withUser(TEST_USER) });
    expect(on.result.current).toEqual({ motion: true, sounds: true, reducedByDevice: false });
    const off = renderHook(() => useEffects(), {
      wrapper: withUser({ ...TEST_USER, effectsEnabled: false, soundsEnabled: false }),
    });
    expect(off.result.current).toEqual({ motion: false, sounds: false, reducedByDevice: false });
  });

  it("keeps the effects off while the device asks for less motion, whatever the switch says", () => {
    const change = reduceMotion(true);
    const { result } = renderHook(() => useEffects(), { wrapper: withUser(TEST_USER) });
    expect(result.current).toEqual({ motion: false, sounds: true, reducedByDevice: true });
    act(() => {
      change(false);
    });
    expect(result.current.motion).toBe(true);
  });

  it("runs nothing while the window cannot be seen, and nothing outside the app", () => {
    reduceMotion(false);
    const { result } = renderHook(() => useEffects(), { wrapper: withUser(TEST_USER) });
    act(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current).toMatchObject({ motion: false, sounds: false });
    const outside = renderHook(() => useEffects(), { wrapper: withUser(null) });
    expect(outside.result.current).toMatchObject({ motion: false, sounds: false });
  });
});

/** A stand-in for AudioContext that writes down what is made and when. */
function fakeContext(state: AudioContextState = "running") {
  const oscillators: {
    type: string;
    frequencies: number[];
    started: number;
    stopped: number[];
  }[] = [];
  const param = (into?: number[]) => ({
    setValueAtTime: (value: number) => into?.push(value),
    linearRampToValueAtTime: (value: number) => into?.push(value),
    exponentialRampToValueAtTime: () => undefined,
  });
  const context = {
    currentTime: 10,
    state,
    destination: {},
    resume: vi.fn(() => Promise.resolve()),
    createGain: () => ({ gain: param(), connect: () => undefined }),
    createOscillator: () => {
      const made = { type: "", frequencies: [] as number[], started: 0, stopped: [] as number[] };
      oscillators.push(made);
      return {
        set type(value: string) {
          made.type = value;
        },
        frequency: param(made.frequencies),
        connect: () => undefined,
        start: (when: number) => {
          made.started = when;
        },
        stop: (when: number) => {
          made.stopped.push(when);
        },
      };
    },
  };
  return { context: context as unknown as AudioContextLike, oscillators };
}

describe("the sounds (J6)", () => {
  const all: Sound[] = [
    "pickup",
    "drop",
    "done",
    "streak",
    "scan",
    "sort-left",
    "sort-right",
    "sort-up",
    "sort-down",
    "bell",
  ];

  it("makes no audio context before the first sound", () => {
    const make = vi.fn(() => fakeContext().context);
    const engine = createSoundEngine(make);
    expect(make).not.toHaveBeenCalled();
    engine.play("done");
    engine.play("drop");
    expect(make).toHaveBeenCalledTimes(1);
  });

  it("makes every sound from tones, none longer than 600 ms", () => {
    for (const sound of all) {
      const { context, oscillators } = fakeContext();
      createSoundEngine(() => context).play(sound);
      expect(oscillators.length, sound).toBeGreaterThan(0);
      for (const tone of oscillators) {
        expect(tone.stopped[0], sound).toBeLessThanOrEqual(10 + LONGEST + 1e-9);
        expect(tone.started, sound).toBeGreaterThanOrEqual(10);
      }
      expect(
        tonesOf(sound).every((tone) => tone.at + tone.length <= LONGEST),
        sound,
      ).toBe(true);
    }
  });

  it("plays one sound at a time: a new one ends the one before", () => {
    const { context, oscillators } = fakeContext();
    const engine = createSoundEngine(() => context);
    engine.play("bell");
    const bell = oscillators.slice();
    engine.play("pickup");
    // The bell was told to stop now, before its own end.
    for (const tone of bell) expect(tone.stopped.at(-1)).toBe(10);
  });

  it("climbs one tone per step of a streak, at most eight steps", () => {
    const lowest = (step: number) => Math.min(...tonesOf("streak", step).map((tone) => tone.from));
    expect(lowest(2)).toBeGreaterThan(lowest(1));
    expect(lowest(STREAK_STEPS)).toBeCloseTo(523.25 * 2 ** ((STREAK_STEPS - 1) / 12), 1);
    expect(lowest(20)).toBe(lowest(STREAK_STEPS));
  });

  it("wakes a context the browser held back, and is silent without Web Audio", () => {
    const { context } = fakeContext("suspended");
    createSoundEngine(() => context).play("done");
    expect(context.resume).toHaveBeenCalled();
    const silent = createSoundEngine(() => null);
    expect(() => {
      silent.play("done");
      silent.stop();
    }).not.toThrow();
  });
});
