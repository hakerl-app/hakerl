import { CircleAlertIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

export interface Notice {
  id: number;
  text: string;
}

interface NoticesProps {
  notices: readonly Notice[];
  onDismiss: (id: number) => void;
  /** The notice with "Rückgängig" (V52), at the same place, below the messages. */
  children?: ReactNode;
}

/**
 * Messages of the app at the lower edge of the window, above everything else, each with a
 * button to close it (see NoticesContext), and below them the notice with "Rückgängig". Both
 * areas are live regions: a new message is read out at once, also while a dialog is open; the
 * notice after what was just done is read out when the screen reader is free.
 */
export function Notices({ notices, onDismiss, children }: NoticesProps) {
  const { t } = useTranslation();
  return (
    <div
      data-notices
      // While the bar of a choice (G4) stands at the lower edge, the notices stand above it.
      className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+var(--inset-bottom)+var(--selection-bar,0px))] z-[70] flex flex-col items-center gap-2 px-4 md:bottom-[calc(1rem+var(--inset-bottom)+var(--selection-bar,0px))]"
    >
      <div aria-live="assertive" className="flex w-full flex-col items-center gap-2">
        {notices.map((notice) => (
          <div
            key={notice.id}
            role="alert"
            className="pointer-events-auto flex w-full max-w-xl items-start gap-2 rounded-lg border border-destructive bg-card p-2 pl-3 text-foreground shadow-float"
          >
            <CircleAlertIcon
              aria-hidden="true"
              className="mt-3 size-4.5 shrink-0 text-destructive"
            />
            <p className="min-w-0 flex-1 py-2.5 font-medium break-words text-destructive">
              {notice.text}
            </p>
            <Button
              type="button"
              variant="icon"
              aria-label={t("notices.dismiss")}
              onClick={() => {
                onDismiss(notice.id);
              }}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </div>
        ))}
      </div>
      {/* A live region by its attribute: so it stays readable while a dialog hides the rest. */}
      <div aria-live="polite" className="flex w-full flex-col items-center">
        {children}
      </div>
    </div>
  );
}
