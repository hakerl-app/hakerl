import { splitDuration } from "@hakerl/shared";
import type { TFunction } from "i18next";

/** A duration in words (A16): "45 Min.", "2 Std.", "1 Std. 30 Min.". */
export function formatDuration(minutes: number, t: TFunction): string {
  const parts = splitDuration(minutes);
  const hours = parts.hours > 0 ? t("time.hours", { count: parts.hours }) : null;
  const rest =
    parts.minutes > 0 || parts.hours === 0 ? t("time.minutes", { count: parts.minutes }) : null;
  return [hours, rest].filter((part) => part !== null).join(" ");
}
