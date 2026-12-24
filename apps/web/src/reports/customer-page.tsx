import {
  type CustomerPage as CustomerPageData,
  type CustomerProject,
  hasProjectRole,
  type ViewTask,
} from "@hakerl/shared";
import { ArrowLeftIcon, ChevronRightIcon, ListTodoIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import { ApiRequestError } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { GroupHead } from "@/components/group-head";
import { usePageTitle } from "@/layout/page-title";
import { formatDuration } from "@/lib/duration";
import { useKeepRowFocus } from "@/lib/use-keep-row-focus";
import { useToday } from "@/lib/use-today";
import { ProjectKindIcon } from "@/projects/project-kind-icon";
import { NotFoundPage } from "@/routes/not-found";
import { projectContext } from "@/tasks/row-context";
import { TaskRows } from "@/tasks/task-row";

import { type Group, groupOf, GROUPS } from "./customer-groups";
import { Overdue } from "./customers-page";
import { periodOf } from "./period";
import { useCustomerPage } from "./queries";

const canEdit = (task: ViewTask) => hasProjectRole(task.role, "EDIT");

/** The page of one customer (C17): projects, time and the open tasks by date. */
export function CustomerPage() {
  const { t } = useTranslation();
  const { customerId = "" } = useParams();
  const page = useCustomerPage(customerId);
  usePageTitle(page.data?.customer.name);
  if (page.isPending) return <p role="status">{t("common.loading")}</p>;
  if (page.error instanceof ApiRequestError && [400, 404].includes(page.error.status)) {
    return <NotFoundPage text={t("reports.customers.notFound")} />;
  }
  return (
    <div className="flex max-w-180 flex-col gap-6">
      <Link
        to="/reports/customers"
        className="flex min-h-11 items-center gap-2 self-start rounded-md font-medium text-secondary-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
        {t("reports.customers.back")}
      </Link>
      <FormError message={page.error ? errorMessage(t, page.error) : null} />
      {page.data ? <Content data={page.data} updatedAt={page.dataUpdatedAt} /> : null}
    </div>
  );
}

function Content({ data, updatedAt }: { data: CustomerPageData; updatedAt: number }) {
  const { t } = useTranslation();
  const user = useUser();
  const now = new Date();
  const rows = useKeepRowFocus(updatedAt, () => document.getElementById("main"));
  return (
    <>
      <p className="text-muted-foreground">
        {data.customer.status === "ARCHIVED" ? `${t("reports.customers.archived")}. ` : null}
        {t("reports.customers.pageIntro")}
      </p>
      <Part title={t("reports.customers.projects")}>
        {data.projects.length > 0 ? (
          <ul className="flex flex-col divide-y rounded-lg border bg-card">
            {data.projects.map((project) => (
              <ProjectRow key={project.id} project={project} />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{t("reports.customers.noProjects")}</p>
        )}
      </Part>
      <Part title={t("reports.customers.time")}>
        <TimeRows customerId={data.customer.id} minutes={data.minutes} />
      </Part>
      {data.open === 0 ? (
        <EmptyState
          icon={ListTodoIcon}
          title={t("reports.customers.nothingOpen")}
          text={t("reports.customers.nothingOpenText")}
        />
      ) : (
        <div ref={rows} className="flex flex-col gap-6">
          {GROUPS.map((group) => {
            const tasks = data.tasks.filter((task) => groupOf(task, now, user.timezone) === group);
            return tasks.length > 0 ? <Tasks key={group} group={group} tasks={tasks} /> : null;
          })}
          {data.tasks.length < data.open ? (
            <p className="text-sm text-muted-foreground">
              {t("reports.firstOf", { count: data.tasks.length, total: data.open })}
            </p>
          ) : null}
        </div>
      )}
    </>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function ProjectRow({ project }: { project: CustomerProject }) {
  const { t } = useTranslation();
  return (
    <li>
      <Link
        to={`/projects/${project.id}`}
        className="flex min-h-13 flex-col justify-center px-4 py-2 hover:bg-muted"
      >
        <span className="flex items-center gap-2 font-medium">
          <ProjectKindIcon project={project} className="size-4.5 text-muted-foreground" />
          <span className="min-w-0 name-wrap">{project.name}</span>
        </span>
        <span className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
          <span>{t("reports.customers.progress", { open: project.open, done: project.done })}</span>
          <Overdue count={project.overdue} />
        </span>
      </Link>
    </li>
  );
}

/** The time of the running and the last month, each a way into the report (A19). */
function TimeRows({
  customerId,
  minutes,
}: {
  customerId: string;
  minutes: CustomerPageData["minutes"];
}) {
  const { t } = useTranslation();
  const today = useToday();
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-card">
      {(["month", "lastMonth"] as const).map((name) => {
        const { from, to } = periodOf(name, today);
        const params = new URLSearchParams({
          von: from,
          bis: to,
          kunde: customerId,
          nach: "project",
        });
        return (
          <li key={name}>
            <Link
              to={`/reports/time?${params.toString()}`}
              className="flex min-h-13 items-center gap-3 px-4 py-2 hover:bg-muted"
            >
              <span className="flex-1 font-medium">{t(`reports.time.periods.${name}`)}</span>
              <span className="font-semibold tabular-nums">{formatDuration(minutes[name], t)}</span>
              <ChevronRightIcon
                aria-hidden="true"
                className="size-4.5 shrink-0 text-muted-foreground"
              />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Tasks({ group, tasks }: { group: Group; tasks: readonly ViewTask[] }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <GroupHead id={id} count={tasks.length} countLabel={t("nav.count", { count: tasks.length })}>
        {t(`reports.customers.groups.${group}`)}
      </GroupHead>
      <TaskRows tasks={tasks} canEdit={canEdit} context={projectContext} />
    </section>
  );
}
