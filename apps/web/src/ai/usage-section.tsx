import type { AiUsageSum } from "@hakerl/shared";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Row } from "@/routes/settings/section";

import { formatCost } from "./amount";
import { useAiCalls, useAiUsage } from "./queries";

const SMALL = "text-sm";
// The small heading of the system (design guide, "Klein").
const HEADING = "font-sans text-xs font-semibold text-muted-foreground";

/**
 * Einstellungen → KI, "Verbrauch" (K7, spec 6.2): tokens and cost of a month, in
 * all, per person and per function, and the log of calls. Everything is written out as
 * text; nothing here holds content of a task.
 */
export function UsageSection() {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState<string | undefined>(undefined);
  const usage = useAiUsage(month);
  const monthId = useId();
  const number = new Intl.NumberFormat(i18n.language);
  const monthName = new Intl.DateTimeFormat(i18n.language, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  // Tokens, and the searches in the web when there were any (K10).
  const tokens = (sum: AiUsageSum) =>
    [
      t("settings.ai.usage.tokens", {
        input: number.format(sum.inputTokens),
        output: number.format(sum.outputTokens),
      }),
      ...(sum.webSearches > 0 ? [t("settings.ai.usage.searches", { count: sum.webSearches })] : []),
    ].join(" · ");
  const data = usage.data;

  return (
    <>
      <p className="text-muted-foreground">{t("settings.ai.usage.hint")}</p>
      <FormError message={usage.error ? errorMessage(t, usage.error) : null} />
      {usage.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {data ? (
        <>
          <div className="flex max-w-xs flex-col gap-1.5">
            <label htmlFor={monthId} className="field-label">
              {t("settings.ai.usage.month")}
            </label>
            <Select
              id={monthId}
              // What was chosen, also while its numbers are still on their way.
              value={month ?? data.month}
              onValueChange={setMonth}
              options={data.months.map((entry) => ({
                value: entry,
                label: monthName.format(new Date(`${entry}-01T00:00:00.000Z`)),
              }))}
            />
          </div>
          {usage.isPlaceholderData ? (
            <p role="status">{t("common.loading")}</p>
          ) : data.total.calls === 0 ? (
            <p className="text-muted-foreground">{t("settings.ai.usage.none")}</p>
          ) : (
            <>
              <p>
                <span className="font-semibold">
                  {formatCost(data.total.costUsd, i18n.language)}
                </span>
                {" · "}
                {t("settings.ai.usage.calls", { count: data.total.calls })}
                {" · "}
                {tokens(data.total)}
              </p>
              <h3 className={HEADING}>{t("settings.ai.usage.perUser")}</h3>
              <ul className="flex flex-col gap-2">
                {data.users.map((entry) => (
                  <Row key={entry.user?.id ?? "gone"}>
                    <span className="min-w-0 grow font-medium break-words">
                      {entry.user?.name ?? t("settings.ai.usage.gone")}
                    </span>
                    <span className={`${SMALL} text-muted-foreground`}>
                      {t("settings.ai.usage.calls", { count: entry.calls })} · {tokens(entry)}
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatCost(entry.costUsd, i18n.language)}
                    </span>
                  </Row>
                ))}
              </ul>
              <h3 className={HEADING}>{t("settings.ai.usage.perFunction")}</h3>
              <ul className="flex flex-col gap-2">
                {data.functions.map((entry) => (
                  <Row key={entry.function}>
                    <span className="min-w-0 grow font-medium break-words">
                      {t(`settings.ai.function.${entry.function}`)}
                    </span>
                    <span className={`${SMALL} text-muted-foreground`}>
                      {t("settings.ai.usage.calls", { count: entry.calls })} · {tokens(entry)}
                    </span>
                    <span className="font-medium tabular-nums">
                      {formatCost(entry.costUsd, i18n.language)}
                    </span>
                  </Row>
                ))}
              </ul>
              <h3 className={HEADING}>{t("settings.ai.usage.log")}</h3>
              <CallLog key={data.month} month={data.month} />
            </>
          )}
        </>
      ) : null}
    </>
  );
}

/** The calls of a month, newest first; more of them on request. */
function CallLog({ month }: { month: string }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const log = useAiCalls(month);
  const number = new Intl.NumberFormat(i18n.language);
  const time = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: user.timezone,
  });
  const calls = log.data?.pages.flatMap((page) => page.calls) ?? [];
  return (
    <>
      <FormError message={log.error ? errorMessage(t, log.error) : null} />
      {log.isPending ? <p role="status">{t("common.loading")}</p> : null}
      <ul className="flex flex-col">
        {calls.map((call) => (
          <li key={call.id} className="flex flex-col gap-0.5 border-b py-2">
            <span className="flex flex-wrap justify-between gap-x-4">
              <span className="min-w-0 font-medium break-words">
                {t(`settings.ai.function.${call.function}`)} ·{" "}
                {call.user?.name ?? t("settings.ai.usage.gone")}
              </span>
              <span className="tabular-nums">{formatCost(call.costUsd, i18n.language)}</span>
            </span>
            <span className={`${SMALL} break-words text-muted-foreground`}>
              {time.format(new Date(call.at))} · {call.model} ·{" "}
              {t("settings.ai.usage.tokens", {
                input: number.format(call.inputTokens),
                output: number.format(call.outputTokens),
              })}
              {call.webSearches > 0
                ? ` · ${t("settings.ai.usage.searches", { count: call.webSearches })}`
                : ""}{" "}
              · {t(`settings.ai.usage.outcome.${call.outcome}`)}
            </span>
          </li>
        ))}
      </ul>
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
            {t("settings.ai.usage.more")}
          </Button>
        </div>
      ) : null}
    </>
  );
}
