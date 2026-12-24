import {
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { BoardInfo, TaskSummary } from "@hakerl/shared";
import { useQueryClient } from "@tanstack/react-query";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { DndContext } from "@dnd-kit/core";

import { useSound } from "@/effects/use-sound";
import { swallowNextClick } from "@/lib/swallow-click";

import { dragEnded, dragStarted } from "./drag-registry";

import { boardCollisions, boardKeyboardCoordinates } from "./board-dnd";
import { laneOf, type Lanes, lanesOf, moveAcross, moveWithin } from "./lanes";
import { useMoveCard } from "./queries";

/** How long a card must rest over the middle of another before the two merge (K14). */
export const MERGE_HOLD_MS = 1000;

/** "Zusammenführen" by dragging (K14): a card that rests on another. */
export interface LaneMerge {
  /** Whether these two may be merged at all: AI on, both may be changed, none repeats. */
  canMerge: (sourceId: string, targetId: string) => boolean;
  /** The card was let go on the other one: the preview opens. */
  onMerge: (sourceId: string, targetId: string) => void;
}

/** Two cards about to merge, and where the target lay when that began. */
export interface Merging {
  readonly sourceId: string;
  readonly targetId: string;
  readonly zone: { top: number; bottom: number; left: number; right: number } | null;
}

const cardElement = (id: string) =>
  document.querySelector<HTMLElement>(`[data-card][data-task-row="${CSS.escape(id)}"]`);

/**
 * The card whose middle lies under the pointer: the middle half of its height, so that the
 * upper and the lower quarter still sort the card in above or below. The card in the hand
 * does not count.
 */
function cardMiddleAt(point: { x: number; y: number }, activeId: string): string | null {
  if (typeof document.elementsFromPoint !== "function") return null;
  for (const element of document.elementsFromPoint(point.x, point.y)) {
    const card = element.closest<HTMLElement>("[data-card][data-task-row]");
    const id = card?.dataset["taskRow"];
    if (!card || !id || id === activeId) continue;
    const box = card.getBoundingClientRect();
    const band = box.height / 4;
    return point.y >= box.top + band && point.y <= box.bottom - band ? id : null;
  }
  return null;
}

/**
 * Whether the pointer is still over the middle of the target. When the two merge the gap
 * closes, and the target may move up or down by it: the place where it lay then counts as
 * well as the place where it lies now.
 */
function insideMerge(point: { x: number; y: number }, merging: Merging): boolean {
  const box = cardElement(merging.targetId)?.getBoundingClientRect();
  if (!box) return false;
  const zone = merging.zone ?? box;
  const band = box.height / 4;
  return (
    point.x >= Math.min(box.left, zone.left) &&
    point.x <= Math.max(box.right, zone.right) &&
    point.y >= Math.min(box.top, zone.top) + band &&
    point.y <= Math.max(box.bottom, zone.bottom) - band
  );
}

/**
 * Dragging tasks within and between the columns of a project (C1, G2), for the board and for
 * the list in sections. The order is stored on the server and is the same for everybody
 * (spec 4.4).
 *
 * While a task is dragged the lanes are a copy of the stored order; when it is dropped the new
 * place goes to the server.
 *
 * @param data columns and tasks as the server stores them; undefined while loading
 * @param layout how the columns lie on the page: side by side on the board, below each other
 *   in the list. The spoken instructions differ.
 * @returns the lanes to show, the props for DndContext and the error of the last move
 */
export function useLaneDrag(
  projectId: string,
  data: BoardInfo | undefined,
  layout: "board" | "list",
  merge?: LaneMerge,
  /**
   * The cards shown, when not all of a column are (a swimlane, C8): places are told among
   * these. The order of the column itself stays the one of all cards.
   */
  shown?: (task: TaskSummary) => boolean,
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // A soft "plop" when a card is picked up, a lower one when it is put down (J6).
  const play = useSound();
  // The board is not asked again while a task is dragged: new data under the hand would
  // redraw the lanes, and a key pressed in that moment would be lost. It is asked afterwards.
  const dragging = useRef(false);
  // Live updates (D6) wait for the end of a drag on this board, as the refresh here does.
  const dragBoard = projectId;
  const refreshWanted = useRef(false);
  const refresh = () => {
    if (dragging.current) {
      refreshWanted.current = true;
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ["board", projectId] });
  };
  const mover = useMoveCard(projectId, refresh);
  const [dragged, setDragged] = useState<Lanes | null>(null);
  // A refused move puts the task back where it was. That builds its row anew, and the handle
  // that had the keyboard focus is gone: the handle at the old place takes the focus over.
  const returned = mover.failedTaskId;
  useEffect(() => {
    if (!returned) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    document.querySelector<HTMLElement>(`[data-drag-handle="${returned}"]`)?.focus();
  }, [returned, data]);
  const sensors = useSensors(
    // A few pixels of slack: a click on a task opens it and is no drag.
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // A long press: a quick swipe scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    // Scrolling that follows the keyboard happens at once, not as an animation: the next
    // arrow key must find the task where the last one put it.
    useSensor(KeyboardSensor, {
      coordinateGetter: boardKeyboardCoordinates,
      scrollBehavior: "auto",
    }),
  );

  // "Zusammenführen" (K14). `middle` is the card whose middle is under the pointer, found by
  // the collision detection; `lastOver` what the card was over before, which stays while it
  // rests on a middle: nothing is sorted then, and the card below does not move away.
  const [merging, setMerging] = useState<Merging | null>(null);
  const mergingNow = useRef<Merging | null>(null);
  const middle = useRef<string | null>(null);
  const lastOver = useRef<string | null>(null);
  const resting = useRef<{ id: string; timer: number } | null>(null);
  const setMerge = (next: Merging | null) => {
    mergingNow.current = next;
    setMerging(next);
  };
  const stopResting = () => {
    if (resting.current) window.clearTimeout(resting.current.timer);
    resting.current = null;
  };
  const endMerge = () => {
    stopResting();
    middle.current = null;
    lastOver.current = null;
    if (mergingNow.current) setMerge(null);
  };
  useEffect(
    () => () => {
      if (resting.current) window.clearTimeout(resting.current.timer);
    },
    [],
  );

  const stored: Lanes = data ? lanesOf(data) : {};
  const lanes = dragged ?? stored;
  const several = (data?.columns.length ?? 0) > 1;
  const titleOf = (id: string) => data?.tasks.find((task) => task.id === id)?.title ?? "";

  /** The order as it will be when the task is dropped where it hovers now. */
  const orderOver = (taskId: string | number, overId: string | number | undefined): Lanes => {
    const id = String(taskId);
    const over = overId === undefined ? id : String(overId);
    return moveWithin(moveAcross(dragged ?? stored, id, over), id, over);
  };
  /** Where a task stands, in words: with the column when there are several. */
  const say = (key: "start" | "over" | "end", order: Lanes, taskId: string | number) => {
    const id = String(taskId);
    const lane = laneOf(order, id) ?? "";
    const seen = (order[lane] ?? []).filter((entry) => {
      if (!shown || entry === id) return true;
      const task = data?.tasks.find((candidate) => candidate.id === entry);
      return task !== undefined && shown(task);
    });
    const place = {
      title: titleOf(id),
      column: data?.columns.find((column) => column.id === lane)?.name ?? "",
      place: seen.indexOf(id) + 1,
      count: seen.length,
    };
    const sentence = several
      ? t(`board.announce.${key}`, place)
      : t(`myDay.announce.${key}`, place);
    // Over a column at or past its limit (C13), the same words as in its head; the card can
    // be put down all the same. Not in a lane: there the column counts only its cards.
    const limit = data?.columns.find((column) => column.id === lane)?.limit ?? null;
    if (key === "start" || shown || limit === null) return sentence;
    const open = (order[lane] ?? []).filter(
      (entry) => data?.tasks.find((task) => task.id === entry)?.done === false,
    ).length;
    if (open < limit) return sentence;
    return `${sentence} ${t(open > limit ? "board.limit.announceOver" : "board.limit.announceReached")}`;
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => say("start", stored, active.id),
    onDragOver: ({ active, over }) => say("over", orderOver(active.id, over?.id), active.id),
    onDragEnd: ({ active, over }) => say("end", orderOver(active.id, over?.id), active.id),
    onDragCancel: ({ active }) => t("board.announce.cancel", { title: titleOf(String(active.id)) }),
  };

  const sorting = boardCollisions(lanes);
  const collisionDetection: CollisionDetection = (args) => {
    const activeId = String(args.active.id);
    const pointer = args.pointerCoordinates;
    const sort = () => {
      const hits = sorting(args);
      lastOver.current = hits[0] ? String(hits[0].id) : null;
      return hits;
    };
    // The keyboard sorts only; it merges through the menu of the task.
    if (!merge || !pointer) {
      middle.current = null;
      return sort();
    }
    const current = mergingNow.current;
    if (current && insideMerge(pointer, current)) {
      middle.current = current.targetId;
      // The card is over itself: its own place, nothing sorted, no gap.
      return [{ id: activeId }];
    }
    const card = cardMiddleAt(pointer, activeId);
    middle.current = card !== null && merge.canMerge(activeId, card) ? card : null;
    if (middle.current === null) return sort();
    return lastOver.current === null ? [] : [{ id: lastOver.current }];
  };

  const context: Partial<ComponentProps<typeof DndContext>> = {
    sensors,
    collisionDetection,
    // Places are known before a drag starts: an arrow key right after picking a task up must
    // not be lost while the tasks are still being measured.
    measuring: { droppable: { strategy: MeasuringStrategy.Always } },
    onDragStart: () => {
      play("pickup");
      dragging.current = true;
      dragStarted(dragBoard);
      // A refresh that is under way is dropped and made up for after the drag.
      refreshWanted.current = queryClient.isFetching({ queryKey: ["board", projectId] }) > 0;
      void queryClient.cancelQueries({ queryKey: ["board", projectId] });
      setDragged(stored);
      endMerge();
    },
    onDragMove: ({ active }) => {
      if (!merge) return;
      const sourceId = String(active.id);
      const card = middle.current;
      if (mergingNow.current) {
        if (card === mergingNow.current.targetId) return;
        // Left the middle: the card sorts in as usual again.
        setMerge(null);
      }
      if (card === null) {
        stopResting();
        return;
      }
      if (resting.current?.id === card) return;
      stopResting();
      const timer = window.setTimeout(() => {
        resting.current = null;
        const box = cardElement(card)?.getBoundingClientRect();
        // The gap closes: the card in the hand is back at its own place for the moment.
        lastOver.current = sourceId;
        setDragged(stored);
        setMerge({
          sourceId,
          targetId: card,
          zone: box ? { top: box.top, bottom: box.bottom, left: box.left, right: box.right } : null,
        });
      }, MERGE_HOLD_MS);
      resting.current = { id: card, timer };
    },
    onDragOver: ({ active, over }: DragOverEvent) => {
      if (!over) return;
      setDragged((order) => moveAcross(order ?? stored, String(active.id), String(over.id)));
    },
    onDragEnd: ({ active, over }: DragEndEvent) => {
      play("drop");
      // On a card the click would open its task.
      swallowNextClick();
      const merged = mergingNow.current;
      endMerge();
      if (merge && merged) {
        // Let go on the other card: nothing moves, the preview of the merge opens.
        setDragged(null);
        dragging.current = false;
        dragEnded(dragBoard);
        if (refreshWanted.current) {
          refreshWanted.current = false;
          refresh();
        }
        merge.onMerge(merged.sourceId, merged.targetId);
        return;
      }
      const id = String(active.id);
      const order = orderOver(id, over?.id);
      setDragged(null);
      dragging.current = false;
      dragEnded(dragBoard);
      const lane = laneOf(order, id);
      const position = lane ? (order[lane]?.indexOf(id) ?? -1) : -1;
      const moved =
        lane !== undefined &&
        position >= 0 &&
        !(laneOf(stored, id) === lane && stored[lane]?.indexOf(id) === position);
      if (moved) {
        // The move asks for the board again once it is stored.
        refreshWanted.current = false;
        mover.move(id, lane, position, order);
      } else if (refreshWanted.current) {
        refreshWanted.current = false;
        refresh();
      }
    },
    onDragCancel: () => {
      swallowNextClick();
      endMerge();
      setDragged(null);
      dragging.current = false;
      dragEnded(dragBoard);
      if (refreshWanted.current) {
        refreshWanted.current = false;
        refresh();
      }
    },
    accessibility: {
      screenReaderInstructions: {
        draggable: t(
          !several
            ? "myDay.dragHelp"
            : layout === "board"
              ? "board.dragHelp"
              : "board.dragHelpList",
        ),
      },
      announcements,
    },
  };
  return { lanes, context, error: mover.error, merging };
}
