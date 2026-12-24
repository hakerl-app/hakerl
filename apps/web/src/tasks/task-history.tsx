import type { TaskHistoryPage } from "@hakerl/shared";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDownIcon, ChevronUpIcon, HistoryIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { describeWhen } from "@/notifications/notification-text";

import { historyLine, viaLine } from "./history-text";

/**
 * The history of a task (A12, design guide "Verlauf"): in the foot of the task, behind
 * "Verlauf anzeigen". Quiet rows, newest first, each one sentence and when; "Mehr laden"
 * fetches the next page. Under the key of the task, so that a live event loads it again.
 */
export function TaskHistory({ taskId }: { taskId: string }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const history = useInfiniteQuery({
    queryKey: ["task", taskId, "history"],
    queryFn: ({ pageParam }) =>
      api<TaskHistoryPage>(
        `/tasks/${taskId}/history${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    enabled: open,
  });
  const entries = history.data?.pages.flatMap((page) => page.entries) ?? [];
  const now = new Date();
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button
          type="button"
          variant="plain"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => {
            setOpen(!open);
          }}
        >
          <HistoryIcon aria-hidden="true" />
          {open ? t("history.hide") : t("history.show")}
          {open ? <ChevronUpIcon aria-hidden="true" /> : <ChevronDownIcon aria-hidden="true" />}
        </Button>
      </div>
      <div id={listId} hidden={!open} className="flex flex-col gap-2">
        <FormError message={history.error ? errorMessage(t, history.error) : null} />
        {open && history.isPending ? <p role="status">{t("common.loading")}</p> : null}
        {entries.length > 0 ? (
          <ol aria-label={t("history.label")} className="flex flex-col">
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="border-b py-2 text-sm break-words text-muted-foreground last:border-b-0"
              >
                {historyLine(entry, t, i18n.language, user.timezone)}
                {entry.via ? ` ${viaLine(entry, t) ?? ""}` : null}
                {" · "}
                <time dateTime={entry.at}>
                  {describeWhen(t, i18n.language, new Date(entry.at), now, user.timezone)}
                </time>
              </li>
            ))}
          </ol>
        ) : null}
        {history.hasNextPage ? (
          <div>
            <Button
              type="button"
              variant="secondary"
              loading={history.isFetchingNextPage}
              onClick={() => {
                void history.fetchNextPage();
              }}
            >
              {t("history.more")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
