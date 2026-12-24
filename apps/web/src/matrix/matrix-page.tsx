import {
  hasProjectRole,
  type Quadrant,
  QUADRANTS,
  quadrantChange,
  quadrantOf,
  type TaskDetails,
  type ViewTask,
} from "@hakerl/shared";
import {
  type Announcements,
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, Grid2x2Icon, PlusIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { GroupHead } from "@/components/group-head";
import { dragEnded, dragStarted } from "@/board/drag-registry";
import { Button } from "@/components/ui/button";
import { useSound } from "@/effects/use-sound";
import { useOpenQuickAdd } from "@/layout/shell-context";
import { useOfferUndo } from "@/layout/undo-context";
import { useIsPhone } from "@/lib/use-is-phone";
import { swallowNextClick } from "@/lib/swallow-click";
import { cn } from "@/lib/utils";
import { afterTaskUpdate, useUpdateTask, VIEWS_KEY } from "@/tasks/queries";
import { projectContext } from "@/tasks/row-context";
import { type RowMenuExtras, TaskRowBody } from "@/tasks/task-row";
import { HeaderActions } from "@/layout/header-actions";
import { PrintButton } from "@/print/print-button";

const MATRIX_KEY = [...VIEWS_KEY, "matrix"] as const;

const canEdit = (task: ViewTask) => hasProjectRole(task.role, "EDIT");

/** What moving between fields changes: star and priority, nothing else. */
type MatrixChange = ReturnType<typeof quadrantChange>;

const ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-well";

/**
 * Moves tasks between the fields of the matrix (B10): star and priority change for everybody,
 * at once in the cache of the matrix; a notice says what changed and offers the way back.
 */
function useMatrixMove() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const offerUndo = useOfferUndo();
  // The row the keyboard follows into its new field.
  const follow = useRef<string | null>(null);
  /** The row the keyboard follows into its new field, once; then nothing. Stable. */
  const takeFollow = useCallback(() => {
    const id = follow.current;
    follow.current = null;
    return id;
  }, []);
  const save = useMutation({
    // Live updates of the matrix wait while a move is on its way (use-live-updates.ts).
    mutationKey: ["board-move", "matrix"],
    mutationFn: ({ id, changes }: { id: string; changes: MatrixChange }) =>
      api<TaskDetails>(`/tasks/${id}`, { method: "PATCH", body: changes }),
    onMutate: ({ id, changes }) => {
      queryClient.setQueryData<ViewTask[]>(MATRIX_KEY, (rows) =>
        rows?.map((row) => (row.id === id ? { ...row, ...changes } : row)),
      );
    },
    onSuccess: (task, { changes }) => afterTaskUpdate(queryClient, task, changes),
    onError: () => queryClient.invalidateQueries({ queryKey: MATRIX_KEY }),
  });

  /** The change in words: "Stern gesetzt, Priorität Mittel". */
  const words = (changes: MatrixChange) =>
    [
      ...(changes.starred === undefined
        ? []
        : [t(changes.starred ? "matrix.starSet" : "matrix.starRemoved")]),
      ...(changes.priority === undefined
        ? []
        : [
            t("matrix.priority", {
              value: t(`tasks.priority.${changes.priority}`),
            }),
          ]),
    ].join(", ");

  const apply = (task: ViewTask, changes: MatrixChange) => {
    if (Object.keys(changes).length === 0) return;
    const before = {
      ...(changes.starred === undefined ? {} : { starred: task.starred }),
      ...(changes.priority === undefined ? {} : { priority: task.priority }),
    };
    follow.current = task.id;
    save.mutate({ id: task.id, changes });
    const field = quadrantOf({ ...task, ...changes });
    offerUndo({
      text: t("matrix.moved", {
        title: task.title,
        field: t(`matrix.field.${field}`),
        changes: words(changes),
      }),
      undo: () => {
        follow.current = task.id;
        return save.mutateAsync({ id: task.id, changes: before });
      },
    });
  };

  return {
    error: save.error,
    takeFollow,
    /** Into a field, from the menu "Einordnen in" or by dragging. */
    place: (task: ViewTask, quadrant: Quadrant) => {
      apply(task, quadrantChange(task, quadrant));
    },
    /** The star of a row: important or not, and so another field. */
    star: (task: ViewTask, starred: boolean) => {
      apply(task, task.starred === starred ? {} : { starred });
    },
  };
}

