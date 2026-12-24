import {
  hasProjectRole,
  type ProjectFieldInfo,
  type ProjectInfo,
  type ProjectRole,
  type TaskSummary,
} from "@hakerl/shared";
import { DndContext } from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CircleCheckIcon,
  ListTodoIcon,
  type LucideIcon,
  PlusIcon,
} from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { type Grouping, groupTasks } from "@/board/filters";
import { useGroupName } from "@/board/group-name";
import { laneOf } from "@/board/lanes";
import { useMoveCard } from "@/board/queries";
import { useLaneDrag } from "@/board/use-lane-drag";
import { useCompactRows } from "@/lib/use-compact-rows";
import { useProjects } from "@/projects/queries";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { useKeepRowFocus } from "@/lib/use-keep-row-focus";
import { useIsPhone } from "@/lib/use-is-phone";

import { MoveMenu } from "./move-menu";
import { placeBefore, useBoard, useCreateTask, useUpdateTask } from "./queries";
import { useOfferMoveUndo } from "./use-move-undo";
import { SortableLane } from "./sortable-lane";
import { type RowMenuExtras, TaskRows } from "./task-row";
import { QuickField } from "@/components/quick-field";
import { entryBody, useParsedEntry } from "./quick-parse";
import { PasteLinesDialog } from "./paste-lines";
import { insertAsLine, pastedBody } from "./paste-state";
import type { PasteAt } from "./pasted-lines";
import { QuickParts } from "./quick-parts";
import { Dock } from "@/layout/dock";
import { EmptyState } from "@/components/empty-state";
import { GroupHead } from "@/components/group-head";

interface TaskListProps {
  projectId: string;
  role: ProjectRole;
  /** What to say while there are no tasks; the inbox has its own words. */
  /** What an empty list says; default are the words for a project. */
  empty?: { icon: LucideIcon; title: string; text: string };
  /** One section per column of the board, as soon as there is more than one column (C2). */
  sections?: boolean;
  /** Which tasks to show (C3); without it, all. */
  visible?: (task: TaskSummary) => boolean;
  /** No ordering by hand: while a filter hides tasks, places could not be told apart. */
  locked?: boolean;
  /** Sections by something else than the column (C3). */
  grouping?: Grouping;
  /** The own fields of the project (A15): the values of a choice name its sections. */
  fields?: readonly ProjectFieldInfo[];
  /**
   * Rows get the button "Verschieben" with the projects and lists as targets (U3); called once
   * a task has moved. Only the inbox asks for it.
   */
  onMoved?: (task: TaskSummary, target: ProjectInfo) => void;
}

/** A section of the list: the tasks of one column, under its name. */
function ColumnSection({
  name,
  count,
  done = false,
  children,
}: {
  name: string;
  count: number;
  /** Marks the section of the done column (C11), in words. */
  done?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <GroupHead
        id={headingId}
        level={3}
        count={count}
        countLabel={t("nav.count", { count })}
        // The sections are told apart by name and number ("Offen 3 Aufgaben").
        countInName
        mark={
          done ? (
            <span className="ml-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 align-middle text-xs font-semibold text-muted-foreground">
              <CircleCheckIcon aria-hidden="true" className="size-3.5" />
              {t("board.doneColumn")}
            </span>
          ) : null
        }
      >
        {name}
      </GroupHead>
      {children}
    </section>
  );
}

/**
 * The tasks of a project as a list (A1, C2): the same data as the board, in the order of the
 * board, in one section per column when the project has several.
 */
