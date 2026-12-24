import { type LucideIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Popup } from "@/components/ui/popup";
import { cn } from "@/lib/utils";

/**
 * The details of a task (V32). A detail that is set stands as a row: a sign, its name and its
 * value in the colour of text. A detail that is empty stands below the rows as a small button
 * with a plus. Row and button open the same popup: a list to choose from, a calendar, or a
 * short form.
 */

/** The look of a row: as wide as the view, at least 44 px high. */
export const DETAIL_ROW =
  "flex min-h-11 w-full items-center gap-3 rounded-md px-2 text-left transition-colors duration-(--dur-state) hover:bg-sidebar aria-expanded:bg-sidebar";

/** The look of the button of an empty detail: a quiet chip with a plus. */
export const DETAIL_ADD =
  "relative inline-flex h-control items-center gap-1.5 rounded-full pr-3 pl-2.5 text-sm font-medium text-muted-foreground inset-ring inset-ring-border transition-colors duration-(--dur-state) before:absolute before:inset-x-0 before:-inset-y-1 hover:bg-well hover:text-foreground aria-expanded:bg-well aria-expanded:text-foreground";

const NAME = "flex w-32 shrink-0 items-center gap-2 text-sm text-muted-foreground";

/** What a row shows: the sign and the name of the detail, then its value. */
export function RowFace({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <>
      <span data-detail-name className={NAME}>
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {label}
      </span>
      {/* Read out as "Fälligkeit: Heute". */}
      <span className="sr-only">: </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-foreground">
        {children}
      </span>
    </>
  );
}

/** What the button of an empty detail shows: a plus and the word, e.g. "Label". */
export function AddFace({ label }: { label: string }) {
  const { t } = useTranslation();
  return (
    <>
      <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>{label}</span> <span className="sr-only">{t("tasks.detailAdd.add")}</span>
    </>
  );
}

interface DetailPopupProps {
  icon: LucideIcon;
  /** The name of the detail, e.g. "Labels": on the row and as the name of the popup. */
  label: string;
  /** The word on the button while the detail is empty, e.g. "Label". */
  addLabel: string;
  /** Whether the detail has a value: a row then, else the button with the plus. */
  set: boolean;
  /** What the row shows: the value, in words. Must not hold controls. */
  value: ReactNode;
  /** The editing of the detail, shown in the popup. */
  children: ReactNode;
  /**
   * The popup closes when this changes: the work in it is done (a form was saved and is built
   * anew from what is stored). The focus then goes back to the row.
   */
  closeWhen?: string;
}

/**
 * A detail that is edited in a popup of its own: the people, the labels, the repetition, the
 * reminders. The row or the button opens it; closing gives the focus back.
 */
export function DetailPopup({
  icon,
  label,
  addLabel,
  set,
  value,
  children,
  closeWhen,
}: DetailPopupProps) {
  const [open, setOpen] = useState(false);
  const before = useRef(closeWhen);
  useEffect(() => {
    if (before.current === closeWhen) return;
    before.current = closeWhen;
    setOpen(false);
  }, [closeWhen]);
  return (
    <Popup
      open={open}
      onOpenChange={setOpen}
      label={label}
      className="gap-3 [--popup-pad:0.75rem] md:w-96"
      trigger={
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          className={set ? DETAIL_ROW : DETAIL_ADD}
        >
          {set ? (
            <RowFace icon={icon} label={label}>
              {value}
            </RowFace>
          ) : (
            <AddFace label={addLabel} />
          )}
        </button>
      }
    >
      {children}
    </Popup>
  );
}

/** A detail as readers see it: the same row, but nothing to press. */
export function DetailLine({
  icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className={cn(DETAIL_ROW, "hover:bg-transparent")}>
      <RowFace icon={icon} label={label}>
        {children}
      </RowFace>
    </div>
  );
}
