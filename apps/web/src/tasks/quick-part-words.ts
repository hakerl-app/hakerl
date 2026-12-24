import type { QuickPart } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

import { describeDay } from "@/lib/day-text";
import { useToday } from "@/lib/use-today";

/** What a part says, in the words of the interface. */
export function usePartWords() {
  const { t, i18n } = useTranslation();
  const today = useToday();
  return (part: QuickPart) => {
    switch (part.kind) {
      case "day":
        return describeDay(part.date, "", today, i18n.language, t);
      case "time":
        return part.time;
      case "project":
      case "person":
        return part.name;
      case "priority":
        return t(`tasks.priority.${part.priority}`);
    }
  };
}
