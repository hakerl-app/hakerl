import type { QuickEntry, QuickPart } from "@hakerl/shared";
import { CalendarIcon, ClockIcon, FlagIcon, FolderIcon, UserIcon, XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { usePartWords } from "./quick-part-words";

const ICONS = {
  day: CalendarIcon,
  time: ClockIcon,
  project: FolderIcon,
  person: UserIcon,
  priority: FlagIcon,
} as const;

/**
 * The parts quick entry understood (B4, design guide "Erkannte Teile"): one chip each, with
 * a sign and the value; a click turns it down and its words stay in the title. Screen readers
 * hear what was understood as the line is typed.
 */
export function QuickParts({
  entry,
  onDismiss,
}: {
  entry: QuickEntry;
  onDismiss: (part: QuickPart) => void;
}) {
  const { t } = useTranslation();
  const words = usePartWords();
  const summary = entry.parts.map(words).join(", ");
  return (
    <div className={entry.parts.length > 0 ? "flex flex-wrap items-center gap-2" : "sr-only"}>
      {entry.parts.map((part) => {
        const Icon = ICONS[part.kind];
        return (
          <button
            key={`${part.kind}:${String(part.start)}`}
            type="button"
            data-quick-part={part.kind}
            // A chip (design guide): neutral and round. The area to hit reaches 44 px.
            className="relative inline-flex h-7 max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-well pr-2 pl-2.5 text-xs font-medium text-foreground before:absolute before:inset-x-0 before:-inset-y-2"
            onClick={() => {
              onDismiss(part);
            }}
          >
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">{words(part)}</span>
            <XIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />{" "}
            <span className="sr-only">{t("quickEntry.dismiss", { text: part.text })}</span>
          </button>
        );
      })}
      {/* Polite, without a role: the place it stands in may have its own status. */}
      <p aria-live="polite" className="sr-only">
        {summary ? t("quickEntry.understood", { parts: summary }) : ""}
      </p>
    </div>
  );
}
