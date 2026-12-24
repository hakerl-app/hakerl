/**
 * The sounds of the app (J6), made with Web Audio: there are no audio files. Every sound is
 * quiet, of a fixed volume, and at most 600 ms long. Only one sounds at a time: a new one ends
 * the one before. The audio context is made at the first sound, which always follows an action
 * of the user, as browsers ask. Whether a sound may play at all is decided by useEffects.
 */

export type Sound =
  | "pickup"
  | "drop"
  | "done"
  | "streak"
  | "scan"
  | "sort-left"
  | "sort-right"
  | "sort-up"
  | "sort-down"
  | "bell";

/** The part of the Web Audio API the engine uses: a stand-in can take its place in tests. */
export type AudioContextLike = Pick<
  AudioContext,
  "createOscillator" | "createGain" | "currentTime" | "destination" | "state" | "resume"
>;

/** The longest a sound may last, in seconds. */
export const LONGEST = 0.6;
/** The fixed, quiet volume. */
const VOLUME = 0.08;
/** A streak climbs one tone per step, at most this many steps. */
export const STREAK_STEPS = 8;

interface Tone {
  /** Hz at the start and, if it glides, at the end. */
  from: number;
  to?: number;
  type: OscillatorType;
  /** Seconds after the start of the sound. */
  at: number;
  length: number;
  /** Share of the volume. */
  level?: number;
}

const semitone = (frequency: number, steps: number) => frequency * 2 ** (steps / 12);
/** A short, bright chord: C, E, G of the fifth octave. */
const chord = (shift: number): Tone[] =>
  [523.25, 659.25, 783.99].map((frequency, index) => ({
    from: semitone(frequency, shift),
    type: "sine",
    at: index * 0.03,
    length: 0.42 - index * 0.03,
  }));

/** What each sound is made of. */
export function tonesOf(sound: Sound, step = 1): Tone[] {
  switch (sound) {
    case "pickup":
      return [{ from: 520, to: 760, type: "sine", at: 0, length: 0.12 }];
    case "drop":
      return [{ from: 380, to: 260, type: "sine", at: 0, length: 0.14 }];
    case "done":
      return chord(0);
    case "streak":
      // One tone higher per step of the streak, from the second done task on.
      return chord(Math.min(Math.max(step, 1), STREAK_STEPS) - 1);
    case "scan":
      return [{ from: 900, to: 1400, type: "triangle", at: 0, length: 0.5, level: 0.4 }];
    case "sort-left":
      return [{ from: 330, type: "sine", at: 0, length: 0.16 }];
    case "sort-right":
      return [{ from: 440, type: "sine", at: 0, length: 0.16 }];
    case "sort-up":
      return [{ from: 554.37, type: "sine", at: 0, length: 0.16 }];
    case "sort-down":
      return [{ from: 277.18, type: "sine", at: 0, length: 0.16 }];
    case "bell":
      return [
        { from: 880, type: "sine", at: 0, length: LONGEST },
        { from: 1760, type: "sine", at: 0, length: 0.35, level: 0.35 },
      ];
  }
}

export interface SoundEngine {
  play: (sound: Sound, step?: number) => void;
  /** Ends what sounds now. */
  stop: () => void;
}

/** @param makeContext gives the audio context, or null where there is no Web Audio */
export function createSoundEngine(
  makeContext: () => AudioContextLike | null = () =>
    typeof AudioContext === "function" ? new AudioContext() : null,
): SoundEngine {
  let context: AudioContextLike | null | undefined;
  let playing: { stop: (when: number) => void }[] = [];

  const stop = () => {
    const now = context?.currentTime ?? 0;
    for (const node of playing) node.stop(now);
    playing = [];
  };

  const play = (sound: Sound, step?: number) => {
    // A sound that comes late, e.g. after the answer of the server, stays quiet once the
    // window is hidden.
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    // Made at the first sound, which follows an action of the user.
    if (context === undefined) context = makeContext();
    if (!context) return;
    if (context.state === "suspended") void context.resume();
    stop();
    const start = context.currentTime;
    for (const tone of tonesOf(sound, step)) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = tone.type;
      const begin = start + tone.at;
      const end = Math.min(begin + tone.length, start + LONGEST);
      oscillator.frequency.setValueAtTime(tone.from, begin);
      if (tone.to !== undefined) oscillator.frequency.linearRampToValueAtTime(tone.to, end);
      // Soft in and out, so that nothing clicks.
      const level = VOLUME * (tone.level ?? 1);
      gain.gain.setValueAtTime(0, begin);
      gain.gain.linearRampToValueAtTime(level, begin + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(begin);
      oscillator.stop(end);
      playing.push(oscillator);
    }
  };

  return { play, stop };
}

/** The engine of the app: one for all, so that never two sounds play at once. */
export const sounds = createSoundEngine();
