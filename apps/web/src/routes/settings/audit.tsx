import {
  AUDIT_EVENT_KINDS,
  type AdminUser,
  type AuditEntry,
  type AuditEventKind,
  type AuditPage,
} from "@hakerl/shared";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ScrollTextIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";

import { auditWhat } from "./audit-text";
import { deviceName } from "./device-name";
import { USERS_KEY } from "./query-keys";
import { PageHead } from "./section";

const ALL = "";

/**
 * Einstellungen → Protokoll (I5): who did what and when, for admins. Quiet rows, newest
 * first, narrowed by kind and person; "Mehr laden" fetches the next page. Projects an admin may
 * not read are "Privates Projekt"; accounts deleted since are "Gelöschtes Konto".
 */
export function AuditPage() {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const [kind, setKind] = useState<AuditEventKind | typeof ALL>(ALL);
  const [person, setPerson] = useState<string>(ALL);
  const kindId = useId();
  const personId = useId();
  const users = useQuery({ queryKey: USERS_KEY, queryFn: () => api<AdminUser[]>("/users") });
  const log = useInfiniteQuery({
    queryKey: ["audit", kind, person],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams();
      if (kind !== ALL) query.set("kind", kind);
      if (person !== ALL) query.set("userId", person);
      if (pageParam !== null) query.set("before", pageParam);
      const text = query.toString();
      return api<AuditPage>(`/audit${text === "" ? "" : `?${text}`}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
  const entries = log.data?.pages.flatMap((page) => page.entries) ?? [];
  const time = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: user.timezone,
  });
  const name = (who: AuditEntry["actor"]) => who?.name ?? t("settings.audit.gone");

  return (
    <div className="flex flex-col gap-6">
      <PageHead title={t("settings.audit.title")} hint={t("settings.audit.hint")} />
      <div className="flex flex-wrap gap-4">
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <label htmlFor={kindId} className="field-label">
            {t("settings.audit.filterKind")}
          </label>
          <Select
            id={kindId}
            value={kind}
            onValueChange={setKind}
            options={[
              { value: ALL, label: t("settings.audit.allKinds") },
              ...AUDIT_EVENT_KINDS.map((value) => ({
                value,
                label: t(`settings.audit.kind.${value}`),
              })),
            ]}
          />
        </div>
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <label htmlFor={personId} className="field-label">
            {t("settings.audit.filterPerson")}
          </label>
          <Select
            id={personId}
            value={person}
            onValueChange={setPerson}
            options={[
              { value: ALL, label: t("settings.audit.allPeople") },
              ...(users.data ?? []).map((entry) => ({ value: entry.id, label: entry.name })),
            ]}
          />
        </div>
      </div>
      <FormError message={log.error ? errorMessage(t, log.error) : null} />
      {log.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {log.isSuccess && entries.length === 0 ? (
        <EmptyState icon={ScrollTextIcon} level={2} title={t("settings.audit.empty")} />
      ) : null}
      {entries.length > 0 ? (
        <ol aria-label={t("settings.audit.title")} className="flex flex-col">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-0.5 border-b py-2 last:border-b-0">
              <span className="font-medium break-words">{auditWhat(entry, t)}</span>
              <span className="text-sm break-words text-muted-foreground">
                {[
                  entry.actor || entry.target === null
                    ? t("settings.audit.by", {
                        name: entry.actor ? name(entry.actor) : t("settings.audit.system"),
                      })
                    : null,
                  entry.target && entry.target.id !== entry.actor?.id
                    ? t("settings.audit.about", { name: name(entry.target) })
                    : null,
                  entry.project
                    ? entry.project.name === null
                      ? t("settings.audit.privateProject")
                      : t("settings.audit.project", { name: entry.project.name })
                    : null,
                ]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </span>
              <span className="text-sm break-words text-muted-foreground">
                <time dateTime={entry.at}>{time.format(new Date(entry.at))}</time>
                {entry.ip ? ` · ${t("settings.security.address", { ip: entry.ip })}` : ""}
                {entry.userAgent
                  ? ` · ${deviceName(entry.userAgent, t("settings.security.unknownDevice"))}`
                  : ""}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {log.hasNextPage ? (
        <div>
          <Button
            type="button"
            variant="secondary"
            aria-disabled={log.isFetchingNextPage || undefined}
            onClick={() => {
              if (!log.isFetchingNextPage) void log.fetchNextPage();
            }}
          >
            {t("settings.audit.more")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
