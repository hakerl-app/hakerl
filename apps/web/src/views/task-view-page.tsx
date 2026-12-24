import { hasProjectRole, type ViewId, type ViewTask } from "@hakerl/shared";
import { PlusIcon } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { TidyUpStart } from "@/flows/tidy-start";
import { HeaderActions } from "@/layout/header-actions";
import { VIEWS } from "@/layout/navigation";
import { useIsPhone } from "@/lib/use-is-phone";
import { useOpenQuickAdd } from "@/layout/shell-context";
import { useKeepRowFocus } from "@/lib/use-keep-row-focus";
import { cn } from "@/lib/utils";
import { formatDay } from "@/tasks/recurrence-text";
import { TaskRows } from "@/tasks/task-row";

import { type DayGroup, groupByDay } from "./groups";
import { useView, useViewCounts } from "./queries";
import { GroupHead } from "@/components/group-head";
import { SelectionBar } from "@/selection/selection-bar";
import { SelectionProvider, SelectToggle } from "@/selection/selection";
import { projectContext } from "@/tasks/row-context";
import { PrintButton } from "@/print/print-button";

type PageView = "planned" | "important" | "assigned";
/** Narrower looks at the planned tasks; each is one of the fixed views of SPEC 4.3. */
const PLANNED_FILTERS = ["planned", "today", "overdue"] as const;
type PlannedFilter = (typeof PLANNED_FILTERS)[number];
const toFilter = (value: string | null): PlannedFilter =>
  PLANNED_FILTERS.find((filter) => filter === value) ?? "planned";

const canEdit = (task: ViewTask) => hasProjectRole(task.role, "EDIT");
const projectOf = projectContext;

/**
 * The fixed views across all projects (B2): Geplant with its narrower looks Heute and
 * Überfällig, Wichtig, Mir zugewiesen. Each row names the project it comes from.
 */
export function TaskViewPage({ view }: { view: PageView }) {
  return (
    // Tasks of the view can be chosen and changed together (G4).
    <SelectionProvider>
      <TaskViewContent view={view} />
    </SelectionProvider>
  );
}

function TaskViewContent({ view }: { view: PageView }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const [params] = useSearchParams();
  const filter = view === "planned" ? toFilter(params.get("zeige")) : null;
  const shown: ViewId = filter ?? view;
  const tasks = useView(shown);
  const counts = useViewCounts();
  const openQuickAdd = useOpenQuickAdd();
  const phone = useIsPhone();
  const icon = VIEWS.find((entry) => entry.id === view)?.icon ?? VIEWS[0].icon;
  // A task that is checked off leaves the view: the focus goes to the row at its place, or to
  // the page when the view is empty.
  const rows = useKeepRowFocus(tasks.dataUpdatedAt, () => document.getElementById("main"));

  const heading = (group: DayGroup) =>
    group.kind === "day" ? formatDay(group.key, i18n.language) : t(`views.group.${group.kind}`);
  const groups =
    shown === "planned" && tasks.data ? groupByDay(tasks.data, new Date(), user.timezone) : null;

  // "Aufräumen" (B11) in "Überfällig": the overdue tasks that are assigned to the user.
  const mine =
    shown === "overdue"
      ? (tasks.data ?? []).filter((task) => task.assignees.some((person) => person.id === user.id))
      : [];
  const tidy = (variant: "secondary" | "plain") => (
    <TidyUpStart source="overdue" tasks={mine} variant={variant} />
  );

  return (
    <div className="flex max-w-180 flex-col gap-6">
      {phone ? null : (
        <HeaderActions>
          {shown === "overdue" ? tidy("secondary") : null}
          {tasks.data?.length ? <SelectToggle variant="secondary" /> : null}
          <PrintButton />
        </HeaderActions>
      )}
      {filter ? (
        <nav aria-label={t("views.filters")}>
          <ul className="flex flex-wrap gap-1">
            {PLANNED_FILTERS.map((entry) => (
              <li key={entry}>
                {/* A plain link: the three differ by the query only, which NavLink ignores. */}
                <Link
                  to={entry === "planned" ? "/planned" : `/planned?zeige=${entry}`}
                  aria-current={entry === filter ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center gap-2 rounded-md px-3 font-medium",
                    // The chosen look differs by weight and aria-current, not by colour alone.
                    entry === filter
                      ? "bg-secondary font-semibold text-secondary-foreground"
                      : "text-foreground hover:bg-muted",
                  )}
                >
                  {t(`views.filter.${entry}`)}
                  {counts.data ? (
                    <span className="text-xs">
                      <span aria-hidden="true">{counts.data[entry]}</span>
                      <span className="sr-only">
                        {t("views.count", { count: counts.data[entry] })}
                      </span>
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {phone && (shown === "overdue" || tasks.data?.length) ? (
        <div className="-my-3 flex flex-wrap gap-2 first:mt-0">
          {shown === "overdue" ? tidy("plain") : null}
          {tasks.data?.length ? <SelectToggle variant="plain" /> : null}
        </div>
      ) : null}
      <FormError message={tasks.error ? errorMessage(t, tasks.error) : null} />
      {tasks.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {tasks.data?.length === 0 ? (
        <EmptyState
          icon={icon}
          title={t(`empty.${shown}.title`)}
          text={t(`empty.${shown}.text`)}
          action={
            filter && filter !== "planned" ? (
              // A narrower look that is empty leads back to all planned tasks.
              <Button asChild variant="secondary">
                <Link to="/planned">{t("empty.allPlanned")}</Link>
              </Button>
            ) : (
              <Button type="button" variant="secondary" onClick={openQuickAdd}>
                <PlusIcon aria-hidden="true" />
                {t("empty.newTask")}
              </Button>
            )
          }
        />
      ) : null}

      <div ref={rows} className="flex flex-col gap-6">
        {groups ? (
          groups.map((group) => (
            <DaySection key={group.key} title={heading(group)} tasks={group.tasks} />
          ))
        ) : tasks.data?.length ? (
          <TaskRows tasks={tasks.data} canEdit={canEdit} context={projectOf} />
        ) : null}
      </div>
      <SelectionBar tasks={tasks.data ?? []} />
    </div>
  );
}

function DaySection({ title, tasks }: { title: string; tasks: readonly ViewTask[] }) {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <GroupHead
        id={headingId}
        count={tasks.length}
        countLabel={t("nav.count", { count: tasks.length })}
      >
        {title}
      </GroupHead>
      <TaskRows tasks={tasks} canEdit={canEdit} context={projectOf} />
    </section>
  );
}
