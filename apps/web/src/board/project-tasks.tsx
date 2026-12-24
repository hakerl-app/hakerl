import { hasProjectRole, type ProjectInfo, type TaskSummary } from "@hakerl/shared";
import { ChartColumnIcon, NotebookPenIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/checkbox";
import { HeaderActions } from "@/layout/header-actions";
import { useIsPhone } from "@/lib/use-is-phone";
import { ProjectMenu } from "@/projects/project-menu";
import { BoardAi } from "@/ai/board-ai";
import { CapturePaste } from "@/ai/capture-button";
import { useProjectFields } from "@/projects/fields-query";
import { useArchiveDone, useBoard } from "@/tasks/queries";
import { TaskList } from "@/tasks/task-list";

import { WaitingProvider } from "./waiting";
import { Board } from "./board";
import { NewColumnForm } from "./new-column-form";
import { type ProjectView, readView, VIEW_OPTIONS, withView } from "./project-view";
import { Swimlanes } from "./swimlanes";
import { TaskCalendar } from "./task-calendar";
import { TaskTable } from "./task-table";
import { ViewMenu } from "./view-menu";
import { FilterStatus, FilterWindow } from "./filter-bar";
import { SaveFilterDialog } from "./save-filter-dialog";
import { SelectionBar } from "@/selection/selection-bar";
import { SelectionProvider, SelectToggle } from "@/selection/selection";
import {
  isFiltering,
  matches,
  readFilter,
  readGrouping,
  usableGrouping,
  withChoice,
  withFieldCondition,
  withoutFilters,
} from "./filters";

interface ProjectTasksProps {
  project: ProjectInfo;
  /** Archives the project (from its menu); the page shows the result. */
  onArchiveProject?: (() => void) | undefined;
}

/**
 * The tasks of a project in one of its looks at the same data (C1, C2, C6, C7): the board with
 * its columns, the list in sections, the table, or the calendar. A project with several columns opens as a
 * board, one with a single column as a list; the switch decides otherwise. Lists have no
 * board, no table and no calendar.
 *
 * The switch, the filter button and the menu of the project stand in the header (U4, U11);
 * below it only tasks, and the filter fields while they are open (C3). While a filter hides
 * tasks, nothing is ordered by hand: the place of a task among hidden ones could not be told.
 */
export function ProjectTasks({ project, onArchiveProject }: ProjectTasksProps) {
  const { t } = useTranslation();
  const user = useUser();
  const [params, setParams] = useSearchParams();
  const board = useBoard(project.id);
  // The own fields (A15): a condition of the filter each. A list has none.
  const fields = useProjectFields(project.id, project.kind === "PROJECT").data ?? [];
  const archiveDone = useArchiveDone(project.id);
  const phone = useIsPhone();
  const canEdit = hasProjectRole(project.role, "EDIT");
  const hasBoard = project.kind === "PROJECT";
  const several = (board.data?.columns.length ?? 1) > 1;
  const view = readView(params, { hasBoard, severalColumns: several });

  const filter = readFilter(params);
  const filtering = isFiltering(filter);
  // Grouping belongs to the list, where it makes sections, and to the board, where it makes
  // lanes (C8). Table and calendar have their own order.
  const grouping =
    view === "list" || view === "board" ? usableGrouping(readGrouping(params), fields) : "column";
  // The window with the filters (V31): closed until asked for. What is on shows as chips.
  const [open, setOpen] = useState(false);
  // "Filter speichern" (B7): a dialog of its own after the window closed.
  const [saving, setSaving] = useState(false);
  const now = new Date();
  const visible = (task: TaskSummary) => matches(task, filter, now, user.timezone);
  const tasks = board.data?.tasks ?? [];
  // Choosing many (G4): in the list and the table, not on the board, where cards are dragged.
  const choosable = canEdit && (view === "list" || view === "table") && tasks.length > 0;

  // The form for a new column (C1), shown above the board. The button "Neue Spalte" opens it,
  // in the header or, on a phone, at the tabs of the columns; so does the menu of the project.
  const [addingColumn, setAddingColumn] = useState(false);
  const mayAddColumn = hasBoard && canEdit;
  // The button that asked for the form: the focus goes back to it. From the menu, which is
  // closed by then, it goes to the button of the menu.
  const columnOpener = useRef<HTMLElement | null>(null);
  const choose = (next: ProjectView) => {
    // The form for a new column belongs to the board and goes with it.
    if (next !== "board") setAddingColumn(false);
    setParams(withView(params, next), { replace: true });
  };
  const openColumnForm = (opener: HTMLElement | null) => {
    columnOpener.current = opener;
    if (view !== "board") choose("board");
    // Already open: the field takes the focus again.
    if (addingColumn) document.querySelector<HTMLElement>("[data-new-column]")?.focus();
    setAddingColumn(true);
  };
  const closeColumnForm = () => {
    setAddingColumn(false);
    (columnOpener.current ?? document.querySelector<HTMLElement>("[data-project-menu]"))?.focus();
  };

  // One window for the filters, wherever its button stands.
  const filterWindow = (
    <FilterWindow
      phone={phone}
      open={open}
      onOpenChange={setOpen}
      tasks={tasks}
      fields={fields}
      filter={filter}
      grouping={grouping}
      canGroup={view === "list" || view === "board"}
      hasColumns={hasBoard && several}
      onChange={(key, value) => {
        setParams(withChoice(params, key, value), { replace: true });
      }}
      onFieldChange={(fieldId, condition) => {
        setParams(withFieldCondition(params, fieldId, condition), { replace: true });
      }}
      onReset={() => {
        setParams(withoutFilters(params), { replace: true });
      }}
      onSave={() => {
        setSaving(true);
      }}
    />
  );

  return (
    <WaitingProvider board={board.data}>
      {/* Tasks of the list and the table can be chosen and changed together (G4). */}
      <SelectionProvider resetOn={view}>
        <div className="flex flex-col gap-4">
          <HeaderActions>
            {/*
          In a wide window the switch and the filter stand in the header. On a phone the
          header has one line for the title (V36): both stand in the row below it (V68).
        */}
            {hasBoard && !phone ? (
              <Segmented
                name="ansicht"
                aria-label={t("board.view")}
                value={view}
                onValueChange={choose}
                options={VIEW_OPTIONS.map(({ value, icon: Icon, label }) => ({
                  value,
                  label: (
                    <>
                      <Icon aria-hidden="true" className="size-4 shrink-0" />
                      {t(label)}
                    </>
                  ),
                }))}
              />
            ) : null}
            {phone ? null : filterWindow}
            {/*
              "Neue Spalte" in sight, not only in the menu: it is looked for at the board. On a
              phone the "+" at the tabs of the columns does the same.
            */}
            {mayAddColumn && !phone && view === "board" ? (
              <Button
                type="button"
                // Without a frame: in the header only "Filter" has one (V20). The accent colour
                // makes it stand out from the quiet symbols.
                variant="plain"
                tone="accent"
                data-add-column
                onClick={(event) => {
                  openColumnForm(event.currentTarget);
                }}
              >
                <PlusIcon aria-hidden="true" />
                {t("board.addColumn")}
              </Button>
            ) : null}
            {/* The AI for the whole project (V67): in sight, on a phone in the row below. */}
            {phone ? null : <BoardAi project={project} canEdit={canEdit} />}
            {/* Where there is room, the pages of the project need no menu (V68). */}
            {phone || !hasBoard ? null : (
              <>
                <Button
                  asChild
                  variant="plain"
                  tone="quiet"
                  className="hidden min-[118.75rem]:inline-flex"
                >
                  <Link to={`/projects/${project.id}/overview`}>
                    <ChartColumnIcon aria-hidden="true" />
                    {t("projects.overviewPage.title")}
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="plain"
                  tone="quiet"
                  className="hidden min-[118.75rem]:inline-flex"
                >
                  <Link to={`/projects/${project.id}/notes`}>
                    <NotebookPenIcon aria-hidden="true" />
                    {t("notes.heading")}
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="plain"
                  tone="quiet"
                  className="hidden min-[118.75rem]:inline-flex"
                >
                  <Link to={`/projects/${project.id}/settings`}>
                    <SettingsIcon aria-hidden="true" />
                    {t("projects.menu.settings")}
                  </Link>
                </Button>
              </>
            )}
            <ProjectMenu
              project={project}
              canEdit={canEdit}
              hasDone={tasks.some((task) => task.done)}
              onArchiveDone={() => {
                archiveDone.mutate();
              }}
              onArchiveProject={onArchiveProject}
              // A new column belongs to the board: from the list, the menu leads there first.
              onAddColumn={
                mayAddColumn
                  ? () => {
                      openColumnForm(null);
                    }
                  : undefined
              }
            />
            {choosable && !phone ? <SelectToggle variant="secondary" /> : null}
          </HeaderActions>
          {phone ? (
            // What is used all the time stands in sight, not in the menu (V68).
            <div className="-mx-2 -my-2 flex flex-wrap" data-project-row>
              {hasBoard ? <ViewMenu value={view} onChange={choose} /> : null}
              {filterWindow}
              {choosable ? <SelectToggle variant="plain" /> : null}
              <BoardAi project={project} canEdit={canEdit} />
            </div>
          ) : null}

          <SaveFilterDialog
            open={saving}
            onOpenChange={setSaving}
            projectId={project.id}
            filter={filter}
            grouping={grouping}
            view={view}
            returnFocus={() =>
              document.querySelector<HTMLElement>("[data-filter-toggle], [data-project-menu]")
            }
          />
          <FilterStatus
            tasks={tasks}
            fields={fields}
            filter={filter}
            onRemove={(key) => {
              setParams(withChoice(params, key, null), { replace: true });
            }}
            onRemoveField={(fieldId) => {
              setParams(withFieldCondition(params, fieldId, null), { replace: true });
            }}
            shown={tasks.filter(visible).length}
            total={tasks.length}
            onReset={() => {
              setParams(withoutFilters(params), { replace: true });
            }}
          />
          {canEdit && (filtering || grouping !== "column") ? (
            <p className="text-sm text-muted-foreground">
              {t(
                filtering
                  ? "board.filter.noOrdering"
                  : view === "board"
                    ? "board.filter.lanes"
                    : "board.filter.noOrderingGrouped",
              )}
            </p>
          ) : null}
          {/* What "Erledigte archivieren" in the menu did, in words. */}
          <FormError message={archiveDone.error ? errorMessage(t, archiveDone.error) : null} />
          <p role="status" className={archiveDone.data ? "text-muted-foreground" : "sr-only"}>
            {archiveDone.data
              ? t("tasks.archive.archivedCount", { count: archiveDone.data.count })
              : ""}
          </p>
          {/* A picture pasted on the board opens "Aufgaben aus Text oder Bild" (K13). */}
          {view === "board" && canEdit ? <CapturePaste /> : null}
          {view === "board" && mayAddColumn && addingColumn ? (
            <NewColumnForm projectId={project.id} onClose={closeColumnForm} />
          ) : null}
          {view === "board" && grouping !== "column" ? (
            <Swimlanes
              projectId={project.id}
              canEdit={canEdit}
              grouping={grouping}
              fields={fields}
              locked={filtering}
              {...(filtering ? { visible } : {})}
            />
          ) : view === "board" ? (
            <Board
              projectId={project.id}
              canEdit={canEdit}
              {...(mayAddColumn ? { onAddColumn: openColumnForm } : {})}
              {...(filtering ? { visible, locked: true } : {})}
            />
          ) : view === "calendar" ? (
            <TaskCalendar
              projectId={project.id}
              canEdit={canEdit}
              {...(filtering ? { visible } : {})}
            />
          ) : view === "table" ? (
            <TaskTable
              projectId={project.id}
              role={project.role}
              {...(filtering ? { visible } : {})}
            />
          ) : (
            <div className="w-full max-w-180">
              <TaskList
                projectId={project.id}
                role={project.role}
                sections={hasBoard}
                grouping={grouping}
                fields={fields}
                {...(filtering ? { visible, locked: true } : {})}
              />
            </div>
          )}
          {choosable ? <SelectionBar tasks={tasks.filter(visible)} /> : null}
        </div>
      </SelectionProvider>
    </WaitingProvider>
  );
}
