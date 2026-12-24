import type { AuditEntry } from "@hakerl/shared";
import type { TFunction } from "i18next";

/** The words of one entry: what happened, and the reason or switch that belongs to it. */
export function auditWhat(entry: AuditEntry, t: TFunction): string {
  const kind = t(`settings.audit.kind.${entry.kind}`);
  const reason = entry.details["reason"];
  if (entry.kind === "LOGIN_FAILED" && typeof reason === "string") {
    return `${kind}: ${t(`settings.audit.reason.${reason as "PASSWORD"}`)}`;
  }
  return kind;
}
