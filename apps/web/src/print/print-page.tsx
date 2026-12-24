import {
  dateInZone,
  isFiltering,
  matches,
  type Quadrant,
  QUADRANTS,
  quadrantOf,
  type TaskSummary,
  type ViewId,
  type ViewTask,
} from "@hakerl/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftIcon, CheckIcon, PrinterIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import {
  filterInWords,
  groupTasks,
  readFilter,
  readGrouping,
  usableGrouping,
} from "@/board/filters";
import { withoutDue } from "@/board/calendar-grid";
import { useGroupName } from "@/board/group-name";
import { readView } from "@/board/project-view";
import { boardOrder, readShownColumns, readSort, sortRows } from "@/board/table-columns";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { useSavedFilters, useSavedFilterTasks } from "@/filters/queries";
import { useMyDay } from "@/my-day/queries";
import { useProjectFields } from "@/projects/fields-query";
import { useInbox, useProject } from "@/projects/queries";
import { NotFoundPage } from "@/routes/not-found";
import { describeDeadline } from "@/tasks/deadline-text";
import { describeDue } from "@/tasks/due";
import { useBoard, VIEWS_KEY } from "@/tasks/queries";
import { PageEdge } from "@/theme/page-edge";
import { groupByDay } from "@/views/groups";
import { useView } from "@/views/queries";

import { sourceOf } from "./print-path";
import { PrintTable } from "./print-table";

/** A group of the sheet: a heading (or none for a single list) and its tasks. */
interface PrintGroup {
  readonly title: string | null;
  /** More about the group after its number, e.g. the limit of a column (C13). */
  readonly note?: string;
  readonly tasks: readonly PrintTask[];
}

/** A task of the sheet, with the project or the column it lies in where that says something. */
type PrintTask = TaskSummary & { projectName?: string; columnName?: string };

/** What a source of the print view gives the sheet. */
interface PrintContent {
  readonly title: string;
  readonly groups: readonly PrintGroup[] | null;
  readonly filter?: readonly string[];
  readonly error?: unknown;
  readonly missing?: boolean;
  /** A table instead of the groups (the look "Tabelle"); the groups still count the tasks. */
  readonly table?: ReactNode;
}

/** One task as a line of the sheet: a circle or a check, the title, and the details in words. */
function PrintRow({ task }: { task: PrintTask }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const due = describeDue(task, new Date(), user.timezone, i18n.language, t);
  const details = [
    // Overdue says so in its words ("Überfällig seit Mo.").
    due?.text ?? null,
    describeDeadline(task, dateInZone(new Date(), user.timezone), i18n.language, t),
    task.priority === "NONE"
      ? null
      : t("tasks.priority.badge", { level: t(`tasks.priority.${task.priority}`) }),
    task.starred ? t("print.important") : null,
    task.assignees.length > 0 ? task.assignees.map((person) => person.name).join(", ") : null,
    task.labels.length > 0 ? task.labels.map((label) => label.name).join(", ") : null,
    task.projectName ?? null,
    task.columnName ?? null,
    task.subtaskCount > 0
      ? t("print.subtasks", { done: task.subtaskDoneCount, total: task.subtaskCount })
      : null,
    task.milestone === true ? t("print.milestone") : null,
  ].filter((part): part is string => part !== null && part !== "");
  return (
    <li className="flex gap-2.5 border-b py-1.5 break-inside-avoid">
      {task.done ? (
        <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      ) : (
        <span
          aria-hidden="true"
          className="mt-1 size-3.5 shrink-0 rounded-full border-2 border-current"
        />
      )}
      <span className="sr-only">{task.done ? t("print.done") : t("print.open")}: </span>
      <span className="flex min-w-0 flex-col">
        <span className="font-medium break-words">{task.title}</span>
        {details.length > 0 ? (
          <span className="text-sm text-muted-foreground">{details.join(" · ")}</span>
        ) : null}
      </span>
    </li>
  );
}

/**
 * The sheet (design guide "Druckansicht"): a bar for the screen only, the name, when it was
 * printed and how many tasks, a filter in words, then the groups open one below the other.
 */
