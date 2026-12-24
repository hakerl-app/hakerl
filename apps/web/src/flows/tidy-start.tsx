import { ZapIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { giveFocus } from "@/lib/give-focus";

import { type TidySource, type TidyTask, TidyUp } from "./tidy-up";

/**
 * The button "Aufräumen" (B11) and the flow it opens. In the header it is secondary, as
 * "Filter"; on a phone it stands plain above the list. Without tasks to sort there is none.
 * The flow goes through the tasks as they are when it opens.
 */
export function TidyUpStart({
  source,
  tasks,
  variant,
}: {
  source: TidySource;
  tasks: readonly TidyTask[];
  variant: "secondary" | "plain";
}) {
  const { t } = useTranslation();
  const button = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<{ tasks: readonly TidyTask[]; time: number } | null>(null);
  if (tasks.length === 0 && !opened) return null;
  return (
    <>
      <Button
        ref={button}
        type="button"
        variant={variant}
        aria-haspopup="dialog"
        onClick={() => {
          setOpened((current) => ({ tasks: [...tasks], time: (current?.time ?? 0) + 1 }));
        }}
      >
        <ZapIcon aria-hidden="true" />
        {t("tidy.start")}
      </Button>
      {opened ? (
        <TidyUp
          key={opened.time}
          open
          onOpenChange={(open) => {
            if (!open) setOpened(null);
          }}
          source={source}
          tasks={opened.tasks}
          returnFocus={() => {
            // Without tasks left the button is gone: then the page takes the focus.
            giveFocus(button.current ?? document.getElementById("main"));
          }}
        />
      ) : null}
    </>
  );
}
