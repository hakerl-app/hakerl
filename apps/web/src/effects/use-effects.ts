import { use, useSyncExternalStore } from "react";

import { UserContext } from "@/auth/user-context";

const REDUCE = "(prefers-reduced-motion: reduce)";

function onMotionChange(listener: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(REDUCE);
  query.addEventListener("change", listener);
  return () => {
    query.removeEventListener("change", listener);
  };
}
const motionReduced = () =>
  typeof window.matchMedia === "function" && window.matchMedia(REDUCE).matches;

function onVisibilityChange(listener: () => void): () => void {
  document.addEventListener("visibilitychange", listener);
  return () => {
    document.removeEventListener("visibilitychange", listener);
  };
}
const windowVisible = () => document.visibilityState !== "hidden";

export interface Effects {
  /** Effects beyond the motion of V50 may run: tilt, pulse, confetti, streak, light (J6). */
  readonly motion: boolean;
  /** Sounds may play (J6). */
  readonly sounds: boolean;
  /** The device asks for less motion: the effects stay off whatever the switch says. */
  readonly reducedByDevice: boolean;
}

/**
 * The one place that decides whether an effect or a sound runs (J6, plan). No
 * component asks the switches itself. Effects run when the user's switch "Bewegung und
 * Effekte" is on, the device does not ask for less motion and the window can be seen;
 * sounds when "Töne" is on and the window can be seen. Outside the app nothing runs.
 */
export function useEffects(): Effects {
  const user = use(UserContext);
  const reduced = useSyncExternalStore(onMotionChange, motionReduced, () => false);
  const visible = useSyncExternalStore(onVisibilityChange, windowVisible, () => true);
  return {
    motion: user !== null && user.effectsEnabled && !reduced && visible,
    sounds: user !== null && user.soundsEnabled && visible,
    reducedByDevice: reduced,
  };
}
