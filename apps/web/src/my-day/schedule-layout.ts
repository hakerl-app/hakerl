import { MINUTES_PER_DAY, SCHEDULE_STEP } from "@hakerl/shared";

// The geometry of the schedule of "Mein Tag" (B14), apart from the page so that it can be tested.

/** How "Mein Tag" is shown: as a list or as a schedule. This browser keeps the choice. */
export type MyDayView = "list" | "plan";
const VIEW_KEY = "hakerl:my-day-view:v1";

export function readMyDayView(): MyDayView {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "plan" ? "plan" : "list";
  } catch {
    return "list";
  }
}

export function storeMyDayView(view: MyDayView): void {
  try {
    window.localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Private window or storage switched off: the choice is not kept.
  }
}

/**
 * Height of one hour in px: half an hour is 46 px. Without the gap between two blocks 44 px are
 * left, the smallest surface to touch.
 */
export const HOUR_HEIGHT = 92;
/** What a block takes up at least, in minutes: shorter ones are drawn as tall as this. */
const SHOWN_MINUTES = 30;

export const topOf = (minutes: number): number => (minutes / 60) * HOUR_HEIGHT;

/** "09:30" for 570; the end of the day is "24:00". */
export function clock(minutes: number): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** The quarter of an hour at a height in the day, so that a block of this length still fits. */
export function startAt(px: number, length: number): number {
  const minutes = Math.round(((px / HOUR_HEIGHT) * 60) / SCHEDULE_STEP) * SCHEDULE_STEP;
  return Math.min(Math.max(0, minutes), MINUTES_PER_DAY - length);
}

export interface Span {
  start: number;
  minutes: number;
}

/** A block with its place beside the others it overlaps: lane `lane` of `lanes`. */
export type Placed<T extends Span> = T & { lane: number; lanes: number };

/** Puts blocks that overlap side by side, each group as wide as it needs. Earliest first. */
export function placeBlocks<T extends Span>(blocks: readonly T[]): Placed<T>[] {
  const end = (block: Span) => block.start + Math.max(block.minutes, SHOWN_MINUTES);
  const sorted = [...blocks].sort((a, b) => a.start - b.start || b.minutes - a.minutes);
  const placed: Placed<T>[] = [];
  let group: Placed<T>[] = [];
  let groupEnd = 0;
  let laneEnds: number[] = [];
  const close = () => {
    for (const block of group) block.lanes = laneEnds.length;
    placed.push(...group);
    group = [];
    laneEnds = [];
  };
  for (const block of sorted) {
    if (group.length > 0 && block.start >= groupEnd) close();
    const free = laneEnds.findIndex((until) => until <= block.start);
    const lane = free < 0 ? laneEnds.length : free;
    laneEnds[lane] = end(block);
    groupEnd = Math.max(group.length > 0 ? groupEnd : 0, end(block));
    group.push({ ...block, lane, lanes: 1 });
  }
  close();
  return placed;
}

/** The first quarter from `from` on where a block of this length meets no other one. */
export function nextFree(taken: readonly Span[], from: number, length: number): number {
  const last = MINUTES_PER_DAY - length;
  let start = Math.min(Math.ceil(from / SCHEDULE_STEP) * SCHEDULE_STEP, last);
  for (const block of [...taken].sort((a, b) => a.start - b.start)) {
    if (block.start < start + length && block.start + block.minutes > start) {
      start = Math.ceil((block.start + block.minutes) / SCHEDULE_STEP) * SCHEDULE_STEP;
    }
  }
  return Math.min(start, last);
}
