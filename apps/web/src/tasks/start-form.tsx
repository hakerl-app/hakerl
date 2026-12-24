import { dueDay, type TaskDetails } from "@hakerl/shared";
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

interface DayFormProps {
  task: TaskDetails;
  /** The look of the trigger: a row while the day is set, a button with a plus else. */
  className: string;
  /** What the trigger shows; it gets the day that is shown right now. */
  face: (shown: string) => ReactNode;
}

/**
 * The start of a task (A3): a day without a time, never after the day of the due date. The
 * calendar switches the later days off; the server checks it again.
 */
export function StartForm(props: DayFormProps) {
  const user = useUser();
  return <DayForm {...props} field="start" max={dueDay(props.task, user.timezone) ?? undefined} />;
}

/** The hard deadline of a task (A20): any day, whatever the due date. */
export function DeadlineForm(props: DayFormProps) {
  return <DayForm {...props} field="deadline" max={undefined} />;
}

/**
 * One day of a task without a time. Like the due date, the field saves at once and says a
 * refusal right here, or on the page when it was closed.
 */
function DayForm({
  task,
  className,
  face,
  field,
  max,
}: DayFormProps & { field: "start" | "deadline"; max: string | undefined }) {
  const { t } = useTranslation();
  const save = useSaveTaskOnClose();
  const notify = useNotify();
  const saved = useSavedHint();
  const [failure, setFailure] = useState<unknown>(null);
  const day = usePendingChoice((field === "start" ? task.startDate : task.deadline) ?? "");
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
        aria-label={t(`tasks.${field}.heading`)}
        popupLabel={t(`tasks.${field}.heading`)}
        className={className}
        face={face(day.value)}
        value={day.value}
        max={max}
        onChange={(date) => {
          const settle = day.choose(date);
          setFailure(null);
          save(
            task.id,
            { [field]: date || null },
            (error) => {
              settle();
              if (here.current) setFailure(error);
              else {
                notify(
                  t(`tasks.notSaved.${field}`, {
                    title: task.title,
                    reason: errorMessage(t, error),
                  }),
                );
              }
            },
            () => {
              settle();
              if (!here.current) return;
              setFailure(null);
              saved.flash();
            },
          );
        }}
      />
      <div className={saved.shown || failure ? "flex flex-col gap-1 px-2 pb-1" : "contents"}>
        <SavedHint shown={saved.shown} />
        <FormError message={failure ? errorMessage(t, failure) : null} />
      </div>
    </>
  );
}
