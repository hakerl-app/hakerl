import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { type ProjectView, VIEW_OPTIONS } from "./project-view";

/**
 * The switch between board, list, table and calendar on a phone (V68). Four words side by side
 * have no room there: the button names the look that is on and opens the others.
 */
export function ViewMenu({
  value,
  onChange,
}: {
  value: ProjectView;
  onChange: (view: ProjectView) => void;
}) {
  const { t } = useTranslation();
  const current = VIEW_OPTIONS.find((option) => option.value === value) ?? VIEW_OPTIONS[0];
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button
          type="button"
          variant="plain"
          aria-label={t("board.viewNow", { view: t(current.label) })}
        >
          <current.icon aria-hidden="true" />
          {t(current.label)}
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 flex min-w-56 flex-col rounded-lg border bg-card p-1.5 text-foreground shadow-float"
        >
          <DropdownMenu.RadioGroup
            value={value}
            onValueChange={(next) => {
              const chosen = VIEW_OPTIONS.find((option) => option.value === next);
              if (chosen) onChange(chosen.value);
            }}
          >
            {VIEW_OPTIONS.map(({ value: view, icon: Icon, label }) => (
              <DropdownMenu.RadioItem
                key={view}
                value={view}
                className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-muted"
              >
                <Icon aria-hidden="true" className="size-4.5" />
                {t(label)}
                <DropdownMenu.ItemIndicator className="ml-auto text-primary">
                  <CheckIcon aria-hidden="true" className="size-4.5" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
