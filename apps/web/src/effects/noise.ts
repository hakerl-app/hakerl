/**
 * The quiet noise of the focus tunnel (B12), made with Web Audio: a soft, low noise that
 * repeats without a seam. It has its own switch in the tunnel and does not depend on "Töne";
 * it ends with the tunnel. While the window is hidden it pauses.
 */

/** The part of the Web Audio API the noise uses: a stand-in can take its place in tests. */
export type NoiseContextLike = Pick<
  AudioContext,
  | "createBuffer"
  | "createBufferSource"
  | "createBiquadFilter"
  | "createGain"
  | "destination"
  | "sampleRate"
  | "state"
  | "resume"
  | "suspend"
  | "close"
>;

/** The fixed, quiet volume of the noise. */
export const NOISE_VOLUME = 0.05;
/** Seconds of noise that repeat. */
const LOOP = 4;

export interface Noise {
  start: () => void;
  stop: () => void;
  /** Holds it while the window is hidden, and lets it go on again. */
  hold: (held: boolean) => void;
  /** Ends it for good, with its audio context. */
  close: () => void;
}

/** @param makeContext gives the audio context, or null where there is no Web Audio */
export function createNoise(
  makeContext: () => NoiseContextLike | null = () =>
    typeof AudioContext === "function" ? new AudioContext() : null,
): Noise {
  let context: NoiseContextLike | null | undefined;
  let source: AudioBufferSourceNode | null = null;
  return {
    start: () => {
      // Made when it is switched on, which is an action of the user.
      if (context === undefined) context = makeContext();
      if (!context || source) return;
      if (context.state === "suspended") void context.resume();
      const length = Math.floor(context.sampleRate * LOOP);
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const data = buffer.getChannelData(0);
      // Brown noise: each sample a small step from the one before. It sounds soft and low.
      let last = 0;
      for (let index = 0; index < length; index += 1) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        data[index] = last * 3.5;
      }
      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 900;
      const gain = context.createGain();
      gain.gain.value = NOISE_VOLUME;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(context.destination);
      source.start();
    },
    stop: () => {
      source?.stop();
      source?.disconnect();
      source = null;
    },
    hold: (held) => {
      if (!context || !source) return;
      void (held ? context.suspend() : context.resume());
    },
    close: () => {
      source?.stop();
      source?.disconnect();
      source = null;
      if (context) void context.close();
      context = undefined;
    },
  };
}
