import {
  type ColumnInfo,
  hasProjectRole,
  type ProjectFieldInfo,
  type ProjectRole,
  type TaskSummary,
} from "@hakerl/shared";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  Columns3Icon,
  ListTodoIcon,
  MessageSquareIcon,
  PaperclipIcon,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { type KeyboardEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { Avatar } from "@/components/avatar";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Check } from "@/components/ui/checkbox";
import { SelectBox } from "@/selection/selection";
import { useSelection } from "@/selection/selection-context";
import { describeDay } from "@/lib/day-text";
import { formatDuration } from "@/lib/duration";
import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";
import { useProjectFields } from "@/projects/fields-query";
import { DeadlineLabel } from "@/tasks/deadline-label";
import { DueLabel } from "@/tasks/due-label";
import { LabelChip } from "@/tasks/label-chip";
import { MilestoneMark } from "@/tasks/milestone-mark";
import { PercentProgress, SubtaskProgress } from "@/tasks/progress";
import { shownValue, useBoard, useUpdateTask } from "@/tasks/queries";
import { QuickEditButton } from "@/tasks/quick-edit";
import { TaskLink } from "@/tasks/task-link";
import { useCheck } from "@/tasks/use-check";

import {
  fieldColumn,
  isFieldColumn,
  isSummed,
  nextSort,
  orderedColumns,
  readShownColumns,
  readSort,
  type ShownColumn,
  type SortKey,
  sortRows,
  storeShownColumns,
  TABLE_COLUMNS,
  type TableSort,
  toggleColumn,
  withSort,
} from "./table-columns";
import { columnLabel, fieldCellText, sumText } from "./table-text";

interface TaskTableProps {
  projectId: string;
  role: ProjectRole;
  /** Hides the tasks that do not pass the filter (C3). */
  visible?: ((task: TaskSummary) => boolean) | undefined;
}

const itemClass =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-muted";

/**
 * The tasks of a project as a table (C6), on the data of the board: a click on the head of a
 * column sorts by it (up, down, back to the order of the board), "Spalten" shows and hides
 * columns. The title always stands first and stays in place while the table rolls sideways.
 */
