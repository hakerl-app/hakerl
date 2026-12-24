import type { ProjectInfo } from "@hakerl/shared";
import {
  ArrowLeftIcon,
  FolderInputIcon,
  ListTodoIcon,
  type LucideIcon,
  MoreHorizontalIcon,
  SquareKanbanIcon,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { swallowNextClick } from "@/lib/swallow-click";

/** One entry of the menu of a row. */
export interface RowEntry {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
}

/** "Verschieben" as an entry with the projects and lists to choose from. */
export interface RowMove {
  readonly targets: readonly ProjectInfo[];
  readonly onChoose: (target: ProjectInfo) => void;
}

const ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-well data-disabled:cursor-not-allowed data-disabled:text-muted-foreground";
const SURFACE =
  "z-50 flex max-h-(--radix-dropdown-menu-content-available-height) max-w-[min(20rem,calc(100vw-1rem))] min-w-56 flex-col overflow-y-auto rounded-lg border bg-card p-1.5 text-foreground shadow-float";

/**
 * The menu of a row on a phone (V54): the one symbol at its right end, "…". What stood in the
 * row before stands here: the star, "Verschieben", "Aus Mein Tag entfernen", and the way to
 * move the row up or down without dragging it. A swipe to the left opens it too.
 */
export function RowActions({
  title,
  entries,
  move,
  open,
  onOpenChange,
}: {
  /** The title of the task: the button is named after it. */
  title: string;
  entries: readonly RowEntry[];
  move?: RowMove | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  // "Verschieben" shows the projects and lists in the same menu, not in a second one: on a
  // narrow screen a menu beside the menu has no room.
  const [choosing, setChoosing] = useState(false);
  if (entries.length === 0 && !move) return null;
  const select = (action: () => void) => () => {
    swallowNextClick();
    action();
  };
  return (
    <DropdownMenu.Root
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (!next) setChoosing(false);
        onOpenChange(next);
      }}
    >
      <DropdownMenu.Trigger asChild>
        <Button
          type="button"
          variant="icon"
          // The matrix (B10) puts the focus here when a row moved to another field.
          data-row-menu
          aria-label={t("tasks.rowMenu", { title })}
          className="shrink-0"
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={8} className={SURFACE}>
          {choosing && move ? (
            <>
              <DropdownMenu.Label className="px-3 py-1.5 text-xs font-semibold text-muted-foreground">
                {t("tasks.moveMenu.heading")}
              </DropdownMenu.Label>
              {move.targets.map((target) => {
                const Icon = target.kind === "LIST" ? ListTodoIcon : SquareKanbanIcon;
                return (
                  <DropdownMenu.Item
                    key={target.id}
                    className={ITEM}
                    onSelect={select(() => {
                      move.onChoose(target);
                    })}
                  >
                    <Icon aria-hidden="true" className="size-4.5" />
                    <span className="min-w-0 name-wrap">{target.name}</span>
                  </DropdownMenu.Item>
                );
              })}
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item
                className={ITEM}
                onSelect={(event) => {
                  event.preventDefault();
                  setChoosing(false);
                }}
              >
                <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
                {t("tasks.moveMenu.back")}
              </DropdownMenu.Item>
            </>
          ) : (
            <>
              {entries.map((entry) => (
                <DropdownMenu.Item
                  key={entry.label}
                  className={ITEM}
                  disabled={entry.disabled}
                  onSelect={select(entry.onSelect)}
                >
                  <entry.icon aria-hidden="true" className="size-4.5" />
                  {entry.label}
                </DropdownMenu.Item>
              ))}
              {move ? (
                <DropdownMenu.Item
                  className={ITEM}
                  onSelect={(event) => {
                    // The menu stays open and shows the projects and lists.
                    event.preventDefault();
                    setChoosing(true);
                  }}
                >
                  <FolderInputIcon aria-hidden="true" className="size-4.5" />
                  {t("tasks.moveMenu.button")}
                </DropdownMenu.Item>
              ) : null}
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
