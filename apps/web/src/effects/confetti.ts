import type { TaskPriority } from "@hakerl/shared";
import type { CreateTypes } from "canvas-confetti";

/** How many pieces fly, by the priority of the task (J6). */
export function confettiCount(priority: TaskPriority): number {
  if (priority === "HIGH") return 48;
  if (priority === "MEDIUM") return 24;
  return 12;
}

/** The colours of the confetti: the accent and the five label colours, as the page has them. */
function colours(): string[] {
  const probe = document.createElement("span");
  document.body.append(probe);
  const hex = [
    "--accent",
    "--lb-blau-fg",
    "--lb-gruen-fg",
    "--lb-bernstein-fg",
    "--lb-rot-fg",
    "--lb-violett-fg",
  ].flatMap((name) => {
    probe.style.color = `var(${name})`;
    const parts = /rgba?\((\d+), (\d+), (\d+)/.exec(getComputedStyle(probe).color);
    if (!parts) return [];
    return [
      `#${parts
        .slice(1, 4)
        .map((part) => Number(part).toString(16).padStart(2, "0"))
        .join("")}`,
    ];
  });
  probe.remove();
  return hex;
}

/** A burst is over after this time, however few frames a second the device draws. */
export const BURST_MS = 1200;

let launch: CreateTypes | undefined;
let clearing: number | undefined;

/**
 * Confetti from a point of the window, e.g. the check that was ticked (J6). The library is
 * loaded on the first use and runs without a worker of its own: the security rule
 * `worker-src 'self'` stays. Its canvas lies over the content and takes no click; a burst
 * lasts at most 1.2 seconds.
 */
export async function burst(from: { x: number; y: number }, priority: TaskPriority) {
  // A browser that cannot draw gets no confetti, and nothing else changes.
  if (!launch && document.createElement("canvas").getContext("2d") === null) return;
  if (!launch) {
    const { default: confetti } = await import("canvas-confetti");
    launch = confetti.create(undefined, {
      resize: true,
      useWorker: false,
      disableForReducedMotion: true,
    });
  }
  // The library counts frames, not time: a phone that saves power draws half of them, and the
  // confetti would hang over the page twice as long.
  const launched = launch;
  window.clearTimeout(clearing);
  clearing = window.setTimeout(() => {
    launched.reset();
  }, BURST_MS);
  await launched({
    particleCount: confettiCount(priority),
    spread: 70,
    startVelocity: 28,
    // Just under BURST_MS at 60 frames a second.
    ticks: 70,
    gravity: 1.1,
    scalar: 0.8,
    origin: { x: from.x / window.innerWidth, y: from.y / window.innerHeight },
    colors: colours(),
    zIndex: 80,
  });
}
