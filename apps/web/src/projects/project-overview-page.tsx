import type { ProjectDetails, ProjectInfo, TaskSummary } from "@hakerl/shared";
import { AlertCircleIcon, ChartColumnIcon, SquareKanbanIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useUser } from "@/auth/user-context";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { formatDuration } from "@/lib/duration";
import { cn } from "@/lib/utils";
import { useBoard } from "@/tasks/queries";
import { ProjectSubpage } from "@/tasks/project-subpage";

import {
  byColumn,
  byPerson,
  type CountRow,
  type Counts,
  countsOf,
  totalOf,
} from "./overview-counts";
import { useProjects } from "./queries";
import { ProjectKindIcon } from "./project-kind-icon";

/**
 * The overview of a project (C10): how many tasks are open, done and overdue, in all, per
 * person and per column, as bars on the data of the board. Every number also stands as text
 * and in a table. Subprojects follow with their own numbers.
 */
export function ProjectOverviewPage() {
  const { t } = useTranslation();
  return (
    <ProjectSubpage title={t("projects.overviewPage.title")}>
      {(project) => <Overview project={project} />}
    </ProjectSubpage>
  );
}

function Overview({ project }: { project: ProjectDetails }) {
  const { t } = useTranslation();
  const user = useUser();
  const board = useBoard(project.id);
  const projects = useProjects();
  const children = (projects.data ?? []).filter((entry) => entry.parentId === project.id);
  if (board.isPending) return <p role="status">{t("common.loading")}</p>;
  if (!board.data) return null;
  const now = new Date();
  const totals = countsOf(board.data.tasks, now, user.timezone);
  const empty = board.data.tasks.length === 0;
  return (
    <>
      <p className="text-muted-foreground">{t("projects.overviewPage.note")}</p>
      {empty ? (
        <EmptyState
          icon={ChartColumnIcon}
          title={t("projects.overviewPage.emptyTitle")}
          text={t("projects.overviewPage.emptyText")}
          action={
            <Button asChild variant="secondary">
              <Link to={`/projects/${project.id}`}>
                <SquareKanbanIcon aria-hidden="true" />
                {/* The way back with the name stands above; here a short word that fits a phone. */}
                {t("projects.overviewPage.toBoard")}
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          <Totals counts={totals} />
          <TimeTotals tasks={board.data.tasks} />
          <BarChart
            title={t("projects.overviewPage.byPerson")}
            rows={byPerson(board.data, now, user.timezone)}
            nameOf={(row) => row.name ?? t("board.group.nobody")}
            // A bar of a person leads to the board with that person as filter (C3).
            linkOf={(row) => `/projects/${project.id}?person=${row.key}`}
          />
          <BarChart
            title={t("projects.overviewPage.byColumn")}
            rows={byColumn(board.data, now, user.timezone)}
            nameOf={(row) => row.name ?? ""}
          />
        </>
      )}
      {children.length > 0 ? <Subprojects projects={children} /> : null}
    </>
  );
}

/** The three numbers of the whole project, as a group of rows (Gestaltung 2, "Gruppe"). */
function Totals({ counts }: { counts: Counts }) {
  const { t } = useTranslation();
  const rows = [
    {
      key: "open",
      name: t("projects.overviewPage.open"),
      value: counts.open,
      detail:
        counts.overdue > 0
          ? t("projects.overviewPage.ofThemOverdue", { count: counts.overdue })
          : null,
    },
    { key: "done", name: t("projects.overviewPage.done"), value: counts.done, detail: null },
    {
      key: "overdue",
      name: t("projects.overviewPage.overdue"),
      value: counts.overdue,
      detail: null,
    },
  ];
  return (
    <dl className="flex flex-col divide-y rounded-lg border bg-card">
      {rows.map((row) => (
        <div key={row.key} className="flex min-h-13 items-center gap-3 px-4 py-2">
          <dt className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">{row.name}</span>
            {row.detail ? (
              <span className="text-sm text-muted-foreground">{row.detail}</span>
            ) : null}
          </dt>
          <dd className="text-lg font-semibold tabular-nums">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The time of the project (A16): the estimates and the time spent, of all tasks of the board
 * and of the open ones. Only when a task has either.
 */
function TimeTotals({ tasks }: { tasks: readonly TaskSummary[] }) {
  const { t } = useTranslation();
  const headingId = useId();
  const sum = (
    list: readonly TaskSummary[],
    pick: (task: TaskSummary) => number | null | undefined,
  ) => list.reduce((total, task) => total + (pick(task) ?? 0), 0);
  const open = tasks.filter((task) => !task.done);
  const estimated = sum(tasks, (task) => task.estimateMinutes);
  const logged = sum(tasks, (task) => task.loggedMinutes);
  if (estimated === 0 && logged === 0) return null;
  const rows = [
    {
      key: "estimated",
      name: t("projects.overviewPage.estimated"),
      value: estimated,
      detail: sum(open, (task) => task.estimateMinutes),
    },
    {
      key: "logged",
      name: t("projects.overviewPage.logged"),
      value: logged,
      detail: sum(open, (task) => task.loggedMinutes),
    },
  ];
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {t("projects.overviewPage.time")}
      </h2>
      <dl className="flex flex-col divide-y rounded-lg border bg-card">
        {rows.map((row) => (
          <div key={row.key} className="flex min-h-13 items-center gap-3 px-4 py-2">
            <dt className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">{row.name}</span>
              <span className="text-sm text-muted-foreground">
                {t("projects.overviewPage.ofThemOpen", { value: formatDuration(row.detail, t) })}
              </span>
            </dt>
            <dd className="text-lg font-semibold whitespace-nowrap tabular-nums">
              {formatDuration(row.value, t)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The parts of a bar, in their order from the baseline: overdue, open (not overdue), done. */
const PARTS = [
  { key: "overdue", fill: "bg-(--chart-overdue)" },
  { key: "open", fill: "bg-(--chart-open)" },
  { key: "done", fill: "bg-(--chart-done)" },
] as const;

const partsOf = (counts: Counts) => ({
  overdue: counts.overdue,
  open: counts.open - counts.overdue,
  done: counts.done,
});

/**
 * Horizontal bars with three parts (Gestaltung 2, "Diagramm"): the name on the left, the bar,
 * the total at its tip. A bar is at most 20 px thick; its parts are parted by 2 px of the
 * surface. The legend names the parts in words, each bar says its numbers to screen readers,
 * and all numbers stand in the table below it.
 */
function BarChart({
  title,
  rows,
  nameOf,
  linkOf,
}: {
  title: string;
  rows: readonly CountRow[];
  nameOf: (row: CountRow) => string;
  linkOf?: (row: CountRow) => string;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const tableId = useId();
  const [table, setTable] = useState(false);
  const most = Math.max(1, ...rows.map((row) => totalOf(row.counts)));
  const label = (row: CountRow) =>
    t("projects.overviewPage.barLabel", {
      name: nameOf(row),
      open: row.counts.open,
      overdue: row.counts.overdue,
      done: row.counts.done,
    });
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {title}
      </h2>
      <Legend />
      <ul className="flex flex-col">
        {rows.map((row) => {
          const parts = partsOf(row.counts);
          const content = (
            <>
              <span className="sr-only">{label(row)}</span>
              <span aria-hidden="true" className="truncate" title={nameOf(row)}>
                {nameOf(row)}
              </span>
              <span aria-hidden="true" className="flex h-5 min-w-0 items-stretch gap-0.5">
                {PARTS.map(({ key, fill }) =>
                  parts[key] === 0 ? null : (
                    <span
                      key={key}
                      title={`${t(`projects.overviewPage.part.${key}`)}: ${String(parts[key])}`}
                      className={cn(fill, "last:rounded-r-sm")}
                      style={{ width: `${String((parts[key] / most) * 100)}%` }}
                    />
                  ),
                )}
              </span>
              <span aria-hidden="true" className="text-sm tabular-nums text-muted-foreground">
                {totalOf(row.counts)}
              </span>
            </>
          );
          const layout =
            "grid min-h-11 grid-cols-[minmax(0,10rem)_minmax(0,1fr)_2.5rem] items-center gap-3 rounded-md px-2";
          return (
            <li key={row.key}>
              {linkOf ? (
                <Link to={linkOf(row)} className={cn(layout, "hover:bg-muted")}>
                  {content}
                </Link>
              ) : (
                <div className={layout}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="plain"
        tone="quiet"
        className="self-start"
        aria-expanded={table}
        aria-controls={tableId}
        onClick={() => {
          setTable((shown) => !shown);
        }}
      >
        {t(table ? "projects.overviewPage.hideTable" : "projects.overviewPage.showTable")}
      </Button>
      <div id={tableId} hidden={!table} className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-left">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="text-sm text-muted-foreground">
              <th scope="col" className="border-b px-2 py-2 font-medium">
                {t("projects.overviewPage.name")}
              </th>
              {(["open", "overdue", "done", "total"] as const).map((key) => (
                <th key={key} scope="col" className="border-b px-2 py-2 text-right font-medium">
                  {t(`projects.overviewPage.column.${key}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row" className="border-b px-2 py-2 font-normal">
                  {nameOf(row)}
                </th>
                {[row.counts.open, row.counts.overdue, row.counts.done, totalOf(row.counts)].map(
                  (value, index) => (
                    <td key={index} className="border-b px-2 py-2 text-right tabular-nums">
                      {value}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** What the colours of the bars mean, in words; overdue also with its sign. */
function Legend() {
  const { t } = useTranslation();
  return (
    <ul aria-label={t("projects.overviewPage.legend")} className="flex flex-wrap gap-x-4 gap-y-1">
      {PARTS.map(({ key, fill }) => (
        <li key={key} className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {/* The key has the form of the mark: a short bar. */}
          <span aria-hidden="true" className={cn("h-2.5 w-3.5 rounded-none", fill)} />
          {key === "overdue" ? (
            <AlertCircleIcon aria-hidden="true" className="size-3.5 text-destructive" />
          ) : null}
          {t(`projects.overviewPage.part.${key}`)}
        </li>
      ))}
    </ul>
  );
}

/** The subprojects (C9) the user sees, each with its three numbers. */
function Subprojects({ projects }: { projects: readonly ProjectInfo[] }) {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {t("projects.overviewPage.subprojects")}
      </h2>
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {projects.map((entry) => (
          <SubprojectRow key={entry.id} project={entry} />
        ))}
      </ul>
    </section>
  );
}

function SubprojectRow({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  const user = useUser();
  const board = useBoard(project.id);
  const counts = board.data ? countsOf(board.data.tasks, new Date(), user.timezone) : null;
  return (
    <li>
      <Link
        to={`/projects/${project.id}/overview`}
        className="flex min-h-13 flex-col justify-center px-4 py-2 hover:bg-muted"
      >
        <span className="flex items-center gap-2 font-medium">
          <ProjectKindIcon project={project} className="size-4.5 text-muted-foreground" />
          {project.name}
        </span>
        <span className="text-sm text-muted-foreground">
          {counts
            ? t("projects.overviewPage.counts", {
                open: counts.open,
                overdue: counts.overdue,
                done: counts.done,
              })
            : t("common.loading")}
        </span>
      </Link>
    </li>
  );
}
