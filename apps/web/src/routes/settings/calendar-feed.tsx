import {
  type CalendarFeedInfo,
  type CalendarFeedScope,
  type CalendarFeedState,
  type CreatedCalendarFeed,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { ConfirmAction } from "@/components/confirm-action";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { RadioCard } from "@/components/ui/checkbox";

import { CALENDAR_FEED_KEY } from "./query-keys";
import { Section } from "./section";

const SCOPES: readonly CalendarFeedScope[] = ["VISIBLE", "ASSIGNED"];

/**
 * Einstellungen → Arbeitsweise, "Kalender-Abo" (F4): a secret address for Outlook and other
 * calendars. The choice of what it shows applies at once; the address is shown once, after it
 * was made, to copy. A new address ends the old one; both that and deleting ask twice.
 */
export function CalendarFeedSection() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: CALENDAR_FEED_KEY,
    queryFn: () => api<CalendarFeedState>("/calendar/feed"),
  });
  const feed = state.data?.feed ?? null;
  const [scope, setScope] = useState<CalendarFeedScope>("VISIBLE");
  const shownScope = feed?.scope ?? scope;
  const [created, setCreated] = useState<CreatedCalendarFeed | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  // With an address there is no such button: then the line about the subscription.
  const status = useRef<HTMLParagraphElement>(null);
  /** Where the focus goes as soon as that element is there. */
  const focusTo = useRef<"first" | "status" | null>(null);
  const settle = () => queryClient.invalidateQueries({ queryKey: CALENDAR_FEED_KEY });
  const create = useMutation({
    // The address is a secret: it is not kept in the memory of requests.
    gcTime: 0,
    mutationFn: (next: CalendarFeedScope) =>
      api<CreatedCalendarFeed>("/calendar/feed", { method: "POST", body: { scope: next } }),
    onSuccess: (made) => {
      setCreated(made);
      queryClient.setQueryData<CalendarFeedState>(CALENDAR_FEED_KEY, { feed: made.feed });
    },
  });
  const change = useMutation({
    mutationFn: (next: CalendarFeedScope) =>
      api<CalendarFeedInfo>("/calendar/feed", { method: "PATCH", body: { scope: next } }),
    onSettled: settle,
  });
  const remove = useMutation({
    mutationFn: () => api<undefined>("/calendar/feed", { method: "DELETE" }),
    onSuccess: () => {
      setCreated(null);
      queryClient.setQueryData<CalendarFeedState>(CALENDAR_FEED_KEY, { feed: null });
      focusTo.current = "first";
    },
    onSettled: settle,
  });
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  const time = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  // After "Fertig" or after deleting, the focus goes to the button that is there now.
  useEffect(() => {
    const target =
      focusTo.current === "first"
        ? first.current
        : focusTo.current === "status"
          ? status.current
          : null;
    if (!target) return;
    focusTo.current = null;
    target.focus();
  });
  const error = state.error ?? create.error ?? change.error ?? remove.error;

  return (
    <Section title={t("settings.calendar.title")} hint={t("settings.calendar.hint")}>
      <FormError message={error ? errorMessage(t, error) : null} />
      {state.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {state.data ? (
        <>
          <fieldset className="flex max-w-xl flex-col gap-2">
            <legend className="mb-1.5 field-label">{t("settings.calendar.scope")}</legend>
            {SCOPES.map((value) => (
              <RadioCard
                key={value}
                name="calendar-scope"
                value={value}
                title={t(`settings.calendar.scopes.${value}`)}
                description={t(`settings.calendar.scopes.${value}Hint`)}
                checked={shownScope === value}
                onChange={() => {
                  if (feed) change.mutate(value);
                  else setScope(value);
                }}
              />
            ))}
          </fieldset>
          {feed ? (
            <p ref={status} tabIndex={-1} className="text-sm text-muted-foreground outline-none">
              {[
                t("settings.calendar.since", { date: date.format(new Date(feed.createdAt)) }),
                feed.lastFetchedAt
                  ? t("settings.calendar.fetched", {
                      date: time.format(new Date(feed.lastFetchedAt)),
                    })
                  : t("settings.calendar.neverFetched"),
              ].join(" · ")}
            </p>
          ) : null}
          {created ? (
            <ShownAddress
              url={created.url}
              onDone={() => {
                focusTo.current = "status";
                setCreated(null);
              }}
            />
          ) : feed ? (
            <div className="flex flex-wrap gap-2">
              <ConfirmAction
                confirmLabel={t("settings.calendar.confirmRenew")}
                pending={create.isPending}
                onConfirm={() => {
                  create.mutate(feed.scope);
                }}
              >
                {t("settings.calendar.renew")}
              </ConfirmAction>
              <ConfirmAction
                confirmLabel={t("settings.calendar.confirmDelete")}
                pending={remove.isPending}
                onConfirm={() => {
                  remove.mutate();
                }}
              >
                {t("settings.calendar.delete")}
              </ConfirmAction>
            </div>
          ) : (
            <div>
              <Button
                ref={first}
                type="button"
                disabled={create.isPending}
                onClick={() => {
                  create.mutate(scope);
                }}
              >
                {t("settings.calendar.create")}
              </Button>
            </div>
          )}
          <div className="flex max-w-xl flex-col gap-1">
            <h4 className="font-semibold">{t("settings.calendar.howTitle")}</h4>
            <p className="text-sm text-muted-foreground">{t("settings.calendar.howOutlook")}</p>
            <p className="text-sm text-muted-foreground">{t("settings.calendar.howDelay")}</p>
          </div>
        </>
      ) : null}
    </Section>
  );
}

/** The new address, this one time: to copy, then "Fertig". */
function ShownAddress({ url, onDone }: { url: string; onDone: () => void }) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  useEffect(() => {
    // The view replaces the button that was just pressed: the focus goes to what is new.
    heading.current?.focus();
  }, []);
  return (
    <section
      aria-labelledby={headingId}
      className="flex max-w-xl flex-col gap-3 rounded-lg border bg-card p-3"
    >
      <h4 ref={heading} id={headingId} tabIndex={-1} className="font-semibold outline-none">
        {t("settings.calendar.createdTitle")}
      </h4>
      <p>{t("settings.calendar.createdHint")}</p>
      <code className="self-stretch rounded-lg border bg-background p-3 font-mono text-sm break-all">
        {url}
      </code>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={onDone}>
          {t("settings.calendar.done")}
        </Button>
        <CopyButton value={url} what={t("settings.calendar.copyWhat")} />
      </div>
    </section>
  );
}
