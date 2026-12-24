import { type LucideIcon, MoreHorizontalIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { type Ref, useRef } from "react";

import { cn } from "@/lib/utils";

import { Button } from "./button";

/** One entry of a menu: a symbol, a word, and what happens. */
export interface MenuEntry {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  /** Stands below a line, in the colour of danger: blocking, deleting. */
  danger?: boolean;
  disabled?: boolean;
  /**
   * Something else takes the keyboard after the menu closed (a field, a dialog): the focus is
   * not pulled back to the button of the menu.
   */
  handsOn?: boolean;
}

const ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-well data-disabled:cursor-not-allowed data-disabled:text-muted-foreground";

interface RowMenuProps {
  /** Name of the button, e.g. "Menü für Max Steiner". */
  label: string;
  entries: readonly MenuEntry[];
  /** The button, for whoever gives the focus back to it later. */
  ref?: Ref<HTMLButtonElement>;
}

/**
 * The menu of a row (design guide, "Gestaltung 2": "Menü"): behind three dots at the end of
 * the row stands what is rarely needed. Dangerous entries stand below a line. Not modal: the
 * page stays what it is for screen readers, and a click elsewhere closes the menu.
 */
export function RowMenu({ label, entries, ref }: RowMenuProps) {
  const handedOn = useRef(false);
  const plain = entries.filter((entry) => !entry.danger);
  const danger = entries.filter((entry) => entry.danger);
  const item = (entry: MenuEntry) => (
    <DropdownMenu.Item
      key={entry.label}
      className={cn(ITEM, entry.danger && "text-destructive")}
      disabled={entry.disabled}
      onSelect={() => {
        handedOn.current = entry.handsOn ?? false;
        entry.onSelect();
      }}
    >
      <entry.icon aria-hidden="true" className="size-4.5" />
      {entry.label}
    </DropdownMenu.Item>
  );
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button ref={ref} type="button" variant="icon" aria-label={label}>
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
          {plain.map(item)}
          {plain.length > 0 && danger.length > 0 ? (
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
          ) : null}
          {danger.map(item)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
