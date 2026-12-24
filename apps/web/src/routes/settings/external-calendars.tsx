import {
  type CreateExternalCalendarRequest,
  EXTERNAL_CALENDAR_LIMIT,
  EXTERNAL_CALENDAR_NAME_MAX,
  EXTERNAL_CALENDAR_URL_MAX,
  type ExternalCalendarInfo,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";

import { EXTERNAL_CALENDARS_KEY } from "./query-keys";
import { Section } from "./section";

/**
 * Einstellungen → Arbeitsweise, "Fremde Kalender" (F8): calendars of other programs, whose
 * appointments of today stand in "Mein Tag". The address is a secret: it goes to the server
 * once and never comes back, so it cannot be changed, only added anew.
 */
export function ExternalCalendarsSection() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const calendars = useQuery({
    queryKey: EXTERNAL_CALENDARS_KEY,
    queryFn: () => api<ExternalCalendarInfo[]>("/external-calendars"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<undefined>(`/external-calendars/${id}`, { method: "DELETE" }),
    onSuccess: (_answer, id) => {
      queryClient.setQueryData<ExternalCalendarInfo[]>(EXTERNAL_CALENDARS_KEY, (before) =>
        before?.filter((entry) => entry.id !== id),
      );
      // The row is gone with its button.
      add.current?.focus();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: EXTERNAL_CALENDARS_KEY }),
  });
  const time = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const list = calendars.data ?? [];
  const full = list.length >= EXTERNAL_CALENDAR_LIMIT;
  const error = calendars.error ?? remove.error;
  return (
    <Section
      title={t("settings.externalCalendars.title")}
      hint={t("settings.externalCalendars.hint")}
    >
      <FormError message={error ? errorMessage(t, error) : null} />
      {calendars.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {list.length > 0 ? (
        <ul className="flex max-w-xl flex-col">
          {list.map((calendar) => (
            <li
              key={calendar.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b py-2"
            >
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
                <span className="name-wrap font-medium">{calendar.name}</span>
                <span className="name-wrap text-sm text-muted-foreground">
                  {[
                    calendar.host,
                    ...(calendar.fetchedAt
                      ? [
                          t("settings.externalCalendars.fetched", {
                            date: time.format(new Date(calendar.fetchedAt)),
                          }),
                        ]
                      : []),
                  ].join(" · ")}
                </span>
                {calendar.problem ? (
                  <span className="text-sm text-destructive">
                    {t("settings.externalCalendars.failed")}{" "}
                    {t(`settings.externalCalendars.problem.${calendar.problem}`)}
                  </span>
                ) : null}
              </div>
              <ConfirmAction
                variant="plain"
                label={t("settings.externalCalendars.deleteNamed", { name: calendar.name })}
                confirmLabel={t("settings.externalCalendars.confirmDelete")}
                pending={remove.isPending}
                onConfirm={() => {
                  remove.mutate(calendar.id);
                }}
              >
                {t("settings.externalCalendars.delete")}
              </ConfirmAction>
            </li>
          ))}
        </ul>
      ) : null}
      {calendars.data ? (
        full ? (
          <p className="text-sm text-muted-foreground">
            {t("settings.externalCalendars.full", { max: EXTERNAL_CALENDAR_LIMIT })}
          </p>
        ) : null
      ) : null}
      {calendars.data ? (
        <div>
          <Button
            ref={add}
            type="button"
            variant="secondary"
            aria-disabled={full}
            className="aria-disabled:opacity-50"
            onClick={() => {
              if (!full) setAdding(true);
            }}
          >
            <PlusIcon aria-hidden="true" />
            {t("settings.externalCalendars.add")}
          </Button>
        </div>
      ) : null}
      {adding ? (
        <AddDialog
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </Section>
  );
}

function AddDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const create = useMutation({
    // The address is a secret: it is not kept in the memory of requests.
    gcTime: 0,
    mutationFn: (body: CreateExternalCalendarRequest) =>
      api<ExternalCalendarInfo>("/external-calendars", { method: "POST", body }),
    onSuccess: (made) => {
      queryClient.setQueryData<ExternalCalendarInfo[]>(EXTERNAL_CALENDARS_KEY, (before) => [
        ...(before ?? []),
        made,
      ]);
      void queryClient.invalidateQueries({ queryKey: EXTERNAL_CALENDARS_KEY });
      onClose();
    },
  });
  const ready = name.trim() !== "" && url.trim() !== "";
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("settings.externalCalendars.add")}
      description={t("settings.externalCalendars.how")}
      initialFocus={field}
      submitLabel={t("settings.externalCalendars.submit")}
      disabled={!ready}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      onSubmit={() => {
        if (ready && !create.isPending) create.mutate({ name: name.trim(), url: url.trim() });
      }}
    >
      <FormField
        ref={field}
        label={t("settings.externalCalendars.name")}
        maxLength={EXTERNAL_CALENDAR_NAME_MAX}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <FormField
        label={t("settings.externalCalendars.url")}
        hint={t("settings.externalCalendars.urlHint")}
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        maxLength={EXTERNAL_CALENDAR_URL_MAX}
        value={url}
        onChange={(event) => {
          setUrl(event.target.value);
        }}
      />
    </FormDialog>
  );
}
