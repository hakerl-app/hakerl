import type { TaskDetails } from "@hakerl/shared";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBeforeUnload } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { SavedHint } from "@/components/saved-hint";
import { useNotify } from "@/layout/shell-context";
import { useSavedHint } from "@/lib/use-saved-hint";

import { Markdown } from "./markdown";
import { useSaveTaskOnClose } from "./queries";

/** How long the keyboard has to rest before what is typed is saved by itself. */
const PAUSE = 2000;

/**
 * The description of a task (A1): formatted text, edited as Markdown.
 *
 * At rest it stands as set text (V33). A click on it, or Enter while it has the focus, turns
 * it into the field. The field saves by itself (V11): when it is left, after two seconds
 * without a key, and when the view is closed over it. There is no button to save. When
 * saving fails, the field stays with what was typed and the message stands below it; what is
 * stored is still the old text.
 */
export function TaskDescription({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t } = useTranslation();
  const save = useSaveTaskOnClose();
  const notify = useNotify();
  const saved = useSavedHint();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(task.description);
  const [problem, setProblem] = useState<string | null>(null);
  const hintId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  // What this field sent to be stored: a stored text that is one of these is its own.
  const [own, setOwn] = useState<readonly string[]>([]);
  /**
   * The newest text that was sent and is not answered yet. Until the answer it is what the
   * task will hold: the set text shows it, editing starts from it, and it is not sent twice.
   * The ref is the same value for steps that run before the next render (timer, blur, close).
   */
  const [pending, setPending] = useState<string | null>(null);
  const onItsWay = useRef<string | null>(null);
  /** What the task holds once everything that was sent is stored. */
  const target = pending ?? task.description;

  // The stored text the field started from. When another hand changes it while the field is
  // open (the AI's section was taken over, K5), the field follows: untouched it shows the new
  // text; with changes of the user in it, what was added at the end is added here too. So
  // saving never writes over what was just taken over.
  const [base, setBase] = useState(task.description);
  if (task.description !== base) {
    setBase(task.description);
    if (own.includes(task.description)) {
      setOwn(own.filter((sent) => sent !== task.description));
    } else if (editing) {
      setText(
        text === base
          ? task.description
          : task.description.startsWith(base)
            ? text + task.description.slice(base.length)
            : text,
      );
    }
  }

  // Whether the field is still on the page when an answer comes.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  // A text the server refused is not sent again by itself: the message stands at the field,
  // and the next key or leaving the field is a new try.
  const [refused, setRefused] = useState<string | null>(null);
  const dirty = editing && text !== target && text !== refused;
  /** The answer to `value` is in: nothing newer is on its way, so nothing is pending. */
  const answered = (value: string) => {
    if (onItsWay.current !== value) return;
    onItsWay.current = null;
    if (here.current) setPending(null);
  };
  /** Sends what stands in the field, unless that is what the task holds or will hold. */
  const commit = () => {
    if (!editing || text === (onItsWay.current ?? task.description)) return;
    const value = text;
    onItsWay.current = value;
    setPending(value);
    setOwn((sent) => [...sent, value]);
    setProblem(null);
    save(
      task.id,
      { description: value },
      (error) => {
        answered(value);
        if (here.current) {
          setRefused(value);
          setOwn((sent) => sent.filter((entry) => entry !== value));
          // The field comes back with what was typed, so nothing is lost.
          setProblem(errorMessage(t, error));
          setEditing(true);
        } else {
          notify(
            t("tasks.notSaved.description", { title: task.title, reason: errorMessage(t, error) }),
          );
        }
      },
      () => {
        answered(value);
        if (here.current) saved.flash();
      },
    );
  };
  // The newest "commit" for the timer and for the moment the view is closed.
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  });

  // After a pause in typing the text is saved; the field stays open.
  useEffect(() => {
    if (!dirty) return;
    const timer = window.setTimeout(() => {
      latest.current();
    }, PAUSE);
    return () => {
      window.clearTimeout(timer);
    };
  }, [dirty, text]);
  // Closing the view takes the field away without the focus leaving it first.
  useEffect(
    () => () => {
      latest.current();
    },
    [],
  );
  // Reloading or closing the tab runs no such step: the browser asks first.
  useBeforeUnload(
    useCallback(
      (event) => {
        if (dirty) event.preventDefault();
      },
      [dirty],
    ),
  );

  // The keyboard follows into the field when the user opens it, at the end of the text. A
  // field that comes back by itself after a refusal leaves the focus where the user is.
  const opened = useRef(false);
  useEffect(() => {
    if (!editing || !opened.current) return;
    opened.current = false;
    const area = field.current;
    if (!area || document.activeElement === area) return;
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }, [editing]);

  if (!canEdit) {
    return task.description.trim() ? (
      <Markdown text={task.description} />
    ) : (
      <p className="text-muted-foreground">{t("tasks.noDescription")}</p>
    );
  }

  /** What the set text shows: what is stored, or already what is on its way. */
  const shown = target;
  const start = () => {
    // Editing starts from what is stored, or from what is on its way to be stored.
    setText(target);
    setProblem(null);
    opened.current = true;
    setEditing(true);
  };

  return (
    <div className="flex flex-col gap-2">
      {editing ? (
        <>
          <textarea
            ref={field}
            aria-label={t("tasks.description")}
            aria-describedby={hintId}
            aria-invalid={problem ? true : undefined}
            className="min-h-40 field field-area w-full max-w-140"
            maxLength={20_000}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
            }}
            onBlur={() => {
              // Left: saved, and the set text stands there again. When the whole window lost
              // the focus (another program came to the front), the text is saved but the
              // field stays: back in the window, the user writes on where they were.
              commit();
              if (document.hasFocus()) setEditing(false);
            }}
          />
          <p id={hintId} className="text-sm text-muted-foreground">
            {t("tasks.descriptionHint")}
          </p>
        </>
      ) : (
        <>
          {/*
            A field that is read at rest: it has the focus of the keyboard, and Enter or a
            click makes it the field to write in. A link in the text stays a link, and text
            can be selected to copy it.
          */}
          <div
            role="textbox"
            tabIndex={0}
            aria-multiline="true"
            aria-readonly="true"
            aria-label={t("tasks.description")}
            aria-describedby={hintId}
            aria-placeholder={shown.trim() ? undefined : t("tasks.addDescription")}
            data-description
            // A field at rest too (V69): the frame says that there is something to write in.
            className="min-h-24 max-w-140 cursor-text rounded-md bg-card px-3 py-2 inset-ring inset-ring-border transition-colors duration-(--dur-state) hover:bg-sidebar"
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest("a")) return;
              // The click that ends a selection is no wish to edit.
              const selection = window.getSelection();
              if (
                selection &&
                !selection.isCollapsed &&
                event.currentTarget.contains(selection.anchorNode)
              ) {
                return;
              }
              start();
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.target !== event.currentTarget) return;
              event.preventDefault();
              start();
            }}
          >
            {shown.trim() ? (
              <Markdown text={shown} />
            ) : (
              // The invitation is the placeholder of the field, not its content.
              <span aria-hidden="true" className="text-muted-foreground">
                {t("tasks.addDescription")}
              </span>
            )}
          </div>
          <span id={hintId} className="sr-only">
            {t("tasks.descriptionOpen")}
          </span>
        </>
      )}
      <SavedHint shown={saved.shown} />
      <FormError message={problem} />
    </div>
  );
}
