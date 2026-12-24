import { dueDay, type TaskDetails, timeInZone } from "@hakerl/shared";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { SavedHint } from "@/components/saved-hint";
import { DateField } from "@/components/ui/date-field";
import { useNotify } from "@/layout/shell-context";
import { usePendingChoice } from "@/lib/use-pending-choice";
import { useSavedHint } from "@/lib/use-saved-hint";

import { useSaveTaskOnClose } from "./queries";

/**
 * Due date of a task (A2): a day, optionally with a time in the user's own time zone.
 *
 * The field saves at once (design guide, "Gestaltung 2": a choice applies immediately): a
 * day from the calendar, a time from its field; "Entfernen" takes the due date away. While a
 * change is on its way the field shows what was chosen. After a failure the stored value is
 * back and the message stands right here, or on the page when the row was closed meanwhile.
 */
export function DueForm({
  task,
  className,
  face,
}: {
  task: TaskDetails;
  /** The look of the trigger: a row while a due date is set, a button with a plus else. */
  className: string;
  /**
   * What the trigger shows: the row with the due date in words, or the plus and the word. It
   * gets the day and the time that are shown right now, also while they are on their way.
   */
  face: (shown: { date: string; time: string }) => ReactNode;
}) {
  const { t } = useTranslation();
  const user = useUser();
  const save = useSaveTaskOnClose();
  const notify = useNotify();
  const saved = useSavedHint();
  const [failure, setFailure] = useState<unknown>(null);
  const due = usePendingChoice({
    date: dueDay(task, user.timezone) ?? "",
    time: task.dueAt ? timeInZone(new Date(task.dueAt), user.timezone) : "",
  });
  // Whether the form is still on the page when an answer comes.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  return (
    <>
      <DateField
        // The row itself is the field (V32): one click opens the calendar.
        aria-label={t("tasks.due.heading")}
        popupLabel={t("tasks.due.heading")}
        className={className}
        face={face(due.value)}
        value={due.value.date}
        time={due.value.time}
        onChange={(date, time) => {
          const settle = due.choose({ date, time });
          setFailure(null);
          save(
            task.id,
            // Without a day there is no due date at all.
            { due: date ? { date, time: time || null } : null },
            (error) => {
              settle();
              if (here.current) setFailure(error);
              else {
                notify(
                  t("tasks.notSaved.due", {
                    title: task.title,
                    reason: errorMessage(t, error),
                  }),
                );
              }
            },
            () => {
              settle();
              if (!here.current) return;
              // What is stored now is what the field shows: an older refusal is over.
              setFailure(null);
              saved.flash();
            },
          );
        }}
      />
      {/* Always there, so that screen readers hear "Gespeichert"; it takes room only then. */}
      <div className={saved.shown || failure ? "flex flex-col gap-1 px-2 pb-1" : "contents"}>
        <SavedHint shown={saved.shown} />
        <FormError message={failure ? errorMessage(t, failure) : null} />
      </div>
    </>
  );
}