function Sheet({ content, back }: { content: PrintContent; back: string }) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const ready = content.groups !== null;
  const count = (content.groups ?? []).reduce((sum, group) => sum + group.tasks.length, 0);
  // Opened from "Drucken", the print dialog comes once by itself; not after a reload.
  const asked = (location.state as { print?: boolean } | null)?.print === true;
  const printed = useRef(false);
  useEffect(() => {
    if (!asked || !ready || printed.current) return;
    printed.current = true;
    void navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    window.print();
  }, [asked, ready, navigate, location.pathname, location.search]);

  useEffect(() => {
    document.title = `${content.title} – Hakerl`;
  }, [content.title]);

  const when = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date());

  return (
    <div className="mx-auto flex max-w-180 flex-col gap-5 px-4 py-6 print:max-w-none print:p-0">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button asChild variant="secondary">
            <Link to={back}>
              <ArrowLeftIcon aria-hidden="true" />
              {t("print.back")}
            </Link>
          </Button>
          <Button
            type="button"
            onClick={() => {
              window.print();
            }}
          >
            <PrinterIcon aria-hidden="true" />
            {t("print.print")}
          </Button>
          <p className="basis-full text-sm text-muted-foreground">{t("print.hint")}</p>
        </div>
        <h1 className="font-heading text-xl font-semibold break-words">{content.title}</h1>
        {ready ? (
          <p className="text-sm text-muted-foreground">
            {t("print.stand", { when, count })}
            {content.filter && content.filter.length > 0
              ? ` · ${t("print.filter", { words: content.filter.join(", ") })}`
              : null}
          </p>
        ) : null}
      </header>
      <main className="flex flex-col gap-5">
        <FormError message={content.error ? errorMessage(t, content.error) : null} />
        {ready ? null : content.error ? null : <p role="status">{t("common.loading")}</p>}
        {ready && count === 0 ? (
          <p className="text-muted-foreground">{t("print.nothing")}</p>
        ) : null}
        {content.table && count > 0 ? content.table : null}
        {(content.table ? [] : (content.groups ?? []))
          .filter((group) => group.tasks.length > 0)
          .map((group, index) => (
            <section key={group.title ?? index} className="flex flex-col gap-1">
              {group.title ? (
                <h2 className="font-semibold break-after-avoid">
                  {group.title}{" "}
                  <span className="text-sm font-normal text-muted-foreground">
                    {t("nav.count", { count: group.tasks.length })}
                    {group.note ? ` · ${group.note}` : null}
                  </span>
                </h2>
              ) : null}
              <ul className="flex flex-col">
                {group.tasks.map((task) => (
                  <PrintRow key={task.id} task={task} />
                ))}
              </ul>
            </section>
          ))}
      </main>
    </div>
  );
}

/** "Nicht gefunden" in the print view: the same page as in the app, with a head of its own. */
function PrintNotFound() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex max-w-180 flex-col gap-3 px-4 py-6">
      <header>
        <h1 className="font-heading text-xl font-semibold">{t("pages.notFound.title")}</h1>
      </header>
      <main>
        <NotFoundPage />
      </main>
    </div>
  );
}

const withProject = (task: ViewTask) => ({ ...task, projectName: task.projectName });

/** A fixed view: Geplant by days, Wichtig and Mir zugewiesen as one list. */
function useViewContent(view: "planned" | "important" | "assigned", shown: ViewId): PrintContent {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const tasks = useView(shown);
  const narrower = shown === "today" || shown === "overdue" ? shown : null;
  const title = narrower
    ? `${t("pages.planned.title")}: ${t(`views.filter.${narrower}`)}`
    : t(`pages.${view}.title`);
  if (!tasks.data) return { title, groups: null, error: tasks.error };
  if (shown !== "planned")
    return { title, groups: [{ title: null, tasks: tasks.data.map(withProject) }] };
  return {
    title,
    groups: groupByDay(tasks.data, new Date(), user.timezone).map((group) => ({
      title:
        group.kind === "day"
          ? new Intl.DateTimeFormat(i18n.language, {
              weekday: "long",
              day: "numeric",
              month: "long",
              timeZone: "UTC",
            }).format(new Date(`${group.key}T00:00:00Z`))
          : t(`views.group.${group.kind}`),
      tasks: group.tasks.map(withProject),
    })),
  };
}

