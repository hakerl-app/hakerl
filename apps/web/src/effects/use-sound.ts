import { useCallback } from "react";

import { type Sound, sounds } from "./sound-engine";
import { useEffects } from "./use-effects";

/** Plays a sound of the app, if the user's switch "Töne" allows it (J6). */
export function useSound(): (sound: Sound, step?: number) => void {
  const { sounds: allowed } = useEffects();
  return useCallback(
    (sound: Sound, step?: number) => {
      if (allowed) sounds.play(sound, step);
    },
    [allowed],
  );
}
