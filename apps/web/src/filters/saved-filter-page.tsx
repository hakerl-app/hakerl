import {
  activeFilters,
  type FilterKey,
  hasProjectRole,
  NONE,
  type SavedFilterInfo,
  type ViewTask,
} from "@hakerl/shared";
import type { TFunction } from "i18next";
import {
  FilterIcon,
  ListFilterIcon,
  PinIcon,
  PinOffIcon,
  PrinterIcon,
  Trash2Icon,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate, useParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { groupTasks } from "@/board/filters";
import { useGroupName } from "@/board/group-name";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { GroupHead } from "@/components/group-head";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { RowMenu } from "@/components/ui/menu";
import { HeaderActions } from "@/layout/header-actions";
import { usePageTitle } from "@/layout/page-title";
import { useKeepRowFocus } from "@/lib/use-keep-row-focus";
import { useActiveCustomers, useDirectory } from "@/projects/queries";
import { NotFoundPage } from "@/routes/not-found";
import { SelectionBar } from "@/selection/selection-bar";
import { SelectionProvider, SelectToggle } from "@/selection/selection";
import { useIsPhone } from "@/lib/use-is-phone";
import { useLabels } from "@/tasks/queries";
import { TaskRows } from "@/tasks/task-row";

import { useSavedFilterMutations, useSavedFilters, useSavedFilterTasks } from "./queries";
import { savedFilterPath } from "./saved-filter-path";
import { projectContext } from "@/tasks/row-context";

const canEdit = (task: ViewTask) => hasProjectRole(task.role, "EDIT");
const projectOf = projectContext;

const FEATURE = {
  person: "board.filter.person",
  label: "board.filter.label",
  priority: "board.filter.priority",
  due: "board.filter.due",
  customer: "board.filter.customer",
} as const satisfies Record<FilterKey, string>;

/** What each part of the filter is set to, in words, e.g. "Person: Tom Berger". */
function useFilterParts(saved: SavedFilterInfo | undefined): string[] {
  const { t } = useTranslation();
  const people = useDirectory().data ?? [];
  const labels = useLabels().data ?? [];
  const customers = useActiveCustomers().data ?? [];
  if (!saved) return [];
  const named = (
    value: string | null,
    known: readonly { id: string; name: string }[],
    none: string,
  ) =>
    value === NONE
      ? none
      : (known.find((entry) => entry.id === value)?.name ?? t("board.filter.gone"));
  const value = (key: FilterKey, translate: TFunction): string => {
    const filter = saved.filter;
    switch (key) {
      case "person":
        return named(filter.person, people, translate("board.group.nobody"));
      case "label":
        return named(filter.label, labels, translate("board.group.noLabel"));
      case "customer":
        return named(filter.customer, customers, translate("board.group.noCustomer"));
      case "priority":
        return filter.priority ? translate(`tasks.priority.${filter.priority}`) : "";
      case "due":
        return filter.due ? translate(`board.dueGroup.${filter.due}`) : "";
    }
  };
  return activeFilters(saved.filter).map((key) =>
    t("board.filter.chip", { feature: t(FEATURE[key]), value: value(key, t) }),
  );
}

/**
 * A saved filter over all projects (B7): the open tasks it finds, in rows like "Geplant", each
 * naming its project. A filter of one project opens that project instead.
 */
export function SavedFilterPage() {
  const { t } = useTranslation();
  const { filterId = "" } = useParams();
  const filters = useSavedFilters();
  const saved = filters.data?.find((entry) => entry.id === filterId);
  usePageTitle(saved?.name);

  if (filters.isPending) return <p role="status">{t("common.loading")}</p>;
  if (!saved) return <NotFoundPage text={t("savedFilters.notFound")} />;
  if (saved.projectId !== null) return <Navigate to={savedFilterPath(saved)} replace />;
  return (
    <SelectionProvider key={saved.id}>
      <SavedFilterContent saved={saved} />
    </SelectionProvider>
  );
}

function SavedFilterContent({ saved }: { saved: SavedFilterInfo }) {
  const { t } = useTranslation();
  const user = useUser();
  const navigate = useNavigate();
  const tasks = useSavedFilterTasks(saved.id);
  const { update, remove } = useSavedFilterMutations();
  const parts = useFilterParts(saved);
  const [deleting, setDeleting] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const nameOf = useGroupName(saved.grouping);
  const phone = useIsPhone();
  const rows = useKeepRowFocus(tasks.dataUpdatedAt, () => document.getElementById("main"));
  const failure = tasks.error ?? update.error ?? remove.error;
  const groups =
    saved.grouping !== "column" && tasks.data
      ? groupTasks(tasks.data, saved.grouping, new Date(), user.timezone)
      : null;

  return (
    <div className="flex max-w-180 flex-col gap-6">
      <HeaderActions>
        {!phone && tasks.data?.length ? <SelectToggle variant="secondary" /> : null}
        <RowMenu
          ref={menu}
          label={t("settings.menuOf", { name: saved.name })}
          entries={[
            saved.pinned
              ? {
                  label: t("favorites.unpin"),
                  icon: PinOffIcon,
                  onSelect: () => {
                    update.mutate({ id: saved.id, changes: { pinned: false } });
                  },
                }
              : {
                  label: t("favorites.pin"),
                  icon: PinIcon,
                  onSelect: () => {
                    update.mutate({ id: saved.id, changes: { pinned: true } });
                  },
                },
            {
              // Printing (B9): the print view of this filter.
              label: t("print.print"),
              icon: PrinterIcon,
              handsOn: true,
              onSelect: () =>
                void navigate(`/print/filters/${saved.id}`, { state: { print: true } }),
            },
            {
              label: t("savedFilters.all"),
              icon: ListFilterIcon,
              handsOn: true,
              onSelect: () => void navigate("/filters"),
            },
            {
              label: t("common.delete"),
              icon: Trash2Icon,
              danger: true,
              handsOn: true,
              onSelect: () => {
                setDeleting(true);
              },
            },
          ]}
        />
      </HeaderActions>
      <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
        <FilterIcon aria-hidden="true" className="size-4 shrink-0" />
        {parts.length > 0 ? parts.join(" · ") : t("savedFilters.everything")}
      </p>
      {phone && tasks.data?.length ? (
        <div className="-my-3 flex">
          <SelectToggle variant="plain" />
        </div>
      ) : null}
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {tasks.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {tasks.data?.length === 0 ? (
        <EmptyState
          icon={FilterIcon}
          title={t("empty.savedFilter.title")}
          text={t("empty.savedFilter.text")}
          action={
            <Button asChild variant="secondary">
              <Link to="/filters">{t("savedFilters.all")}</Link>
            </Button>
          }
        />
      ) : null}
      <div ref={rows} className="flex flex-col gap-6">
        {groups ? (
          groups.map((group) => (
            <Section
              key={group.key}
              title={nameOf(group)}
              tasks={group.tasks as readonly ViewTask[]}
            />
          ))
        ) : tasks.data?.length ? (
          <TaskRows tasks={tasks.data} canEdit={canEdit} context={projectOf} />
        ) : null}
      </div>
      <SelectionBar tasks={tasks.data ?? []} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("savedFilters.deleteTitle", { name: saved.name })}
        text={t("savedFilters.deleteText")}
        confirmLabel={t("common.delete")}
        pending={remove.isPending}
        returnFocus={() => menu.current}
        onConfirm={() => {
          remove.mutate(saved.id, {
            onSuccess: () => void navigate("/filters", { replace: true }),
            onSettled: () => {
              setDeleting(false);
            },
          });
        }}
      />
    </div>
  );
}

function Section({ title, tasks }: { title: string; tasks: readonly ViewTask[] }) {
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
