import {
  closestCenter,
  closestCorners,
  type CollisionDetection,
  type DroppableContainer,
  getFirstCollision,
  KeyboardCode,
  type KeyboardCoordinateGetter,
  pointerWithin,
  rectIntersection,
} from "@dnd-kit/core";

import type { Lanes } from "./lanes";

// Drag and drop over several columns, after the "multiple containers" example of dnd-kit:
// cards are drop targets, and so are the columns themselves (for the end of a column and for
// an empty one). Without the two functions below a column that holds cards would often win
// against the cards in it.

/** What a column tells the drag and drop about itself. */
export interface ColumnDropData {
  readonly type: "column";
  /** Number of cards in the column. */
  readonly count: number;
}

const isFullColumn = (entry: DroppableContainer): boolean => {
  const data = entry.data.current as Partial<ColumnDropData> | undefined;
  return data?.type === "column" && (data.count ?? 0) > 0;
};

/**
 * What the dragged card is over. Over a column that holds cards, the nearest card of that
 * column counts, not the column: so a card can be placed between others. Over nothing at all
 * (for a moment, while the layout shifts) there is no target; the card then stays where the
 * drag last put it.
 *
 * @param lanes the order shown right now
 */
export function boardCollisions(lanes: Lanes): CollisionDetection {
  return (args) => {
    // Under the pointer; for the keyboard, where the card overlaps.
    const pointer = pointerWithin(args);
    const hits = pointer.length > 0 ? pointer : rectIntersection(args);
    let over = getFirstCollision(hits, "id");
    if (over === null) return [];
    const cards = lanes[String(over)];
    if (cards && cards.length > 0) {
      const column = over;
      const nearest = closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter(
          (entry) => entry.id !== column && cards.includes(String(entry.id)),
        ),
      });
      over = nearest[0]?.id ?? over;
    }
    return [{ id: over }];
  };
}

const DOWN: string = KeyboardCode.Down;
const UP: string = KeyboardCode.Up;
const LEFT: string = KeyboardCode.Left;
const RIGHT: string = KeyboardCode.Right;

/** The column a drop target belongs to: the column itself, or the one a card lies in. */
function columnOf(entry: { id: string | number; data: { current?: unknown } }): string {
  const data = entry.data.current as
    { type?: string; sortable?: { containerId?: string | number } } | undefined;
  if (data?.type === "column") return String(entry.id);
  return String(data?.sortable?.containerId ?? "");
}

/**
 * Where an arrow key takes the card (the lists are named after their column, see the
 * SortableContext of each lane):
 * - up and down: to the nearest card above or below that lies in line with the card, never
 *   sideways. On the board that is the card's own column, so at the end of a column nothing
 *   happens. In the list the sections lie in line below each other, so the card goes on into
 *   the section before or after, also into an empty one.
 * - left and right: into the nearest column in that direction, whether it holds cards or not,
 *   and there to the nearest card. No column is skipped because one further away is closer
 *   by distance.
 * Columns that hold cards are no targets of their own; their cards are.
 */
export const boardKeyboardCoordinates: KeyboardCoordinateGetter = (
  event,
  { context: { active, droppableRects, droppableContainers, collisionRect } },
) => {
  const { code } = event;
  if (code !== DOWN && code !== UP && code !== LEFT && code !== RIGHT) return undefined;
  event.preventDefault();
  if (!active || !collisionRect) return undefined;
  const vertical = code === DOWN || code === UP;
  const right = collisionRect.left + collisionRect.width;

  let candidates: { entry: DroppableContainer; gap: number }[] = [];
  for (const entry of droppableContainers.getEnabled()) {
    if (entry.disabled || entry.id === active.id || isFullColumn(entry)) continue;
    const rect = droppableRects.get(entry.id);
    if (!rect) continue;
    if (vertical) {
      const inLine = rect.left < right && rect.left + rect.width > collisionRect.left;
      const further = code === DOWN ? collisionRect.top < rect.top : collisionRect.top > rect.top;
      if (inLine && further) candidates.push({ entry, gap: 0 });
    } else {
      // How far the target lies to that side; only what lies fully beside the card counts.
      const gap = code === LEFT ? collisionRect.left - (rect.left + rect.width) : rect.left - right;
      if (gap >= 0) candidates.push({ entry, gap });
    }
  }
  if (!vertical && candidates.length > 0) {
    const nearest = candidates.reduce((best, next) => (next.gap < best.gap ? next : best));
    const column = columnOf(nearest.entry);
    candidates = candidates.filter((candidate) => columnOf(candidate.entry) === column);
  }
  const collisions = closestCorners({
    active,
    collisionRect,
    droppableRects,
    droppableContainers: candidates.map((candidate) => candidate.entry),
    pointerCoordinates: null,
  });
  const closest = getFirstCollision(collisions, "id");
  if (closest === null) return undefined;
  const target = droppableContainers.get(closest);
  const rect = target ? droppableRects.get(target.id) : undefined;
  if (!target || !rect) return undefined;
  // Into an empty column: its top left corner, a little lower. Not further to the right: a
  // card is as wide as its column (V27), and what sticks out into the gap to the next column
  // would no longer lie "fully beside" that column; the next arrow key would find nothing.
  // Onto a card: its middle, where it overlaps most.
  if ((target.data.current as Partial<ColumnDropData> | undefined)?.type === "column") {
    return { x: rect.left, y: rect.top + 4 };
  }
  return {
    x: rect.left + (rect.width - collisionRect.width) / 2,
    y: rect.top + (rect.height - collisionRect.height) / 2,
  };
};
