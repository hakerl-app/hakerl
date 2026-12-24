import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { TaskSummary } from "@hakerl/shared";
import { GripVerticalIcon } from "lucide-react";
import type { MouseEvent, ReactNode, TouchEvent } from "react";
import { useTranslation } from "react-i18next";

import type { ColumnDropData } from "@/board/board-dnd";
import { cn } from "@/lib/utils";

import type { useUpdateTask } from "./queries";
import { pointerListener } from "./pointer-listener";
import { SelectBox } from "@/selection/selection";
import { useSelection } from "@/selection/selection-context";

import { minuteNow } from "./still";
import { type RowMenuExtras, StillTaskRowBody } from "./task-row";

type UpdateTask = ReturnType<typeof useUpdateTask>;
/** One more control at the end of a row, e.g. "Verschieben" in the inbox (U3). */
type RowAction = ((task: TaskSummary) => ReactNode) | undefined;
/** More of the menu of a compact row (V54). */
type RowMenu = ((task: TaskSummary) => RowMenuExtras) | undefined;

/** A row of a list that can be moved by hand: a handle, then the usual row of a task. */
function SortableTaskRow({
  task,
  update,
  action,
  compact,
  menu,
}: {
  task: TaskSummary;
  update: UpdateTask;
  action: RowAction;
  compact: boolean;
  menu: RowMenu;
}) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, attributes: { roleDescription: t("myDay.sortable") } });
  const choosing = useSelection()?.selecting ?? false;
  return (
    <li
      ref={setNodeRef}
      data-task-row={task.id}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex items-start border-b",
        // The row in the hand lies above the others and is outlined, not only tinted.
        isDragging && "relative z-10 rounded-md bg-(--page) outline-2 outline-primary",
      )}
    >
      {/* While choosing (G4) the box stands where the handle stands; nothing is dragged. */}
      {choosing ? (
        <SelectBox id={task.id} title={task.title} />
      ) : compact ? null : (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          data-drag-handle={task.id}
          aria-label={t("myDay.move", { title: task.title })}
          className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground"
        >
          <GripVerticalIcon aria-hidden="true" className="size-5" />
        </button>
      )}
      <div
        // Compact (V54), a long press on the row picks it up, as on the board.
        {...(compact
          ? {
              ref: setActivatorNodeRef,
              onMouseDown: (event: MouseEvent) => {
                pointerListener(listeners, "onMouseDown")?.(event);
              },
              onTouchStart: (event: TouchEvent) => {
                pointerListener(listeners, "onTouchStart")?.(event);
              },
            }
          : {})}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2"
      >
        <StillTaskRowBody
          minute={minuteNow()}
          task={task}
          editable
          update={update}
          action={action}
          compact={compact}
          menu={menu}
        />
      </div>
    </li>
  );
}

interface SortableLaneProps {
  /** The column the rows belong to; rows dropped here move into it. */
  laneId: string;
  tasks: readonly TaskSummary[];
  update: UpdateTask;
  action?: RowAction;
  /** Rows on a phone or under a finger (V54): no handle, one menu. */
  compact?: boolean;
  /** What else the menu of a compact row holds. */
  menu?: RowMenu;
}

/**
 * The tasks of one column as a list ordered by hand (G2). Rows are moved at their handle: with
 * the mouse, with a finger after a long press, or with the keyboard. The list also takes rows
 * from the other lists of the page, also while it is empty.
 */
export function SortableLane({
  laneId,
  tasks,
  update,
  action,
  compact = false,
  menu,
}: SortableLaneProps) {
  const data: ColumnDropData = { type: "column", count: tasks.length };
  const { setNodeRef } = useDroppable({ id: laneId, data });
  return (
    <SortableContext
      // Named after the column: the keyboard asks a row which column it lies in.
      id={laneId}
      items={tasks.map((task) => task.id)}
      strategy={verticalListSortingStrategy}
    >
      {/* The list is a container: rows lay themselves out by its width. */}
      <ul
        ref={setNodeRef}
        className={cn(
          "@container flex min-h-11 flex-col",
          tasks.length === 0 && "rounded-md border border-dashed",
        )}
      >
        {tasks.map((task) => (
          <SortableTaskRow
            key={task.id}
            task={task}
            update={update}
            action={action}
            compact={compact}
            menu={menu}
          />
        ))}
      </ul>
    </SortableContext>
  );
}
