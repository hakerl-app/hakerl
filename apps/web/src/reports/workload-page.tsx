import {
  addDays,
  hasProjectRole,
  NOBODY,
  type ViewTask,
  type Workload,
  WORKLOAD_MUCH_MINUTES,
  type WorkloadCell,
  type WorkloadRow,
} from "@hakerl/shared";
import { AlertCircleIcon, FlameIcon, ListTodoIcon } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { Avatar } from "@/components/avatar";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { formatDuration } from "@/lib/duration";
import { useIsPhone } from "@/lib/use-is-phone";
import { useKeepRowFocus } from "@/lib/use-keep-row-focus";
import { cn } from "@/lib/utils";
import { projectContext } from "@/tasks/row-context";
import { TaskRows } from "@/tasks/task-row";

import { useWorkload, useWorkloadTasks } from "./queries";
import { ReportNav } from "./report-nav";

const canEdit = (task: ViewTask) => hasProjectRole(task.role, "EDIT");
/** Id of the row of a person, or of the tasks without one, as the server knows it. */
const idOf = (row: WorkloadRow) => row.user?.id ?? NOBODY;

/** The names of the columns, in words and as the days of the week they stand for. */
function useColumns(weeks: readonly string[]) {
  const { t, i18n } = useTranslation();
  const days = new Intl.DateTimeFormat(i18n.language, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const range = (monday: string) => {
    const from = new Date(`${monday}T00:00:00.000Z`);
    const to = new Date(`${addDays(monday, 6)}T00:00:00.000Z`);
    // Across the turn of the year the browser would add both years; the columns are narrow.
    return from.getUTCFullYear() === to.getUTCFullYear()
      ? days.formatRange(from, to)
      : `${days.format(from)} – ${days.format(to)}`;
  };
  return [
    { key: "overdue", name: t("reports.workload.overdue"), detail: null },
    ...weeks.map((monday, index) => ({
      key: monday,
      name:
        index === 0
          ? t("reports.workload.thisWeek")
          : index === 1
            ? t("reports.workload.nextWeek")
            : range(monday),
      detail: index < 2 ? range(monday) : null,
    })),
    { key: "later", name: t("reports.workload.later"), detail: null },
    { key: "none", name: t("reports.workload.none"), detail: null },
  ];
}
type Column = ReturnType<typeof useColumns>[number];

/**
 * "Auslastung" (C18): the open tasks per person and week. A cell opens its tasks below the
 * table, where they can be given to somebody else or another week with "Schnell ändern". The
 * address keeps the cell.
 */
export function WorkloadPage() {
  const { t } = useTranslation();
  const workload = useWorkload();
  const phone = useIsPhone();
  const [params, setParams] = useSearchParams();
  const columns = useColumns(workload.data?.weeks ?? []);
  const row = workload.data?.rows.find((entry) => idOf(entry) === params.get("person"));
  const column = columns.find((entry) => entry.key === params.get("feld"));
  const chosen = row && column ? { row, column } : null;
  const choose = (next: WorkloadRow, cell: Column) => {
    setParams({ person: idOf(next), feld: cell.key }, { replace: true });
  };
  const nothing = workload.data?.rows.every((entry) => entry.total.tasks === 0);
  return (
    <div className="flex flex-col gap-6">
      <ReportNav />
      <p className="text-muted-foreground">{t("reports.workload.intro")}</p>
      <FormError message={workload.error ? errorMessage(t, workload.error) : null} />
      {workload.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {nothing ? (
        <EmptyState
          icon={ListTodoIcon}
          title={t("reports.workload.emptyTitle")}
          text={t("reports.workload.emptyText")}
        />
      ) : workload.data ? (
        <>
          {phone ? (
            <People data={workload.data} columns={columns} chosen={chosen} onChoose={choose} />
          ) : (
            <Table data={workload.data} columns={columns} chosen={chosen} onChoose={choose} />
          )}
          <p className="text-sm text-muted-foreground">{t("reports.workload.note")}</p>
          {chosen ? <CellTasks row={chosen.row} column={chosen.column} /> : null}
        </>
      ) : null}
    </div>
  );
}

interface Chosen {
  readonly row: WorkloadRow;
  readonly column: Column;
}
interface LayoutProps {
  data: Workload;
  columns: readonly Column[];
  chosen: Chosen | null;
  onChoose: (row: WorkloadRow, column: Column) => void;
}

function PersonName({ row }: { row: WorkloadRow }) {
  const { t } = useTranslation();
  return row.user ? (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar decorative name={row.user.name} initials={row.user.initials} />
      <span className="min-w-0 name-wrap font-medium">{row.user.name}</span>
    </span>
  ) : (
    <span className="font-medium">{t("board.group.nobody")}</span>
  );
}

function Table({ data, columns, chosen, onChoose }: LayoutProps) {
  const { t } = useTranslation();
  return (
    <div
      role="region"
      aria-label={t("pages.workload.title")}
      // Wider than a small window: the table rolls in its own area, the page never does.
      className="relative overflow-x-auto rounded-lg border bg-card"
    >
      <table className="w-full min-w-240 table-fixed border-separate border-spacing-0 text-left">
        <caption className="sr-only">{t("reports.workload.caption")}</caption>
        <thead>
          <tr className="align-bottom text-sm text-muted-foreground">
            <th scope="col" className="w-44 border-b px-3 py-2 font-medium">
              {t("reports.workload.person")}
            </th>
            {columns.map((column) => (
              <th key={column.key} scope="col" className="border-b px-2 py-2 font-medium">
                <span className="block text-foreground">{column.name}</span>
                {column.detail ? <span className="block text-xs">{column.detail}</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={idOf(row)}>
              <th scope="row" className="border-b px-3 py-2 font-normal">
                <PersonName row={row} />
              </th>
              {columns.map((column) => {
                const cell = row.cells[column.key];
                return (
                  <td key={column.key} className="border-b p-1 align-top">
                    {cell ? (
                      <CellButton
                        row={row}
                        column={column}
                        cell={cell}
                        pressed={
                          chosen !== null &&
                          idOf(chosen.row) === idOf(row) &&
                          chosen.column.key === column.key
                        }
                        onChoose={onChoose}
                        className="min-h-13 flex-col p-1.5"
                      />
                    ) : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * On a phone: each person with only the cells that hold tasks, one below the other. Who has
 * nothing to do stands in one sentence at the end.
 */
function People({ data, columns, chosen, onChoose }: LayoutProps) {
  const { t, i18n } = useTranslation();
  const idle = data.rows.filter((row) => row.total.tasks === 0);
  const names = new Intl.ListFormat(i18n.language).format(
    idle.map((row) => row.user?.name ?? t("board.group.nobody")),
  );
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label={t("pages.workload.title")} className="flex flex-col gap-4">
        {data.rows
          .filter((row) => row.total.tasks > 0)
          .map((row) => (
            <li key={idOf(row)} className="flex flex-col gap-1 rounded-lg border bg-card p-3">
              <PersonName row={row} />
              <ul className="flex flex-col divide-y">
                {columns.map((column) => {
                  const cell = row.cells[column.key];
                  if (!cell) return null;
                  return (
                    <li key={column.key}>
                      <CellButton
                        row={row}
                        column={column}
                        cell={cell}
                        named
                        pressed={
                          chosen !== null &&
                          idOf(chosen.row) === idOf(row) &&
                          chosen.column.key === column.key
                        }
                        onChoose={onChoose}
                        className="min-h-13 flex-wrap items-center gap-x-3 px-2 py-2"
                      />
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
      </ul>
      {idle.length > 0 ? (
        <p className="text-sm text-muted-foreground">{t("reports.workload.nothing", { names })}</p>
      ) : null}
    </div>
  );
}

function CellButton({
  row,
  column,
  cell,
  named = false,
  pressed,
  onChoose,
  className,
}: {
  row: WorkloadRow;
  column: Column;
  cell: WorkloadCell;
  /** The name of the column stands in the button. */
  named?: boolean;
  pressed: boolean;
  onChoose: (row: WorkloadRow, column: Column) => void;
  className: string;
}) {
  const { t } = useTranslation();
  const isWeek = !["overdue", "later", "none"].includes(column.key);
  const much = isWeek && cell.minutes >= WORKLOAD_MUCH_MINUTES;
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={() => {
        onChoose(row, column);
      }}
      className={cn(
        "flex w-full min-w-0 rounded-md text-left hover:bg-muted aria-pressed:bg-secondary aria-pressed:text-secondary-foreground",
        className,
      )}
    >
      <span className="sr-only">
        {row.user?.name ?? t("board.group.nobody")}, {column.name}:{" "}
      </span>
      {named ? (
        <span aria-hidden="true" className="min-w-0 flex-1 basis-full font-medium">
          {column.name}
        </span>
      ) : null}
      <span
        className={cn(
          "inline-flex items-center gap-1 font-semibold",
          column.key === "overdue" && !pressed && "text-destructive",
        )}
      >
        {column.key === "overdue" ? (
          <AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
        ) : null}
        {t("nav.count", { count: cell.tasks })}
      </span>
      {cell.minutes > 0 ? <span className="text-sm">{formatDuration(cell.minutes, t)}</span> : null}
      {much ? (
        <span className="inline-flex items-center gap-1 text-sm font-semibold">
          <FlameIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {t("reports.workload.much")}
        </span>
      ) : null}
      {cell.withoutEstimate > 0 ? (
        <span className={cn("text-sm", !pressed && "text-muted-foreground")}>
          {t("reports.workload.withoutEstimate", { count: cell.withoutEstimate })}
        </span>
      ) : null}
    </button>
  );
}

/** The tasks of the chosen cell. The keyboard goes to their heading when they open. */
function CellTasks({ row, column }: Chosen) {
  const { t } = useTranslation();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const user = idOf(row);
  const tasks = useWorkloadTasks({ userId: user, cell: column.key });
  const rows = useKeepRowFocus(tasks.dataUpdatedAt, () => heading.current);
  useEffect(() => {
    heading.current?.focus();
  }, [user, column.key]);
  const total = row.cells[column.key]?.tasks ?? 0;
  return (
    <section aria-labelledby={headingId} className="flex max-w-180 flex-col gap-2">
      <h2 ref={heading} id={headingId} tabIndex={-1} className="text-lg font-semibold">
        {row.user?.name ?? t("board.group.nobody")}, {column.name}
      </h2>
      <FormError message={tasks.error ? errorMessage(t, tasks.error) : null} />
      {tasks.isPending ? <p role="status">{t("common.loading")}</p> : null}
      <div ref={rows}>
        {tasks.data?.length ? (
          <TaskRows tasks={tasks.data} canEdit={canEdit} context={projectContext} />
        ) : null}
      </div>
      {tasks.data?.length === 0 ? (
        <p className="text-muted-foreground">{t("reports.workload.cellEmpty")}</p>
      ) : null}
      {tasks.data && tasks.data.length < total ? (
        <p className="text-sm text-muted-foreground">
          {t("reports.firstOf", { count: tasks.data.length, total })}
        </p>
      ) : null}
    </section>
  );
}
