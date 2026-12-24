import {
  addDays,
  type BulkChange,
  hasProjectRole,
  TASK_PRIORITIES,
  type TaskSummary,
} from "@hakerl/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  FlagIcon,
  FolderInputIcon,
  type LucideIcon,
  TagIcon,
  Trash2Icon,
  UserIcon,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { useOfferUndo } from "@/layout/undo-context";
import { useToday } from "@/lib/use-today";
import { useDirectory, useInbox, useProjects } from "@/projects/queries";
import { useLabels } from "@/tasks/queries";

import { restoreTasks, useBulkChange } from "./queries";
import { useSelection } from "./selection-context";

const ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-well";

/** A button of the bar that opens a menu of choices. */
function BarMenu({
  icon: Icon,
  label,
  disabled,
  children,
}: {
  icon: LucideIcon;
  label: string;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <Button type="button" variant="secondary" disabled={disabled}>
          <Icon aria-hidden="true" />
          {label}
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          side="top"
          sideOffset={6}
          className="z-[60] flex max-h-80 min-w-56 flex-col overflow-y-auto rounded-lg border bg-card p-1.5 text-foreground shadow-float"
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** The next Monday after today. */
function nextMonday(today: string): string {
  const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay();
  return addDays(today, (8 - weekday) % 7 || 7);
}

/**
 * The bar of a choice (G4, design guide "Auswahlleiste"): at the lower edge of the page,
 * how many tasks are ticked, what can be done with all of them, and "Fertig". After a change
 * the notice offers "Rückgängig" for all of them together.
 */
export function SelectionBar({ tasks }: { tasks: readonly TaskSummary[] }) {
  const { t } = useTranslation();
  const selection = useSelection();
  const queryClient = useQueryClient();
  const offerUndo = useOfferUndo();
  const bulk = useBulkChange();
  const today = useToday();
  const people = useDirectory();
  const labels = useLabels();
  const projects = useProjects();
  const inbox = useInbox();
  const bar = useRef<HTMLDivElement>(null);
  const selecting = selection?.selecting ?? false;

  // The notices at the lower edge stand above the bar while it is there.
  useEffect(() => {
    const element = bar.current;
    if (!selecting || !element) return;
    const root = document.documentElement;
    const measure = () => {
      root.style.setProperty("--selection-bar", `${String(element.offsetHeight + 8)}px`);
    };
    measure();
    // The bar grows when its buttons wrap onto a second line.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--selection-bar");
    };
  }, [selecting]);

  if (!selection || !selecting) return null;
  const chosen = tasks.filter((task) => selection.selected.has(task.id));
  const count = chosen.length;
  const none = count === 0 || bulk.isPending;
  const run = (change: BulkChange, leaves = false) => {
    const taskIds = chosen.map((task) => task.id);
    bulk.mutate(
      { taskIds, change },
      {
        onSuccess: (result) => {
          // Tasks that left the page are no longer ticked.
          if (leaves) selection.keep([]);
          offerUndo({
            text: t("selection.changed", { count: taskIds.length }),
            undo: () => restoreTasks(queryClient, result.before),
          });
        },
      },
    );
  };
  const everyone = (test: (task: TaskSummary) => boolean) => count > 0 && chosen.every(test);
  const targets = [
    ...(inbox.data ? [{ id: inbox.data.id, name: t("nav.inbox") }] : []),
    ...(projects.data ?? []).filter((project) => hasProjectRole(project.role, "EDIT")),
  ];

  return (
    <div
      ref={bar}
      role="region"
      aria-label={t("selection.bar")}
      data-selection-bar
      className="sticky bottom-2 z-30 md:bottom-[calc(0.5rem+var(--inset-bottom))] mt-4 flex flex-col gap-2 rounded-xl border bg-card p-3 text-foreground shadow-float"
    >
      <FormError message={bulk.error ? errorMessage(t, bulk.error) : null} />
      <div className="flex flex-wrap items-center gap-2">
        <p aria-live="polite" className="mr-2 font-medium">
          {t("selection.count", { count })}
        </p>
        <Button
          type="button"
          variant="secondary"
          disabled={none}
          onClick={() => {
            run({ kind: "done", done: !everyone((task) => task.done) });
          }}
        >
          <CircleCheckIcon aria-hidden="true" />
          {everyone((task) => task.done) ? t("selection.reopen") : t("selection.done")}
        </Button>
        <BarMenu icon={CalendarIcon} label={t("selection.due")} disabled={none}>
          {(
            [
              ["today", today],
              ["tomorrow", addDays(today, 1)],
              ["nextWeek", nextMonday(today)],
            ] as const
          ).map(([key, date]) => (
            <DropdownMenu.Item
              key={key}
              className={ITEM}
              onSelect={() => {
                run({ kind: "due", due: { date, time: null } });
              }}
            >
              {t(`selection.dueChoice.${key}`)}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item
            className={ITEM}
            onSelect={() => {
              run({ kind: "due", due: null });
            }}
          >
            {t("selection.dueChoice.none")}
          </DropdownMenu.Item>
        </BarMenu>
        <BarMenu icon={FlagIcon} label={t("selection.priority")} disabled={none}>
          {[...TASK_PRIORITIES].reverse().map((priority) => (
            <DropdownMenu.Item
              key={priority}
              className={ITEM}
              onSelect={() => {
                run({ kind: "priority", priority });
              }}
            >
              {t(`tasks.priority.${priority}`)}
            </DropdownMenu.Item>
          ))}
        </BarMenu>
        <BarMenu icon={UserIcon} label={t("selection.assignee")} disabled={none}>
          {(people.data ?? []).map((person) => {
            const all = everyone((task) => task.assignees.some((entry) => entry.id === person.id));
            return (
              <DropdownMenu.CheckboxItem
                key={person.id}
                className={ITEM}
                checked={all}
                onSelect={() => {
                  run({ kind: "assignee", userId: person.id, add: !all });
                }}
              >
                <span className="min-w-0 flex-1 name-wrap">{person.name}</span>
                <DropdownMenu.ItemIndicator>
                  <CheckIcon aria-hidden="true" className="size-4.5 text-primary" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.CheckboxItem>
            );
          })}
        </BarMenu>
        <BarMenu icon={TagIcon} label={t("selection.label")} disabled={none}>
          {(labels.data ?? []).map((label) => {
            const all = everyone((task) => task.labels.some((entry) => entry.id === label.id));
            return (
              <DropdownMenu.CheckboxItem
                key={label.id}
                className={ITEM}
                checked={all}
                onSelect={() => {
                  run({ kind: "label", labelId: label.id, add: !all });
                }}
              >
                <span className="min-w-0 flex-1 name-wrap">{label.name}</span>
                <DropdownMenu.ItemIndicator>
                  <CheckIcon aria-hidden="true" className="size-4.5 text-primary" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.CheckboxItem>
            );
          })}
        </BarMenu>
        <BarMenu icon={FolderInputIcon} label={t("selection.move")} disabled={none}>
          {targets.map((project) => (
            <DropdownMenu.Item
              key={project.id}
              className={ITEM}
              onSelect={() => {
                run({ kind: "move", projectId: project.id }, true);
              }}
            >
              <span className="min-w-0 flex-1 name-wrap">{project.name}</span>
            </DropdownMenu.Item>
          ))}
        </BarMenu>
        <Button
          type="button"
          variant="plain"
          tone="danger"
          disabled={none}
          onClick={() => {
            run({ kind: "trash" }, true);
          }}
        >
          <Trash2Icon aria-hidden="true" />
          {t("selection.trash")}
        </Button>
        <Button type="button" variant="plain" className="ml-auto" onClick={selection.stop}>
          {t("selection.finish")}
        </Button>
      </div>
    </div>
  );
}
