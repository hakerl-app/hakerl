import { hasProjectRole, type ProjectInfo, type TaskSummary } from "@hakerl/shared";
import { FolderInputIcon, ListTodoIcon, PlusIcon, SquareKanbanIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { useProjects } from "@/projects/queries";

const ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-muted";

interface MoveMenuProps {
  task: TaskSummary;
  /** Called with the project or list that was chosen. */
  onChoose: (target: ProjectInfo) => void;
}

/**
 * The button "Verschieben" in a row of the inbox (U3): a menu of the projects and lists the
 * user may edit. Choosing an entry moves the task, without opening it. The menu acts on Enter
 * or a click only; the arrow keys just walk it (decisions, "Oberfläche: Auswahl
 * und Fokus").
 */
export function MoveMenu({ task, onChoose }: MoveMenuProps) {
  const { t } = useTranslation();
  const projects = useProjects();
  const trigger = useRef<HTMLButtonElement>(null);
  const targets = (projects.data ?? []).filter(
    (project) => project.id !== task.projectId && hasProjectRole(project.role, "EDIT"),
  );
  return (
    // Not modal: the page behind stays reachable, as with the menu of a project (U4).
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="plain"
          tone="quiet"
          aria-label={t("tasks.moveMenu.open", { title: task.title })}
          title={t("tasks.moveMenu.button")}
          className="shrink-0"
        >
          <FolderInputIcon aria-hidden="true" />
          {/* Narrow rows (phone) show the icon only. */}
          <span className="hidden @2xl:inline">{t("tasks.moveMenu.button")}</span>
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 flex max-h-(--radix-dropdown-menu-content-available-height) max-w-[min(20rem,calc(100vw-1rem))] min-w-56 flex-col overflow-y-auto rounded-lg border bg-card p-1.5 text-foreground shadow-float"
        >
          <DropdownMenu.Label className="px-3 py-1.5 text-xs font-semibold text-muted-foreground">
            {t("tasks.moveMenu.heading")}
          </DropdownMenu.Label>
          {targets.map((target) => {
            const Icon = target.kind === "LIST" ? ListTodoIcon : SquareKanbanIcon;
            return (
              <DropdownMenu.Item
                key={target.id}
                className={ITEM}
                onSelect={() => {
                  // Back to the button right away, not only once the menu has closed: the
                  // row may be gone by then, and the focus is to pass on to the row that
                  // takes its place.
                  trigger.current?.focus();
                  onChoose(target);
                }}
              >
                <Icon aria-hidden="true" className="size-4.5 shrink-0" />
                <span className="min-w-0 name-wrap">{target.name}</span>
              </DropdownMenu.Item>
            );
          })}
          {projects.isPending ? (
            <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
              {t("common.loading")}
            </p>
          ) : targets.length === 0 ? (
            // Nowhere to move to yet: say so and offer the way to a first project.
            <>
              <p className="px-3 py-2 text-sm text-muted-foreground">{t("tasks.moveMenu.none")}</p>
              <DropdownMenu.Item asChild className={ITEM}>
                <Link to="/projects/new">
                  <PlusIcon aria-hidden="true" className="size-4.5 shrink-0" />
                  {t("nav.newProject")}
                </Link>
              </DropdownMenu.Item>
            </>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