function MyDayContent({ back }: { back: string }) {
  const { t } = useTranslation();
  const day = useMyDay();
  const tasks = day.data?.tasks ?? [];
  const content: PrintContent = {
    title: t("pages.myDay.title"),
    groups: day.data
      ? [
          { title: t("print.today"), tasks: tasks.filter((task) => !task.done).map(withProject) },
          {
            title: t("print.doneToday"),
            tasks: tasks.filter((task) => task.done).map(withProject),
          },
        ]
      : null,
    error: day.error,
  };
  return <Sheet content={content} back={back} />;
}

function InboxContent({ back }: { back: string }) {
  const { t } = useTranslation();
  const inbox = useInbox();
  const board = useBoard(inbox.data?.id ?? "");
  const content: PrintContent = {
    title: t("pages.inbox.title"),
    groups:
      inbox.data && board.data
        ? [{ title: null, tasks: board.data.tasks.filter((task) => !task.done) }]
        : null,
    error: inbox.error ?? board.error,
  };
  return <Sheet content={content} back={back} />;
}

function MatrixContent({ back }: { back: string }) {
  const { t } = useTranslation();
  const tasks = useQuery({
    queryKey: [...VIEWS_KEY, "matrix"],
    queryFn: () => api<ViewTask[]>("/views/matrix"),
  });
  const content: PrintContent = {
    title: t("pages.matrix.title"),
    groups: tasks.data
      ? QUADRANTS.map((quadrant: Quadrant) => ({
          title: `${t(`matrix.field.${quadrant}`)} (${t(`matrix.traits.${quadrant}`)})`,
          tasks: tasks.data.filter((task) => quadrantOf(task) === quadrant).map(withProject),
        }))
      : null,
    error: tasks.error,
  };
  return <Sheet content={content} back={back} />;
}

function ViewContent({ view, back }: { view: "planned" | "important" | "assigned"; back: string }) {
  const location = useLocation();
  const asked = new URLSearchParams(location.search).get("zeige");
  const shown: ViewId =
    view === "planned" && (asked === "today" || asked === "overdue") ? asked : view;
  return <Sheet content={useViewContent(view, shown)} back={back} />;
}

function FilterContent({ id, back }: { id: string; back: string }) {
  const { t } = useTranslation();
  const filters = useSavedFilters();
  const tasks = useSavedFilterTasks(id);
  const saved = filters.data?.find((entry) => entry.id === id);
  if (filters.data && !saved) return <PrintNotFound />;
  const content: PrintContent = {
    title: saved?.name ?? t("print.tasks"),
    groups: tasks.data && saved ? [{ title: null, tasks: tasks.data.map(withProject) }] : null,
    filter: saved && tasks.data ? filterInWords(saved.filter, tasks.data, t) : [],
    error: filters.error ?? tasks.error,
  };
  return <Sheet content={content} back={back} />;
}

/**
 * A project or list in the look the address asks for (B9): the list by columns or by the
 * grouping, the board with every column and its limit (or by lanes), the table as a table,
 * the calendar by days. The filter of the address counts in every look.
 */
