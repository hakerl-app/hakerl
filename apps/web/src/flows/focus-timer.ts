/** The lengths of a focus round to choose from, in minutes (B12). */
export const FOCUS_LENGTHS = [15, 25, 50] as const;
export type FocusLength = (typeof FOCUS_LENGTHS)[number];

/** The break after a round, in minutes. */
export const BREAK_MINUTES = 5;

const MINUTE = 60 * 1000;

/**
 * The timer of the focus tunnel (B12). It counts with the clock, not with ticks: a window in
 * the background, a slow device or a sleeping laptop do not make it run late. Nothing of it
 * is stored.
 */
export interface FocusTimer {
  readonly phase: "focus" | "break";
  readonly length: FocusLength;
  /** While it runs: when the phase ends, in ms of the clock. */
  readonly endsAt: number | null;
  /** While it stands: what is left of the phase, in ms. */
  readonly left: number;
}

export function newTimer(length: FocusLength = 25): FocusTimer {
  return { phase: "focus", length, endsAt: null, left: length * MINUTE };
}

/** The whole of the current phase in ms, for the bar. */
export function phaseLength(timer: FocusTimer): number {
  return (timer.phase === "focus" ? timer.length : BREAK_MINUTES) * MINUTE;
}

export function isRunning(timer: FocusTimer): boolean {
  return timer.endsAt !== null;
}

/** What is left of the phase at `now`, in ms. */
export function timeLeft(timer: FocusTimer, now: number): number {
  return timer.endsAt === null ? timer.left : Math.max(0, timer.endsAt - now);
}

/** The space bar: starts the timer, or holds it where it stands. */
export function toggleTimer(timer: FocusTimer, now: number): FocusTimer {
  if (timer.endsAt === null) return { ...timer, endsAt: now + timer.left };
  return { ...timer, endsAt: null, left: timeLeft(timer, now) };
}

/** Another length starts the round anew, standing. In the break it is kept for later. */
export function withLength(timer: FocusTimer, length: FocusLength): FocusTimer {
  if (timer.phase === "break") return { ...timer, length };
  return newTimer(length);
}

/**
 * Looks at the clock: when the phase is over, the next one stands ready (focus, then a break
 * of five minutes, then focus again).
 *
 * @returns the timer, and whether a phase ended just now (then the bell rings)
 */
export function settle(timer: FocusTimer, now: number): { timer: FocusTimer; ended: boolean } {
  if (timer.endsAt === null || timer.endsAt > now) return { timer, ended: false };
  const phase = timer.phase === "focus" ? "break" : "focus";
  const minutes = phase === "focus" ? timer.length : BREAK_MINUTES;
  return { timer: { ...timer, phase, endsAt: null, left: minutes * MINUTE }, ended: true };
}

/** "24:59": minutes and seconds, the seconds rounded up so that 0:00 means "over". */
export function clock(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
