import type { ColumnInfo } from "@hakerl/shared";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CircleCheckIcon,
  CircleSlashIcon,
  GaugeIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { AlertDialog, DropdownMenu } from "radix-ui";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";

import type { useColumnMutations } from "./queries";

interface ColumnMenuProps {
  column: ColumnInfo;
  columns: readonly ColumnInfo[];
  mutations: ReturnType<typeof useColumnMutations>;
  /** Turns the name of the column into a field. */
  onRename: () => void;
  /** Turns the limit of the column into a field (C13). */
  onLimit: () => void;
  /** Called when the column starts to move: the board keeps the focus on this menu. */
  onMove: () => void;
  /** Called when the column is deleted: the board moves the focus on. */
  onDeleted: () => void;
}

const ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-well data-disabled:cursor-not-allowed data-disabled:text-muted-foreground";

/**
 * The menu of a column of the board (C1, V30), behind three dots next to its name: renaming
 * (right in the title), its limit of open cards (C13, not at the done column), marking it as
 * the done column (C11), moving it left or right, and deleting it. The tasks of a deleted column move to another column; the last column stays.
 */
export function ColumnMenu({
  column,
  columns,
  mutations,
  onRename,
  onLimit,
  onMove,
  onDeleted,
}: ColumnMenuProps) {
  const { t } = useTranslation();
  const { update, remove } = mutations;
  const trigger = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  // True while something else takes the keyboard after the menu closed: the field for the
  // name, or the question before deleting.
  const handedOn = useRef(false);
  const others = columns.filter((other) => other.id !== column.id);
  // What was picked counts only while that column still exists; otherwise the first one,
  // which is also what the field shows. So the request never names another column than the
  // page does, whatever happened to the columns while the question was open.
  const [picked, setPicked] = useState<string | null>(null);
  const target = others.some((other) => other.id === picked)
    ? (picked ?? "")
    : (others[0]?.id ?? "");
  const targetId = useId();
  const place = columns.findIndex((other) => other.id === column.id);
  const busy = update.isPending || remove.isPending;

  const move = (by: 1 | -1) => {
    if (busy) return;
    onMove();
    update.mutate({ id: column.id, changes: { position: place + by } });
  };

  return (
    <>
      {/*
        Not modal: the rest of the page stays what it is for screen readers while the menu is
        open. A click elsewhere or the tab key closes the menu.
      */}
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="icon"
            data-column-menu={column.id}
            aria-label={t("board.columnMenu", { name: column.name })}
          >
            <MoreHorizontalIcon aria-hidden="true" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            onCloseAutoFocus={(event) => {
              if (!handedOn.current) return;
              handedOn.current = false;
              event.preventDefault();
            }}
            className="z-50 flex max-h-(--radix-dropdown-menu-content-available-height) max-w-72 min-w-56 flex-col overflow-y-auto rounded-lg border bg-card p-1.5 text-foreground shadow-float"
          >
            <DropdownMenu.Item
              className={ITEM}
              onSelect={() => {
                handedOn.current = true;
                onRename();
              }}
            >
              <PencilIcon aria-hidden="true" className="size-4.5" />
              {t("board.renameColumn")}
            </DropdownMenu.Item>
            {column.done ? null : (
              // The limit (C13): a small field in the head, like the name.
              <DropdownMenu.Item
                className={ITEM}
                onSelect={() => {
                  handedOn.current = true;
                  onLimit();
                }}
              >
                <GaugeIcon aria-hidden="true" className="size-4.5" />
                {t("board.limitColumn")}
              </DropdownMenu.Item>
            )}
            {column.done || column.limit == null ? null : (
              <DropdownMenu.Item
                className={ITEM}
                disabled={busy}
                onSelect={() => {
                  update.mutate({ id: column.id, changes: { limit: null } });
                }}
              >
                <CircleSlashIcon aria-hidden="true" className="size-4.5" />
                {t("board.limitRemove")}
              </DropdownMenu.Item>
            )}
            {/* The done column (C11): cards dragged here are checked off, and what is checked
                off comes here. An entry of a menu acts when it is chosen, so it saves at once. */}
            <DropdownMenu.CheckboxItem
              className={ITEM}
              checked={column.done}
              disabled={busy}
              onCheckedChange={(next) => {
                update.mutate({ id: column.id, changes: { done: next } });
              }}
            >
              <CircleCheckIcon aria-hidden="true" className="size-4.5" />
              {t("board.asDoneColumn")}
              <DropdownMenu.ItemIndicator className="ml-auto text-primary">
                <CheckIcon aria-hidden="true" className="size-4.5" />
              </DropdownMenu.ItemIndicator>
            </DropdownMenu.CheckboxItem>
            <DropdownMenu.Item
              className={ITEM}
              disabled={busy || place === 0}
              onSelect={() => {
                move(-1);
              }}
            >
              <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
              {t("board.columnLeft")}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={ITEM}
              disabled={busy || place === columns.length - 1}
              onSelect={() => {
                move(1);
              }}
            >
              <ArrowRightIcon aria-hidden="true" className="size-4.5" />
              {t("board.columnRight")}
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.Item
              className={`${ITEM} text-destructive data-disabled:text-muted-foreground`}
              disabled={busy || others.length === 0}
              onSelect={() => {
                handedOn.current = true;
                setDeleting(true);
              }}
            >
              <Trash2Icon aria-hidden="true" className="size-4.5" />
              {t("board.deleteColumnShort")}
            </DropdownMenu.Item>
            {others.length === 0 ? (
              <p className="px-3 pb-1.5 text-sm text-muted-foreground">{t("board.lastColumn")}</p>
            ) : null}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {/* Deleting asks where the tasks go, and asks once: nothing of them is lost. */}
      <AlertDialog.Root open={deleting} onOpenChange={setDeleting}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-40 bg-scrim" />
          <AlertDialog.Content
            onCloseAutoFocus={(event) => {
              // After "Abbrechen" the focus goes back to the menu of the column. After
              // deleting, the column is gone: the board moves the focus on.
              event.preventDefault();
              trigger.current?.focus();
            }}
            className="fixed top-[20vh] left-1/2 z-50 flex w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-4 rounded-xl bg-card p-5 text-foreground shadow-float"
          >
            <div className="flex flex-col gap-1.5">
              <AlertDialog.Title className="font-heading text-lg font-semibold">
                {t("board.deleteColumn", { name: column.name })}
              </AlertDialog.Title>
              <AlertDialog.Description className="text-muted-foreground">
                {t("board.deleteColumnHint")}
              </AlertDialog.Description>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={targetId} className="field-label">
                {t("board.moveTasksTo")}
              </label>
              <Select
                id={targetId}
                value={target}
                onValueChange={setPicked}
                options={others.map((other) => ({ value: other.id, label: other.name }))}
              />
            </div>
            {/* In a dialog: "Abbrechen" on the left, the main button on the right (V2). */}
            <div className="flex flex-wrap justify-end gap-2 max-md:flex-col-reverse">
              <AlertDialog.Cancel asChild>
                <Button type="button" variant="secondary">
                  {t("common.cancel")}
                </Button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => {
                    onDeleted();
                    remove.mutate({ id: column.id, moveTo: target || null });
                  }}
                >
                  {t("board.deleteColumnShort")}
                </Button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  );
}
