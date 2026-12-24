import { CloudOffIcon, CloudUploadIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { useUser } from "@/auth/user-context";
import { Button } from "@/components/ui/button";

import { offlineState } from "./offline";
import { OutboxDialog } from "./outbox-dialog";
import { useOffline } from "./use-offline";

/** The address of the data a page mainly shows, for "Stand von …". */
function mainPathOf(pathname: string): string {
  const project = /^\/projects\/([0-9a-f-]{36})$/.exec(pathname)?.[1];
  if (project) return `/projects/${project}/board`;
  if (/^\/tasks\/[0-9a-f-]{36}$/.test(pathname) || ["/my-day", "/inbox"].includes(pathname))
    return pathname;
  if (/^\/(today|planned|important|assigned|overdue)$/.test(pathname)) return `/views${pathname}`;
  return "";
}

/**
 * The line below the header (H2): that there is no connection, how old the page is, and what
 * waits to be sent. It is only there while one of these is the case.
 */
export function OfflineBar() {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const { active, offline, entries, sending } = useOffline();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const refused = entries.filter((entry) => entry.problem).length;
  const waiting = entries.length - refused;
  const at = offline ? (offlineState.layer()?.stampOf(mainPathOf(pathname)) ?? null) : null;
  const day = (instant: Date) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: user.timezone }).format(instant);
  const time =
    at === null
      ? null
      : new Intl.DateTimeFormat(i18n.language, {
          timeZone: user.timezone,
          timeStyle: "short",
          // Of another day, the day belongs to it.
          ...(day(new Date(at)) === day(new Date()) ? {} : { dateStyle: "short" }),
        }).format(at);
  const words = [
    ...(offline ? [t("offline.bar.offline")] : []),
    ...(time === null ? [] : [t("offline.bar.since", { time })]),
  ].join(" ");
  const Icon = offline ? CloudOffIcon : CloudUploadIcon;
  if (!active) return null;
  return (
    <>
      {/* A live region that is there before it has something to say: only then it is read out. */}
      <div role="status" data-offline-bar className="px-4 empty:hidden md:px-8 print:hidden">
        {offline || entries.length > 0 ? (
          <div className="mt-1 mb-3 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-muted px-3 py-1 text-sm">
            <Icon aria-hidden="true" className="size-4.5 shrink-0" />
            {words ? <span className="font-medium">{words}</span> : null}
            {waiting > 0 ? (
              <span>
                {sending ? t("offline.bar.sending") : t("offline.bar.waiting", { count: waiting })}
              </span>
            ) : null}
            {refused > 0 ? (
              <span className="font-medium text-destructive">
                {t("offline.bar.refused", { count: refused })}
              </span>
            ) : null}
            {entries.length > 0 ? (
              <Button
                type="button"
                variant="plain"
                tone="accent"
                className="ml-auto"
                onClick={() => {
                  setOpen(true);
                }}
              >
                {t("offline.bar.show")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      <OutboxDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