export function TaskTable({ projectId, role, visible }: TaskTableProps) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const [params, setParams] = useSearchParams();
  const board = useBoard(projectId);
  const fields = useProjectFields(projectId).data ?? [];
  const update = useUpdateTask();
  const [choice, setChoice] = useState<ShownColumn[]>(readShownColumns);
  const shown = orderedColumns(choice, fields);
  const canEdit = hasProjectRole(role, "EDIT");
  const sort = readSort(params);
  const choosing = useSelection()?.selecting ?? false;

  if (board.isPending) return <p role="status">{t("common.loading")}</p>;
  const data = board.data;
  if (!data) return null;
  const tasks = visible ? data.tasks.filter(visible) : data.tasks;
  const rows = sortRows(tasks, data.columns, sort, user.timezone, fields);

  const toggle = (column: ShownColumn, on: boolean) => {
    const next = toggleColumn(choice, column, on);
    setChoice(next);
    storeShownColumns(next);
  };
  const menuItem = (column: ShownColumn) => (
    <DropdownMenu.CheckboxItem
      key={column}
      className={itemClass}
      checked={shown.includes(column)}
      onCheckedChange={(on) => {
        toggle(column, on);
      }}
      // The menu stays open: several columns are usually chosen at once.
      onSelect={(event) => {
        event.preventDefault();
      }}
    >
      {columnLabel(column, fields, t)}
      <DropdownMenu.ItemIndicator className="ml-auto text-primary">
        <CheckIcon aria-hidden="true" className="size-4.5" />
      </DropdownMenu.ItemIndicator>
    </DropdownMenu.CheckboxItem>
  );
  const sortBy = (key: SortKey) => {
    setParams(withSort(params, nextSort(sort, key)), { replace: true });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            <Button type="button" variant="secondary">
              <Columns3Icon aria-hidden="true" />
              {t("board.table.columns")}
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              // With the own fields (A15) the list can be taller than the window: it rolls.
              className="z-50 flex max-h-(--radix-dropdown-menu-content-available-height) min-w-56 flex-col overflow-y-auto rounded-lg border bg-card p-1.5 text-foreground shadow-float"
            >
              {TABLE_COLUMNS.map(menuItem)}
              {/* The own fields of the project (A15), after the fixed columns. */}
              {fields.length > 0 ? (
                <DropdownMenu.Group>
                  <DropdownMenu.Separator className="my-1 h-px bg-border" />
                  <DropdownMenu.Label className="px-3 pt-1.5 pb-1 text-sm font-semibold text-muted-foreground">
                    {t("board.table.ownFields")}
                  </DropdownMenu.Label>
                  {fields.map((field) => menuItem(fieldColumn(field.id)))}
                </DropdownMenu.Group>
              ) : null}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
      {rows.length === 0 ? (
        <EmptyState
          icon={ListTodoIcon}
          level={3}
          title={t("empty.tasks.title")}
          text={visible ? undefined : t("board.table.emptyText")}
        />
      ) : (
        <div
          role="region"
          aria-label={t("board.table.label")}
          // The region rolls by itself; the keyboard reaches it through the links in it.
          // "relative": the texts for screen readers in the cells are placed out of the flow
          // and must roll with the table, not widen the page.
          className="relative overflow-x-auto"
          onFocusCapture={(event) => {
            keepBesideSticky(event.currentTarget, event.target);
          }}
        >
          <table className="w-full border-separate border-spacing-0 text-left">
            <thead>
              <tr>
                {choosing ? (
                  <th scope="col" className="w-11 border-b px-0 py-2">
                    <span className="sr-only">{t("selection.bar")}</span>
                  </th>
                ) : null}
                {shown.includes("done") ? (
                  <th scope="col" className="w-11 border-b px-0 py-2">
                    <span className="sr-only">{t("board.table.head.done")}</span>
                  </th>
                ) : null}
                <SortHead
                  name="title"
                  label={t("board.table.head.title")}
                  sort={sort}
                  onSort={sortBy}
                  sticky
                />
                {shown
                  .filter((column) => column !== "done")
                  .map((column) => (
                    <SortHead
                      key={column}
                      name={column}
                      label={columnLabel(column, fields, t)}
                      sort={sort}
                      onSort={sortBy}
                    />
                  ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((task) => (
                <Row
                  key={task.id}
                  task={task}
                  columns={data.columns}
                  shown={shown}
                  fields={fields}
                  editable={canEdit}
                  update={update}
                />
              ))}
            </tbody>
            {/* The sums of the shown rows (A16, A15), when a column adds up. */}
            {shown.some((column) => isSummed(column, fields)) ? (
              <tfoot data-table-sum>
                <tr>
                  {choosing ? <td className="border-t" /> : null}
                  {shown.includes("done") ? <td className="border-t" /> : null}
                  <th
                    scope="row"
                    className="sticky left-0 border-t bg-(--page) px-3 py-1.5 text-left font-semibold"
                  >
                    {t("board.table.sum")}
                  </th>
                  {shown
                    .filter((column) => column !== "done")
                    .map((column) => (
                      <td
                        key={column}
                        className="border-t px-3 py-1.5 font-semibold whitespace-nowrap"
                      >
                        {isSummed(column, fields) ? sumText(rows, column, t, i18n.language) : null}
                      </td>
                    ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}
    </div>
  );
}

/** Arrow up and down on a title go to the title of the row above or below. */
function moveFocus(event: KeyboardEvent<HTMLAnchorElement>) {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const row = (event.target as HTMLElement).closest("tr");
  const next = event.key === "ArrowUp" ? row?.previousElementSibling : row?.nextElementSibling;
  const title = next?.querySelector<HTMLElement>("[data-table-title]");
  if (!title) return;
  event.preventDefault();
  title.focus();
}

function SortHead({
  name,
  label,
  sort,
  onSort,
  sticky = false,
}: {
  name: SortKey;
  label: string;
  sort: TableSort | null;
  onSort: (key: SortKey) => void;
  sticky?: boolean;
}) {
  const { t } = useTranslation();
  const direction = sort?.key === name ? sort.direction : null;
  const Arrow = direction === "desc" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <th
      scope="col"
      aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"}
      className={cn(
        // The look of a quiet button (Gestaltung 2): the head of a column is one.
        "border-b px-1 py-1 font-medium whitespace-nowrap text-muted-foreground",
        sticky && "sticky left-0 z-10 bg-(--page)",
      )}
    >
      <Button
        type="button"
        variant="plain"
        tone="quiet"
        className="gap-1"
        onClick={() => {
          onSort(name);
        }}
      >
        <span aria-hidden="true" data-head-label>
          {label}
        </span>
        <Arrow aria-hidden="true" className={cn("size-3.5", direction === null && "invisible")} />
        <span className="sr-only">
          {direction === null
            ? label
            : t(direction === "asc" ? "board.table.sortedAsc" : "board.table.sortedDesc", {
                name: label,
              })}
        </span>
      </Button>
    </th>
  );
}

function Row({
  task,
  columns,
  shown,
  fields,
  editable,
  update,
}: {
  task: TaskSummary;
  columns: readonly ColumnInfo[];
  shown: readonly ShownColumn[];
  fields: readonly ProjectFieldInfo[];
  editable: boolean;
  update: ReturnType<typeof useUpdateTask>;
}) {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const check = useCheck(update);
  const done = shownValue(update, task, "done");
  const choosing = useSelection()?.selecting ?? false;
  const cell = "border-b px-3 py-1.5 align-middle";
  return (
    <tr data-task-row={task.id} className="hover:bg-muted/50">
      {/* While choosing (G4): the box in front, for tasks the user may change. */}
      {choosing ? (
        <td className="w-11 border-b p-0 align-middle">
          {editable ? <SelectBox id={task.id} title={task.title} /> : null}
        </td>
      ) : null}
      {shown.includes("done") ? (
        <td className="w-11 border-b p-0 align-middle">
          <Check
            className="m-1.5"
            aria-label={t("tasks.doneLabel", { title: task.title })}
            checked={done}
            disabled={!editable}
            aria-disabled={update.isPending || undefined}
            onChange={(event) => {
              check(task, event.target.checked);
            }}
          />
        </td>
      ) : null}
      <th
        scope="row"
        className="sticky left-0 border-b bg-(--page) px-1 py-0 text-left align-middle font-medium"
      >
        <span className="flex items-center">
          <TaskLink
            taskId={task.id}
            data-table-title
            onKeyDown={moveFocus}
            className={cn(
              "flex min-h-11 max-w-90 min-w-48 flex-1 items-center rounded-md px-2",
              done && "text-muted-foreground line-through",
            )}
          >
            <span className="line-clamp-2">
              {task.milestone ? <MilestoneMark /> : null}
              {task.title}
            </span>
          </TaskLink>
          {editable ? <QuickEditButton task={task} /> : null}
        </span>
      </th>
      {shown.map((column) => {
        if (isFieldColumn(column)) {
          return (
            <td key={column} className={cn(cell, "text-sm")}>
              <span className="line-clamp-2 max-w-60 break-words">
                {fieldCellText(task, column, fields, i18n.language)}
              </span>
            </td>
          );
        }
        switch (column) {
          case "done":
            return null;
          case "column":
            return (
              <td key={column} className={cn(cell, "whitespace-nowrap")}>
                {columns.find((entry) => entry.id === task.columnId)?.name}
              </td>
            );
          case "assignees":
            return (
              <td key={column} className={cell}>
                <span className="flex items-center gap-1.5">
                  <span className="flex shrink-0 -space-x-1">
                    {task.assignees.map((person) => (
                      <Avatar
                        key={person.id}
                        name={person.name}
                        initials={person.initials}
                        decorative
                      />
                    ))}
                  </span>
                  <span className="text-sm whitespace-nowrap">
                    {task.assignees.map((person) => person.name).join(", ")}
                  </span>
                </span>
              </td>
            );
          case "start":
            return (
              <td key={column} className={cn(cell, "text-sm whitespace-nowrap")}>
                {task.startDate ? describeDay(task.startDate, "", today, i18n.language, t) : null}
              </td>
            );
          case "due":
            return (
              <td key={column} className={cell}>
                <DueLabel task={task} className="text-sm" />
              </td>
            );
          case "deadline":
            return (
              <td key={column} className={cn(cell, "text-sm whitespace-nowrap")}>
                {task.done && task.deadline ? (
                  describeDay(task.deadline, "", today, i18n.language, t)
                ) : (
                  <DeadlineLabel task={task} className="text-sm" />
                )}
              </td>
            );
          case "priority":
            return (
              <td key={column} className={cn(cell, "text-sm whitespace-nowrap")}>
                {task.priority === "NONE" ? null : t(`tasks.priority.${task.priority}`)}
              </td>
            );
          case "labels":
            return (
              <td key={column} className={cell}>
                <span className="flex flex-wrap gap-1">
                  {task.labels.map((label) => (
                    <LabelChip key={label.id} label={label} />
                  ))}
                </span>
              </td>
            );
          case "customer":
            return (
              <td key={column} className={cn(cell, "text-sm whitespace-nowrap")}>
                {task.customer?.name}
              </td>
            );
          case "subtasks":
            return (
              <td key={column} className={cell}>
                <SubtaskProgress done={task.subtaskDoneCount} count={task.subtaskCount} />
              </td>
            );
          case "progress":
            return (
              <td key={column} className={cell}>
                <PercentProgress value={task.progress ?? 0} set={task.progressSet ?? false} />
              </td>
            );
          case "estimate":
          case "logged": {
            // Minutes in words (A16); nothing for nothing.
            const minutes = column === "estimate" ? task.estimateMinutes : task.loggedMinutes;
            return (
              <td key={column} className={cn(cell, "whitespace-nowrap")}>
                {minutes ? formatDuration(minutes, t) : null}
              </td>
            );
          }
          case "comments":
            return (
              <td key={column} className={cell}>
                <Count
                  icon={MessageSquareIcon}
                  count={task.commentCount}
                  label={t("tasks.comments.count", { count: task.commentCount })}
                />
              </td>
            );
          case "attachments":
            return (
              <td key={column} className={cell}>
                <Count
                  icon={PaperclipIcon}
                  count={task.attachmentCount}
                  label={t("tasks.attachments.count", { count: task.attachmentCount })}
                />
              </td>
            );
        }
      })}
    </tr>
  );
}

function Count({
  icon: Icon,
  count,
  label,
}: {
  icon: typeof MessageSquareIcon;
  count: number;
  label: string;
}) {
  if (count === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      <Icon aria-hidden="true" className="size-3.5" />
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * The title column stays at the left edge while the table rolls sideways. What gets the focus
 * further right must not end up under it (W3, WCAG 2.4.11): the table rolls back until it
 * stands beside the column. After the browser has rolled it into view by itself: Safari does
 * that one frame later than the others, so a second look follows.
 */
function keepBesideSticky(region: HTMLElement, target: EventTarget): void {
  if (!(target instanceof HTMLElement) || target.closest(".sticky")) return;
  const uncover = () => {
    const sticky = region.querySelector<HTMLElement>("thead .sticky");
    if (!sticky) return;
    const covered = sticky.getBoundingClientRect().right - target.getBoundingClientRect().left;
    if (covered > 0) region.scrollLeft -= covered + 8;
  };
  requestAnimationFrame(() => {
    uncover();
    requestAnimationFrame(uncover);
  });
}