function ProjectContent({ id, back }: { id: string; back: string }) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const user = useUser();
  const project = useProject(id);
  const board = useBoard(id);
  const fields = useProjectFields(id).data ?? [];
  const params = new URLSearchParams(location.search);
  const grouping = usableGrouping(readGrouping(params), fields);
  const nameOf = useGroupName(grouping);
  if (project.isError) return <PrintNotFound />;
  const filter = readFilter(params);
  const visible = (task: TaskSummary) =>
    !isFiltering(filter) || matches(task, filter, new Date(), user.timezone);
  const data = board.data;
  const base = {
    title: project.data?.name ?? "",
    filter: data ? filterInWords(filter, data.tasks, t, fields, i18n.language) : [],
    error: board.error,
  };
  if (!project.data || !data) return <Sheet content={{ ...base, groups: null }} back={back} />;

  const look = readView(params, {
    hasBoard: project.data.kind === "PROJECT",
    severalColumns: data.columns.length > 1,
  });
  const shown = data.tasks.filter(visible);
  const columnOf = (task: TaskSummary) =>
    data.columns.find((column) => column.id === task.columnId)?.name ?? "";
  const ordered = boardOrder(shown, data.columns);
  const open = ordered.filter((task) => !task.done);
  // By person, label and so on: one group each, the column stands in the row.
  const byGrouping = (tasks: readonly TaskSummary[]): PrintGroup[] =>
    grouping === "column"
      ? []
      : groupTasks(tasks, grouping, new Date(), user.timezone, fields).map((group) => ({
          title: nameOf(group),
          tasks: group.tasks.map((task) => ({ ...task, columnName: columnOf(task) })),
        }));

  let groups: PrintGroup[];
  let table: ReactNode = null;
  if (look === "table") {
    const rows = sortRows(shown, data.columns, readSort(params), user.timezone, fields);
    groups = [{ title: null, tasks: rows }];
    table = (
      <PrintTable rows={rows} choice={readShownColumns()} columns={data.columns} fields={fields} />
    );
  } else if (look === "calendar") {
    const dated = open.filter((task) => task.dueDate !== null || Boolean(task.deadline));
    groups = [
      ...groupByDay(
        dated.map((task) => ({ ...task, projectName: "", role: project.data.role })),
        new Date(),
        user.timezone,
      ).map((group) => ({
        title:
          group.kind === "day"
            ? new Intl.DateTimeFormat(i18n.language, {
                weekday: "long",
                day: "numeric",
                month: "long",
                timeZone: "UTC",
              }).format(new Date(`${group.key}T00:00:00Z`))
            : t(`views.group.${group.kind}`),
        tasks: group.tasks.map((task) => ({ ...task, projectName: undefined })),
      })),
      { title: t("board.calendar.undated"), tasks: withoutDue(open) },
    ];
  } else if (look === "board") {
    // Every column, the done column with what lies in it; elsewhere what is open.
    groups =
      grouping === "column"
        ? data.columns.map((column) => ({
            title: column.name,
            ...(column.limit ? { note: t("print.limit", { limit: column.limit }) } : {}),
            tasks: ordered.filter(
              (task) => task.columnId === column.id && (column.done || !task.done),
            ),
          }))
        : byGrouping(ordered.filter((task) => !task.done));
  } else {
    groups =
      grouping === "column"
        ? data.columns
            .filter((column) => !column.done)
            .map((column) => ({
              title: data.columns.length > 1 ? column.name : null,
              tasks: open.filter((task) => task.columnId === column.id),
            }))
        : byGrouping(open);
  }
  return <Sheet content={{ ...base, groups, table }} back={back} />;
}

/**
 * The print view (B9, plan step 13) under /print/…, without sidebar, header
 * and bar: quiet building blocks of its own, no dragging, menus or boxes, and no look for the
 * phone, since a sheet is narrower than 768 px.
 */
export function PrintPage() {
  const params = useParams();
  const location = useLocation();
  const path = params["*"] ?? "";
  const back = sourceOf(path, location.search);
  const [kind, id = ""] = path.split("/");
  let page: ReactNode = <PrintNotFound />;
  if (kind === "views") {
    if (id === "my-day") page = <MyDayContent back={back} />;
    else if (id === "inbox") page = <InboxContent back={back} />;
    else if (id === "matrix") page = <MatrixContent back={back} />;
    else if (id === "planned" || id === "important" || id === "assigned") {
      page = <ViewContent view={id} back={back} />;
    }
  } else if (kind === "filters" && id) {
    page = <FilterContent id={id} back={back} />;
  } else if (kind === "projects" && id) {
    page = <ProjectContent id={id} back={back} />;
  }
  return (
    <div className="min-h-dvh bg-background pt-(--inset-top) pr-(--inset-right) pb-(--inset-bottom) pl-(--inset-left) text-foreground print:p-0">
      <PageEdge />
      {page}
    </div>
  );
}