/** The menu "Einordnen in" of a row: the four fields, a check at the one it is in. */
function PlaceMenu({
  task,
  onPlace,
}: {
  task: ViewTask;
  onPlace: (task: ViewTask, quadrant: Quadrant) => void;
}) {
  const { t } = useTranslation();
  const current = quadrantOf(task);
  // After a choice the row moves to another field: the page puts the focus there, the menu
  // does not take it back to its old place.
  const chosen = useRef(false);
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button
          type="button"
          variant="icon"
          data-quadrant-menu={task.id}
          aria-label={t("matrix.place", { title: task.title })}
        >
          <Grid2x2Icon aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          onCloseAutoFocus={(event) => {
            if (!chosen.current) return;
            chosen.current = false;
            event.preventDefault();
          }}
          className="z-50 flex min-w-56 flex-col rounded-lg border bg-card p-1.5 text-foreground shadow-float"
        >
          <DropdownMenu.Label className="px-3 py-1.5 text-sm text-muted-foreground">
            {t("matrix.placeIn")}
          </DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            value={current}
            onValueChange={(value) => {
              const quadrant = QUADRANTS.find((entry) => entry === value);
              if (!quadrant || quadrant === current) return;
              chosen.current = true;
              onPlace(task, quadrant);
            }}
          >
            {QUADRANTS.map((quadrant) => (
              <DropdownMenu.RadioItem key={quadrant} value={quadrant} className={ITEM}>
                {t(`matrix.field.${quadrant}`)}
                <DropdownMenu.ItemIndicator className="ml-auto text-primary">
                  <CheckIcon aria-hidden="true" className="size-4.5" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * A row of the matrix: like the rows of every view, and with the mouse or a long press it can be
 * dragged into another field. Rows the user may not change stay where they are.
 */
function MatrixRow({
  task,
  update,
  compact,
  onStar,
  action,
  menu,
}: {
  task: ViewTask;
  update: ReturnType<typeof useUpdateTask>;
  compact: boolean;
  onStar: (task: ViewTask, starred: boolean) => void;
  action: (task: ViewTask) => ReactNode;
  menu: (task: ViewTask) => RowMenuExtras;
}) {
  const editable = canEdit(task);
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: task.id,
    disabled: !editable,
  });
  return (
    <li
      ref={setNodeRef}
      {...(editable ? listeners : {})}
      data-task-row={task.id}
      className={cn(
        "flex touch-pan-y flex-wrap items-center gap-x-2 border-b",
        isDragging && "opacity-40",
      )}
    >
      <TaskRowBody
        task={task}
        editable={editable}
        context={projectContext}
        update={update}
        compact={compact}
        menu={menu}
        action={action}
        onStar={onStar}
      />
    </li>
  );
}

/** One field of the matrix: its name and number, both properties in words, and its rows. */
function Field({
  quadrant,
  tasks,
  move,
  update,
  compact,
}: {
  quadrant: Quadrant;
  tasks: readonly ViewTask[];
  move: ReturnType<typeof useMatrixMove>;
  update: ReturnType<typeof useUpdateTask>;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  // The whole field takes a dragged row; under the pointer it is outlined (design guide).
  const { setNodeRef, isOver } = useDroppable({ id: quadrant });
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={headingId}
      data-quadrant={quadrant}
      data-over={isOver ? "" : undefined}
      className={cn(
        "-m-2 flex min-w-0 flex-col gap-2 rounded-lg p-2",
        isOver && "bg-well ring-2 ring-primary",
      )}
    >
      <div className="flex flex-col">
        <GroupHead
          id={headingId}
          count={tasks.length}
          countLabel={t("nav.count", { count: tasks.length })}
        >
          {t(`matrix.field.${quadrant}`)}
        </GroupHead>
        <p className="text-sm text-muted-foreground">{t(`matrix.traits.${quadrant}`)}</p>
      </div>
      {tasks.length === 0 ? (
        // Empty, the field stays a target for a dragged task.
        <p className="flex min-h-22 items-center rounded-lg bg-well px-3 text-muted-foreground">
          {t("matrix.nothing")}
        </p>
      ) : (
        <ul className="@container flex flex-col">
          {tasks.map((task) => (
            <MatrixRow
              key={task.id}
              task={task}
              update={update}
              compact={compact}
              onStar={move.star}
              action={(entry) => <PlaceMenu task={entry} onPlace={move.place} />}
              menu={(entry) => ({
                entries: QUADRANTS.filter((other) => other !== quadrantOf(entry)).map((other) => ({
                  label: t("matrix.placeInField", { field: t(`matrix.field.${other}`) }),
                  icon: Grid2x2Icon,
                  onSelect: () => {
                    move.place(entry, other);
                  },
                })),
              })}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The Eisenhower matrix (B10, design guide "Matrix"): the open tasks of the user in four
 * fields, by star and priority "Hoch". Two columns from 720 px of room, else one below the
 * other in the same order.
 */
export function MatrixPage() {
  const { t } = useTranslation();
  const phone = useIsPhone();
  const openQuickAdd = useOpenQuickAdd();
  const tasks = useQuery({
    queryKey: MATRIX_KEY,
    queryFn: () => api<ViewTask[]>("/views/matrix"),
  });
  const move = useMatrixMove();
  const { takeFollow } = move;
  const update = useUpdateTask();
  const play = useSound();
  const sensors = useSensors(
    // A few pixels of slack: a click opens the task and is no drag.
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // A long press: a quick swipe scrolls. The keyboard uses "Einordnen in".
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );
  const [dragging, setDragging] = useState<ViewTask | null>(null);
  const taskOf = (id: string | number) => tasks.data?.find((task) => task.id === String(id));
  const quadrantNamed = (id: string | number | undefined) =>
    QUADRANTS.find((quadrant) => quadrant === id);
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("matrix.announce.start", { title: taskOf(active.id)?.title }),
    onDragOver: ({ over }) => {
      const quadrant = quadrantNamed(over?.id);
      return quadrant
        ? t("matrix.announce.over", {
            field: t(`matrix.field.${quadrant}`),
            traits: t(`matrix.spoken.${quadrant}`),
          })
        : undefined;
    },
    onDragEnd: ({ active, over }) => {
      const quadrant = quadrantNamed(over?.id);
      const title = taskOf(active.id)?.title;
      return quadrant
        ? t("matrix.announce.end", { title, field: t(`matrix.field.${quadrant}`) })
        : t("matrix.announce.cancel", { title });
    },
    onDragCancel: ({ active }) => t("matrix.announce.cancel", { title: taskOf(active.id)?.title }),
  };

  // The keyboard follows a moved row into its new field.
  useEffect(() => {
    const id = takeFollow();
    if (!id) return;
    const row = document.querySelector<HTMLElement>(`[data-task-row="${id}"]`);
    // The menu "Einordnen" of a wide row, else the menu of a compact row, else its link.
    const target = [`[data-quadrant-menu="${id}"]`, "[data-row-menu]", "a"]
      .map((selector) => row?.querySelector<HTMLElement>(selector))
      .find(Boolean);
    target?.focus();
  }, [tasks.data, takeFollow]);

  const byQuadrant = (quadrant: Quadrant) =>
    (tasks.data ?? []).filter((task) => quadrantOf(task) === quadrant);

  return (
    <div className="flex flex-col gap-6">
      {phone ? null : (
        <HeaderActions>
          <PrintButton />
        </HeaderActions>
      )}
      <p className="text-muted-foreground">{t("matrix.intro")}</p>
      <FormError
        message={
          tasks.error
            ? errorMessage(t, tasks.error)
            : move.error
              ? errorMessage(t, move.error)
              : null
        }
      />
      {tasks.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {tasks.data?.length === 0 ? (
        <EmptyState
          icon={Grid2x2Icon}
          title={t("matrix.emptyTitle")}
          text={t("matrix.emptyText")}
          action={
            <Button type="button" variant="secondary" onClick={openQuickAdd}>
              <PlusIcon aria-hidden="true" />
              {t("empty.newTask")}
            </Button>
          }
        />
      ) : tasks.data ? (
        <DndContext
          sensors={sensors}
          // The field under the pointer, not the one a long row overlaps most.
          collisionDetection={pointerWithin}
          accessibility={{ announcements }}
          onDragStart={({ active }) => {
            setDragging(taskOf(active.id) ?? null);
            dragStarted("matrix");
            play("pickup");
          }}
          onDragCancel={() => {
            setDragging(null);
            dragEnded("matrix");
          }}
          onDragEnd={({ active, over }) => {
            const task = taskOf(active.id);
            const quadrant = quadrantNamed(over?.id);
            // Within its own field nothing changes: the order comes from the due dates. The
            // move is on its way before the drag counts as over: live updates wait for it.
            if (task && quadrant && quadrant !== quadrantOf(task)) move.place(task, quadrant);
            setDragging(null);
            dragEnded("matrix");
            play("drop");
            // The click the browser sends after a drop opens nothing.
            swallowNextClick();
          }}
        >
          <div className="@container">
            <div className="grid grid-cols-1 gap-x-8 gap-y-8 @[45rem]:grid-cols-2">
              {QUADRANTS.map((quadrant) => (
                <Field
                  key={quadrant}
                  quadrant={quadrant}
                  tasks={byQuadrant(quadrant)}
                  move={move}
                  update={update}
                  compact={phone}
                />
              ))}
            </div>
          </div>
          {/* The row in the hand: a small card at the pointer. */}
          <DragOverlay dropAnimation={null}>
            {dragging ? (
              <div className="max-w-72 truncate rounded-lg border bg-card px-3 py-2 font-medium shadow-float">
                {dragging.title}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      ) : null}
    </div>
  );
}
