import type { CommentMention, CommentRequest, UserSummary } from "@hakerl/shared";
import { ArrowUpIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { Avatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { readCommentDraft, writeCommentDraft } from "./comment-draft";
import { mentionQuery, mentionSuggestions } from "./mention-query";

interface CommentComposerProps {
  /** Who can be mentioned: the people with access to the project. */
  people: readonly UserSummary[];
  /** Name of the text field for screen readers. */
  label: string;
  /**
   * The words on the button that saves a change, or the name of the arrow that sends a new
   * comment on a phone.
   */
  submitLabel: string;
  /** Who writes: shown in front of the field for a new comment. */
  avatar?: ReactNode;
  pending: boolean;
  initialBody?: string;
  initialMentions?: readonly CommentMention[];
  /** Puts the focus into the field, behind the text, as soon as the field appears. */
  focusOnMount?: boolean;
  /**
   * Where the browser keeps what is written and not sent (V6). The field starts with the
   * draft that is kept there.
   */
  draftKey?: string;
  /** Sends the comment; the field is emptied when the promise resolves. */
  onSubmit: (comment: CommentRequest) => Promise<unknown>;
  onCancel?: () => void;
  /**
   * The form for the lower edge of a phone (V39): one line high, the button next to the
   * field, the list of people above it, and no hint about keys.
   */
  compact?: boolean;
}

/**
 * Text field for a comment (A11). Typing "@" offers the people of the project; arrow keys
 * move through the list, Enter or Tab picks a person, Escape closes it.
 *
 * A new comment is sent with Enter; Shift+Enter begins a new line. There is no button next
 * to the field (design guide, "Speichern"). On a phone the field has an arrow to send, and
 * Enter is a new line. A change to a comment (with `onCancel`) is a small form with
 * "Speichern" and "Abbrechen": there Enter is a new line and Ctrl+Enter saves.
 */
export function CommentComposer({
  people,
  label,
  submitLabel,
  avatar,
  pending,
  initialBody = "",
  initialMentions = [],
  focusOnMount = false,
  draftKey,
  onSubmit,
  onCancel,
  compact = false,
}: CommentComposerProps) {
  const { t } = useTranslation();
  const field = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const hintId = useId();
  /** A new comment has no buttons "Speichern" and "Abbrechen"; a change keeps them. */
  const isNew = !onCancel;
  /**
   * In a wide window Enter sends a new comment. On a phone the arrow does: the keyboard on the
   * screen has no Shift+Enter, so Enter stays the way to a new line there.
   */
  const enterSends = isNew && !compact;
  // What was written here before and not sent, read once when the field appears.
  const [kept] = useState(() => readCommentDraft(draftKey));
  const [body, setBody] = useState(kept?.body ?? initialBody);
  const [cursor, setCursor] = useState((kept?.body ?? initialBody).length);
  /** Name as written → user id, for every person picked from the list. */
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>(() => ({
    ...Object.fromEntries(initialMentions.map((mention) => [mention.name, mention.id])),
    ...kept?.picked,
  }));
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  // Text that is written and not sent stays in the browser as a draft (V6): the task can be
  // closed without a question. A field that holds nothing new keeps nothing.
  useEffect(() => {
    writeCommentDraft(draftKey, body.trim() !== initialBody.trim() ? { body, picked } : null);
  }, [draftKey, body, picked, initialBody]);

  // Editing starts where writing stopped: in the field, behind the last character. Without
  // this the focus would be lost, because the button that opened the field is gone.
  useEffect(() => {
    if (!focusOnMount) return;
    const element = field.current;
    element?.focus();
    element?.setSelectionRange(element.value.length, element.value.length);
  }, [focusOnMount]);

  const typing = dismissed ? null : mentionQuery(body, cursor);
  const suggestions = typing ? mentionSuggestions(people, typing.query) : [];
  const open = typing !== null && suggestions.length > 0;
  const activeIndex = Math.min(active, suggestions.length - 1);
  const optionId = (index: number) => `${listId}-${index}`;

  const pick = (person: UserSummary) => {
    if (!typing) return;
    const inserted = `@${person.name} `;
    const next = body.slice(0, typing.start) + inserted + body.slice(cursor);
    const position = typing.start + inserted.length;
    // Write the new text at once, so that the cursor can be put behind the name right away.
    flushSync(() => {
      setBody(next);
      setCursor(position);
      setPicked((current) => ({ ...current, [person.name]: person.id }));
      setActive(0);
    });
    field.current?.focus();
    field.current?.setSelectionRange(position, position);
  };

  const submit = () => {
    const text = body.trim();
    if (!text || pending) return;
    const mentionIds = Object.entries(picked)
      .filter(([name]) => text.includes(`@${name}`))
      .map(([, id]) => id);
    void onSubmit({ body: text, ...(mentionIds.length > 0 ? { mentionIds } : {}) }).then(
      () => {
        // Sent: that text leaves the field and its draft. What was typed while it was on its
        // way stays in the field, and the draft keeps it (V6). Was the sent text changed
        // meanwhile, the field is left alone altogether.
        const now = field.current?.value ?? "";
        const start = now.indexOf(text);
        if (now.trim() !== text && (start === -1 || now.slice(0, start).trim() !== "")) return;
        const rest = now.trim() === text ? "" : now.slice(start + text.length);
        if (rest === "") writeCommentDraft(draftKey, null);
        setBody(rest);
        setCursor(rest.length);
        if (rest === "") setPicked({});
      },
      // The failure is shown by the caller; the text stays for another try.
      () => undefined,
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((activeIndex + step + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const person = suggestions[activeIndex];
        if (person) {
          event.preventDefault();
          pick(person);
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(true);
        return;
      }
    }
    // Enter that only confirms what an input method composed is no Enter of the user.
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    if (enterSends ? !event.shiftKey : event.ctrlKey || event.metaKey) {
      event.preventDefault();
      submit();
    }
  };

  const area = (
    <textarea
      ref={field}
      aria-label={label}
      aria-describedby={hintId}
      aria-autocomplete="list"
      aria-controls={open ? listId : undefined}
      aria-activedescendant={open ? optionId(activeIndex) : undefined}
      // While the list of people is open, Escape closes the list, not a panel around it.
      data-own-escape={open ? "" : undefined}
      className={cn(
        "field field-area min-w-0",
        isNew
          ? // One line that grows with what is written.
            cn("resize-none", compact ? "min-h-11 flex-1" : "min-h-control w-full")
          : "min-h-24 w-full",
      )}
      rows={isNew ? Math.min(8, body.split("\n").length) : undefined}
      placeholder={enterSends ? t("tasks.comments.placeholder") : isNew ? label : undefined}
      maxLength={5000}
      value={body}
      onChange={(event) => {
        setBody(event.target.value);
        setCursor(event.target.selectionStart);
        setActive(0);
        setDismissed(false);
      }}
      onSelect={(event) => {
        setCursor(event.currentTarget.selectionStart);
      }}
      onKeyDown={onKeyDown}
    />
  );
  const list = open ? (
    <div
      id={listId}
      role="listbox"
      aria-label={t("tasks.comments.suggestions")}
      className={cn(
        "flex flex-col rounded-lg border bg-card p-1",
        compact && "order-first basis-full",
      )}
    >
      {suggestions.map((person, index) => (
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- the keyboard works from the text field (aria-activedescendant); options are never focused themselves
        <div
          key={person.id}
          id={optionId(index)}
          role="option"
          tabIndex={-1}
          aria-selected={index === activeIndex}
          className={cn(
            "flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2",
            index === activeIndex && "bg-secondary font-semibold text-secondary-foreground",
          )}
          // Keep the focus in the text field while the mouse picks a person.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => {
            pick(person);
          }}
        >
          <Avatar name={person.name} initials={person.initials} decorative />
          {person.name}
        </div>
      ))}
    </div>
  ) : null;
  const count = (
    <p role="status" className="sr-only">
      {open ? t("tasks.comments.suggestionCount", { count: suggestions.length }) : ""}
    </p>
  );
  // What the keys do. On a phone there is no room for it; screen readers still get it.
  const hint = (
    <p id={hintId} className={compact ? "sr-only" : "text-sm text-muted-foreground"}>
      {t(
        enterSends
          ? "tasks.comments.hint"
          : isNew
            ? "tasks.comments.phoneHint"
            : "tasks.comments.editHint",
      )}
    </p>
  );
  const onFormSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    submit();
  };

  if (enterSends) {
    // A new comment in a wide window: who writes, then the line. Enter sends; no button.
    return (
      <form className="flex items-start gap-2.5" onSubmit={onFormSubmit}>
        {avatar ? <span className="flex h-control shrink-0 items-center">{avatar}</span> : null}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          {area}
          {list}
          {count}
          {hint}
        </div>
      </form>
    );
  }
  return (
    <form
      className={compact ? "flex flex-wrap items-end gap-2" : "flex flex-col gap-2"}
      onSubmit={onFormSubmit}
    >
      {area}
      {list}
      {count}
      {hint}
      {isNew ? (
        // On a phone the field has an arrow to send.
        <Button
          type="submit"
          variant="icon"
          size="lg"
          aria-label={submitLabel}
          disabled={pending || !body.trim()}
        >
          <ArrowUpIcon aria-hidden="true" />
        </Button>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending || !body.trim()}>
            {submitLabel}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              // "Abbrechen" throws the change away, and its draft with it.
              writeCommentDraft(draftKey, null);
              onCancel();
            }}
          >
            {t("common.cancel")}
          </Button>
        </div>
      )}
    </form>
  );
}