export function TaskList({
  projectId,
  role,
  empty,
  sections = false,
  visible,
  locked = false,
  grouping = "column",
  fields = [],
  onMoved,
}: TaskListProps) {
  const { t } = useTranslation();
  const user = useUser();
  const board = useBoard(projectId);
  const offerMoveUndo = useOfferMoveUndo();
  const create = useCreateTask(projectId);
  // Tasks are typed one after the other: the field is free again the moment one is sent.
  // Quick entry (B4): day, time, "@Person" and "!Priorität"; the place is this list.
  const entry = useParsedEntry((read) => create.mutateAsync(entryBody(read)), {
    target: projectId,
    withProjects: false,
  });
  const canEdit = hasProjectRole(role, "EDIT");

  // Ordering by hand (G2): rows are dragged within a list and between the sections.
  const drag = useLaneDrag(projectId, board.data, "list");
  const queryClient = useQueryClient();
  // "Nach oben" and "Nach unten" in the menu of a compact row (V54) move like a drag.
  const stepper = useMoveCard(projectId, () => {
    void queryClient.invalidateQueries({ queryKey: ["board", projectId] });
  });
  const update = useUpdateTask();
  const failure = board.error ?? drag.error ?? update.error;
  const columns = board.data?.columns ?? [];
  // In the order of the board: by place within the column.
  const tasks = [...(board.data?.tasks ?? [])].sort(
    (a, b) => a.position - b.position || a.id.localeCompare(b.id),
  );
  const inSections = sections && columns.length > 1;
  const shown = visible ? tasks.filter(visible) : tasks;
  const sortable = canEdit && !locked;
  const groupName = useGroupName(grouping);
  // A task that is checked off can change its group or leave the filtered list: the focus
  // follows it, or goes to the row at its place, or to the filter button.
  const listHeadingId = useId();
  const phone = useIsPhone();
  const addField = useRef<HTMLInputElement>(null);
  const rows = useKeepRowFocus(
    board.dataUpdatedAt,
    // The last row left (e.g. moved out of the inbox): the field for the next task takes over.
    // With a filter on there is no such field: the filter button takes over, or on a phone,
    // where the filter is an entry of the menu, the button of the menu.
    () =>
      document.querySelector<HTMLElement>("[data-filter-toggle]") ??
      addField.current ??
      document.querySelector<HTMLElement>("[data-project-menu]"),
  );
  const compact = useCompactRows();
  const projects = useProjects();
  /** Moves a task to another project or list, with the way back (U3, V52). */
  const moveTo = onMoved
    ? (task: TaskSummary, target: ProjectInfo) => {
        const place = placeBefore(task, board.data);
        update
          .mutateAsync(
            { id: task.id, changes: { projectId: target.id } },
            {
              onSuccess: () => {
                onMoved(task, target);
              },
            },
          )
          // The way back to the inbox or list it came from (V52), also when the row
          // is gone with the answer.
          .then(
            (moved) => {
              offerMoveUndo(task.title, place, moved);
            },
            () => undefined,
          );
      }
    : undefined;
  /** "Verschieben" at the end of a row (U3). The row that takes the place gets the focus. */
  const moveAction = moveTo
    ? (task: TaskSummary) => (
        <MoveMenu
          task={task}
          onChoose={(target) => {
            moveTo(task, target);
          }}
        />
      )
    : undefined;
  /** On a phone "Verschieben" stands in the menu of the row (V54). */
  const moveMenu = (task: TaskSummary): RowMenuExtras =>
    moveTo
      ? {
          move: {
            targets: (projects.data ?? []).filter(
              (project) => project.id !== task.projectId && hasProjectRole(project.role, "EDIT"),
            ),
            onChoose: (target) => {
              moveTo(task, target);
            },
          },
        }
      : {};
  /** Compact, rows move up and down from their menu too, without dragging (V54). */
  const stepMenu = (task: TaskSummary): RowMenuExtras => {
    const lane = laneOf(drag.lanes, task.id);
    const ids = lane ? (drag.lanes[lane] ?? []) : [];
    const index = ids.indexOf(task.id);
    const step = (by: -1 | 1) => {
      const to = index + by;
      if (!lane || index < 0 || to < 0 || to >= ids.length) return;
      const moved = [...ids];
      moved.splice(to, 0, ...moved.splice(index, 1));
      stepper.move(task.id, lane, to, { ...drag.lanes, [lane]: moved });
    };
    return {
      ...moveMenu(task),
      entries: [
        ...(index > 0
          ? [
              {
                label: t("tasks.moveUp"),
                icon: ArrowUpIcon,
                onSelect: () => {
                  step(-1);
                },
              },
            ]
          : []),
        ...(index >= 0 && index < ids.length - 1
          ? [
              {
                label: t("tasks.moveDown"),
                icon: ArrowDownIcon,
                onSelect: () => {
                  step(1);
                },
              },
            ]
          : []),
      ],
    };
  };
  const byId = new Map(tasks.map((task) => [task.id, task]));
  /** The tasks of a column as shown right now: while a row is dragged, where it hovers. */
  const laneTasks = (columnId: string) =>
    (drag.lanes[columnId] ?? []).flatMap((id) => byId.get(id) ?? []);

  // Several lines pasted at once (B8): the question before they become tasks here.
  const [pasted, setPasted] = useState<{ lines: string[]; at: PasteAt } | null>(null);
  // The line and, below it, what it understood (B4).
  const line = (
    <div className="flex flex-col gap-2">
      <QuickField
        ref={addField}
        label={t("tasks.addLabel")}
        placeholder={t("tasks.addPlaceholder")}
        value={entry.text}
        onChange={entry.setText}
        onSubmit={entry.submit}
        onPasteLines={(lines, at) => {
          setPasted({ lines, at });
        }}
      />
      <QuickParts entry={entry.parsed} onDismiss={entry.dismiss} />
      {pasted ? (
        <PasteLinesDialog
          lines={pasted.lines}
          options={{ target: projectId, withProjects: false }}
          place={{ kind: "list" }}
          create={(task) => create.mutateAsync(pastedBody(task))}
          onCancel={() => {
            setPasted(null);
          }}
          onDone={() => {
            setPasted(null);
          }}
          onInsertAsLine={(text) => {
            entry.setText(insertAsLine(pasted.at, text));
            setPasted(null);
          }}
          returnFocus={() => addField.current}
        />
      ) : null}
    </div>
  );

  return (
    <section aria-labelledby={listHeadingId} className="flex flex-col gap-3">
      {/* The heading of the list has the look of every group (V42), with its number of tasks. */}
      <GroupHead id={listHeadingId} count={tasks.length}>
        {t("tasks.heading")}
      </GroupHead>
      <FormError
        message={
          entry.failed
            ? t("errors.entryNotSaved", {
                text: entry.failed.text,
                reason: errorMessage(t, entry.failed.error),
              })
            : failure
              ? errorMessage(t, failure)
              : null
        }
      />
      {canEdit && !locked ? (
        // The line for a new task: at the top in a wide window, above the bottom bar on a
        // phone (V37). Enter adds, and the line keeps the focus.
        phone ? (
          <Dock>{line}</Dock>
        ) : (
          line
        )
      ) : null}
      {board.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {board.data?.tasks.length === 0 ? (
        <EmptyState
          icon={empty?.icon ?? ListTodoIcon}
          level={3}
          title={empty?.title ?? t("empty.tasks.title")}
          text={
            empty?.text ??
            (canEdit
              ? // With a filter on there is no field to point at; the line above says why.
                locked
                ? undefined
                : t("empty.tasks.text")
              : t("empty.tasks.textReadOnly"))
          }
          action={
            canEdit && !locked ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  addField.current?.focus();
                }}
              >
                <PlusIcon aria-hidden="true" />
                {t("empty.newTask")}
              </Button>
            ) : null
          }
        />
      ) : null}
      <div ref={rows} className="flex flex-col gap-3">
        {shown.length === 0 && tasks.length > 0 ? (
          // The filter lets nothing through: said once, without a row of empty sections.
          <p className="text-muted-foreground">{t("board.filter.nothing")}</p>
        ) : grouping !== "column" ? (
          // Grouped by person, label, priority, due date or customer (C3).
          groupTasks(shown, grouping, new Date(), user.timezone, fields).map((group) => (
            <ColumnSection key={group.key} name={groupName(group)} count={group.tasks.length}>
              <TaskRows
                tasks={group.tasks}
                canEdit={() => canEdit}
                compact={compact}
                menu={moveMenu}
              />
            </ColumnSection>
          ))
        ) : sortable ? (
          // Who may edit orders the tasks by hand; the order is the one of the board.
          <DndContext {...drag.context}>
            {inSections
              ? columns.map((column) => {
                  const inColumn = laneTasks(column.id);
                  return (
                    <ColumnSection
                      key={column.id}
                      name={column.name}
                      count={inColumn.length}
                      done={column.done}
                    >
                      <SortableLane
                        laneId={column.id}
                        tasks={inColumn}
                        update={update}
                        action={moveAction}
                        compact={compact}
                        menu={stepMenu}
                      />
                    </ColumnSection>
                  );
                })
              : columns
                  .slice(0, 1)
                  .map((column) =>
                    tasks.length > 0 ? (
                      <SortableLane
                        key={column.id}
                        laneId={column.id}
                        tasks={laneTasks(column.id)}
                        update={update}
                        action={moveAction}
                        compact={compact}
                        menu={stepMenu}
                      />
                    ) : null,
                  )}
          </DndContext>
        ) : inSections ? (
          columns.map((column) => {
            const inColumn = shown.filter((task) => task.columnId === column.id);
            return (
              <ColumnSection
                key={column.id}
                name={column.name}
                count={inColumn.length}
                done={column.done}
              >
                {inColumn.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("board.emptyColumn")}</p>
                ) : null}
                <TaskRows
                  tasks={inColumn}
                  canEdit={() => canEdit}
                  compact={compact}
                  menu={moveMenu}
                />
              </ColumnSection>
            );
          })
        ) : (
          <TaskRows tasks={shown} canEdit={() => canEdit} compact={compact} menu={moveMenu} />
        )}
      </div>
    </section>
  );
}
