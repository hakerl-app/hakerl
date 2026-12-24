import { TargetIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { giveFocus } from "@/lib/give-focus";

import { type FocusTask, FocusTunnel } from "./focus-tunnel";

/**
 * The button "Fokus" of "Mein Tag" (B12) and the tunnel it opens. In the header it is
 * secondary; on a phone it stands plain at the group "Heute". Without an open task there is
 * none. The tunnel goes through the tasks as they are when it opens.
 */
export function FocusStart({
  tasks,
  variant,
}: {
  tasks: readonly FocusTask[];
  variant: "secondary" | "plain";
}) {
  const { t } = useTranslation();
  const button = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<readonly FocusTask[] | null>(null);
  if (tasks.length === 0 && !opened) return null;
  return (
    <>
      <Button
        ref={button}
        type="button"
        variant={variant}
        aria-haspopup="dialog"
        onClick={() => {
          setOpened([...tasks]);
        }}
      >
        <TargetIcon aria-hidden="true" />
        {t("focus.title")}
      </Button>
      {opened ? (
        <FocusTunnel
          open
          onOpenChange={(open) => {
            if (!open) setOpened(null);
          }}
          tasks={opened}
          returnFocus={() => {
            // Without tasks left the button is gone: then the page takes the focus.
            giveFocus(button.current ?? document.getElementById("main"));
          }}
        />
      ) : null}
    </>
  );
}
