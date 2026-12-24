import type { TaskDetails, WatchInfo } from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EyeIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useNotify } from "@/layout/shell-context";
import { useOfferUndo } from "@/layout/undo-context";
import { cn } from "@/lib/utils";

/**
 * "Beobachten" (D7, spec 4.19): whoever can read the task is told of its comments and
 * of it being done or opened again. A toggle like the star: a filled eye and the state in
 * words, not colour alone. It answers at once; the short hint below says what happened and
 * offers the way back (V58). Only a failure is a message that stays.
 */
export function WatchButton({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const offerUndo = useOfferUndo();
  const send = (on: boolean) =>
    api<WatchInfo>(`/tasks/${task.id}/watch`, { method: on ? "PUT" : "DELETE" });
  const watch = useMutation({
    mutationFn: send,
    onSuccess: (_info, on) => {
      offerUndo({
        text: t(on ? "tasks.watch.started" : "tasks.watch.stopped"),
        undo: async () => {
          try {
            await send(!on);
          } finally {
            await queryClient.invalidateQueries({ queryKey: ["task", task.id] });
          }
        },
      });
    },
    onError: (error) => {
      notify(errorMessage(t, error));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["task", task.id] }),
  });
  const watching = watch.isPending ? watch.variables : task.watching === true;
  return (
    <button
      type="button"
      data-watch
      aria-pressed={watching}
      aria-label={t(watching ? "tasks.watch.stopLabel" : "tasks.watch.startLabel", {
        title: task.title,
      })}
      title={t(watching ? "tasks.watch.stop" : "tasks.watch.start")}
      // Not switched off: a button that is switched off drops the keyboard focus.
      aria-disabled={watch.isPending || undefined}
      className={cn(
        "relative flex size-control shrink-0 items-center justify-center rounded-md transition-[background-color,color,transform] ease-soft",
        "before:absolute before:-inset-1 hover:bg-well active:scale-[0.92] aria-disabled:opacity-50",
        watching ? "text-primary" : "text-muted-foreground hover:text-foreground",
      )}
      onClick={() => {
        if (!watch.isPending) watch.mutate(!watching);
      }}
    >
      <EyeIcon aria-hidden="true" className="size-5" fill={watching ? "currentColor" : "none"} />
    </button>
  );
}

/** "Beobachtet von Anna Kern, Max Steiner" in the foot of the task; nothing without watchers. */
export function WatchersLine({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const names = (task.watchers ?? []).map((person) => person.name);
  if (names.length === 0) return null;
  const shown = names.slice(0, 3).join(", ");
  return (
    <p data-watchers className="text-sm text-muted-foreground">
      {names.length > 3
        ? t("tasks.watch.byMore", { names: shown, count: names.length - 3 })
        : t("tasks.watch.by", { names: shown })}
    </p>
  );
}
