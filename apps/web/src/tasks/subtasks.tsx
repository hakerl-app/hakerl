import { SUBTASK_MINUTES_MAX, type SubtaskInfo, type TaskDetails } from "@hakerl/shared";
import { useQueryClient } from "@tanstack/react-query";
import { PlusIcon, XIcon } from "lucide-react";
import { type SyntheticEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { useOfferUndo } from "@/layout/undo-context";
import { useQuickEntry } from "@/lib/use-quick-entry";
import { cn } from "@/lib/utils";

import { takeFresh } from "./fresh-subtasks";
import { SubtaskProgress } from "./progress";
import { restoreSubtask, useSubtaskMutations } from "./queries";
import { Check } from "@/components/ui/checkbox";

/** One checklist item: check off, rename in place (saved on leaving the field), delete. */
function SubtaskRow({
  subtask,
  canEdit,
  taskId,
}: {
  subtask: SubtaskInfo;
  canEdit: boolean;
  taskId: string;
}) {
  const { t } = useTranslation();
  const { update, remove } = useSubtaskMutations(taskId);
  const offerUndo = useOfferUndo();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(subtask.title);
  // The minutes as typed; they are saved on leaving the field (K11).
  const [minutes, setMinutes] = useState(subtask.minutes === null ? "" : String(subtask.minutes));
  const busy = update.isPending || remove.isPending;

  const failure = update.error ?? remove.error;

  const saveMinutes = () => {
    const text = minutes.trim();
    const next = text === "" ? null : Number.parseInt(text, 10);
    const valid =
      next === null || (Number.isInteger(next) && next >= 1 && next <= SUBTASK_MINUTES_MAX);
    if (!valid || next === subtask.minutes) {
      setMinutes(subtask.minutes === null ? "" : String(subtask.minutes));
      return;
    }
    update.mutate(
      { id: subtask.id, changes: { minutes: next } },
      {
        onError: () => {
          setMinutes(subtask.minutes === null ? "" : String(subtask.minutes));
        },
      },
    );
  };

  const saveTitle = () => {
    const next = title.trim();
    if (!next) setTitle(subtask.title);
    else if (next !== subtask.title) {
      update.mutate(
        { id: subtask.id, changes: { title: next } },
        {
          // The field shows what is stored, not what failed to be stored.
          onError: () => {
            setTitle(subtask.title);
          },
        },
      );
    }
  };

  // An item that "Schreddern" just added comes into its place (K11, with effects only).
  const row = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    const element = row.current;
    if (!takeFresh(subtask.id) || !element || typeof element.animate !== "function") return;
    element.animate(
      [
        { opacity: 0, transform: "translateY(-12px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 280, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }, [subtask.id]);

  return (
    <li
      ref={row}
      className="group -mx-2 flex flex-wrap items-center gap-1 rounded-md px-2 transition-colors duration-(--dur-state) hover:bg-sidebar"
    >
      {failure ? (
        <div className="basis-full pt-2">
          <FormError message={errorMessage(t, failure)} />
        </div>
      ) : null}
      <Check
        className="m-3 ml-0"
        aria-label={t("tasks.subtasks.doneLabel", { title: subtask.title })}
        // It answers at once (V50); the server follows.
        checked={
          update.isPending &&
          update.variables.id === subtask.id &&
          typeof update.variables.changes.done === "boolean"
            ? update.variables.changes.done
            : subtask.done
        }
        // While a change is on its way the box waits but keeps the focus: switched off, it
        // would drop it.
        disabled={!canEdit}
        aria-disabled={busy || undefined}
        onChange={(event) => {
          if (busy) return;
          update.mutate({ id: subtask.id, changes: { done: event.target.checked } });
        }}
      />
      {canEdit ? (
        <>
          <input
            aria-label={t("tasks.subtasks.titleLabel", { title: subtask.title })}
            className={cn(
              "min-h-11 min-w-0 flex-1 rounded-md bg-transparent px-1",
              subtask.done && "text-muted-foreground line-through",
            )}
            maxLength={300}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
            }}
            onBlur={saveTitle}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
          {/*
            The minutes stand grey at the right, "15 Min." (K11). Without any, the field shows
            under the mouse and with the focus in the row. Where nothing hovers, on a phone, it
            is not there until the row is tapped: "– Min." in every row reads like a fault (V59).
            A narrow window with a mouse keeps it under the pointer.
          */}
          <span
            data-minutes
            className={cn(
              "flex min-h-11 items-center gap-1 text-muted-foreground",
              subtask.minutes === null &&
                "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden [@media(hover:none)]:group-focus-within:flex",
            )}
          >
            <input
              aria-label={t("tasks.subtasks.minutesLabel", { title: subtask.title })}
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={3}
              placeholder="–"
              className="h-11 w-9 rounded-md bg-transparent px-1 text-right tabular-nums placeholder:text-muted-foreground"
              value={minutes}
              onChange={(event) => {
                setMinutes(event.target.value.replace(/\D/g, ""));
              }}
              onBlur={saveMinutes}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
            <span aria-hidden="true" className="text-sm">
              {t("tasks.subtasks.minutesUnit")}
            </span>
          </span>
          <Button
            type="button"
            variant="icon"
            aria-label={t("tasks.subtasks.deleteLabel", { title: subtask.title })}
            // The cross shows under the mouse and with the focus in the row (V33). Where
            // nothing hovers, on a phone, it is always there.
            className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100 [@media(hover:none)]:opacity-100"
            disabled={busy}
            onClick={() => {
              // Removed at once; the notice offers the way back (V52). Waited for by the
              // request itself: the row is gone with the answer.
              const item = {
                title: subtask.title,
                done: subtask.done,
                position: subtask.position,
                minutes: subtask.minutes,
              };
              remove.mutateAsync(subtask.id).then(
                () => {
                  offerUndo({
                    text: t("tasks.subtasks.removed", { title: subtask.title }),
                    undo: () => restoreSubtask(queryClient, taskId, item),
                  });
                },
                // The reason stands at the checklist.
                () => undefined,
              );
            }}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </>
      ) : (
        <>
          <span
            className={cn(
              "min-w-0 flex-1 px-1",
              subtask.done && "text-muted-foreground line-through",
            )}
          >
            {subtask.title}
          </span>
          {subtask.minutes === null ? null : (
            <span className="text-sm text-muted-foreground">
              {t("tasks.subtasks.minutes", { count: subtask.minutes })}
            </span>
          )}
        </>
      )}
    </li>
  );
}

/**
 * Checklist of a task with progress (A8). A new item is typed into the line at the end: Enter
 * adds it, and the line keeps the focus for the next one (V33). There is no button for it.
 */
export function Subtasks({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t } = useTranslation();
  const { add } = useSubtaskMutations(task.id);
  const entry = useQuickEntry((title) => add.mutateAsync(title));

  const openMinutes = task.subtasks
    .filter((subtask) => !subtask.done)
    .reduce((sum, subtask) => sum + (subtask.minutes ?? 0), 0);

  const onAdd = (event: SyntheticEvent) => {
    event.preventDefault();
    entry.submit();
  };

  return (
    <div className="flex flex-col gap-1">
      <FormError
        message={
          entry.failed
            ? t("errors.entryNotSaved", {
                text: entry.failed.text,
                reason: errorMessage(t, entry.failed.error),
              })
            : null
        }
      />
      {task.subtasks.length === 0 ? (
        canEdit ? null : (
          <p className="text-muted-foreground">{t("tasks.subtasks.none")}</p>
        )
      ) : (
        <div className="flex flex-wrap items-center gap-x-2">
          <SubtaskProgress done={task.subtaskDoneCount} count={task.subtaskCount} />
          {/* What the open items still take, when they say so (K11). */}
          {openMinutes > 0 ? (
            <span className="text-sm text-muted-foreground">
              {t("tasks.subtasks.minutesLeft", { count: openMinutes })}
            </span>
          ) : null}
        </div>
      )}
      <ul className="flex flex-col">
        {task.subtasks.map((subtask) => (
          <SubtaskRow key={subtask.id} subtask={subtask} canEdit={canEdit} taskId={task.id} />
        ))}
      </ul>
      {canEdit ? (
        <form className="flex min-h-11 items-center gap-3 text-muted-foreground" onSubmit={onAdd}>
          <PlusIcon aria-hidden="true" className="mx-0.5 size-4.5 shrink-0" />
          <input
            aria-label={t("tasks.subtasks.addLabel")}
            placeholder={t("tasks.subtasks.addPlaceholder")}
            autoComplete="off"
            className="min-h-11 min-w-0 flex-1 rounded-md bg-transparent px-1 text-foreground placeholder:text-muted-foreground"
            maxLength={300}
            value={entry.text}
            onChange={(event) => {
              entry.setText(event.target.value);
            }}
          />
        </form>
      ) : null}
    </div>
  );
}
