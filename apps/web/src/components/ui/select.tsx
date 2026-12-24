import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

import { focusOptionList } from "./option-focus";
import { Popup } from "./popup";

/** One entry of a select. */
export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  /** A symbol before the word, e.g. the colour dot of a label. */
  icon?: ReactNode;
  /** Quieter text at the end of the row. */
  hint?: string;
  disabled?: boolean;
}

/** From this many entries on the list has a search field on top. */
const SEARCH_FROM = 8;
/** Letters typed within this time are read as one word to jump to. */
const TYPE_AHEAD_MS = 600;

interface OptionListProps<T extends string> {
  options: readonly SelectOption<T>[];
  isSelected: (value: T) => boolean;
  onSelect: (value: T) => void;
  /** Name of the list for screen readers. */
  label: string;
  /** Several entries can be chosen; choosing leaves the list open. */
  multiple?: boolean;
  /** Id of the list, for the field that opens it (aria-controls). */
  id?: string;
  /** A letter that opened the list: it is the start of the word typed, or of the search. */
  startText?: string;
}

/**
 * The rows of a select: one row per entry, the chosen one carries a tick. Keyboard: arrow keys,
 * Home and End walk, Enter or space chooses, typing jumps to an entry. From eight entries on a
 * search field on top narrows the list instead.
 *
 * The keyboard stands on an entry, not on a row number: entries that arrive from the server
 * while the list is open do not move it to another entry.
 */
export function OptionList<T extends string>({
  options,
  isSelected,
  onSelect,
  label,
  multiple = false,
  id,
  startText = "",
}: OptionListProps<T>) {
  const { t } = useTranslation();
  const baseId = useId();
  const searchable = options.length >= SEARCH_FROM;
  const [query, setQuery] = useState(() => (searchable ? startText : ""));
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle
    ? options.filter((option) => option.label.toLocaleLowerCase().includes(needle))
    : options;
  const startsWith = (text: string) =>
    options.find((option) => !option.disabled && option.label.toLocaleLowerCase().startsWith(text));
  /** The entry the keyboard stands on; null means the first one that can be chosen. */
  const [active, setActive] = useState<T | null>(() => {
    const typed = searchable || !startText ? undefined : startsWith(startText.toLocaleLowerCase());
    return (typed ?? options.find((option) => isSelected(option.value)))?.value ?? null;
  });
  const found = shown.findIndex((option) => option.value === active);
  const index = found >= 0 ? found : shown.findIndex((option) => !option.disabled);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  /**
   * What was typed in a row, and when (the time of the key event). A letter that opened the
   * list has no time yet: the next key goes on with its word.
   */
  const typed = useRef<{ text: string; at: number | null }>({
    text: searchable ? "" : startText.toLocaleLowerCase(),
    at: null,
  });
  const optionId = (position: number) => `${baseId}-${String(position)}`;

  // The row the keyboard stands on stays in sight.
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>("[data-active]");
    if (row && typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "nearest" });
  }, [index, needle]);

  // A list that grows long while it is open gets its search field, one that shrinks loses it.
  // The keyboard goes along to whatever holds it now.
  const wasSearchable = useRef(searchable);
  useEffect(() => {
    if (wasSearchable.current === searchable) return;
    wasSearchable.current = searchable;
    (searchable ? search.current : list.current)?.focus();
  }, [searchable]);

  const step = (from: number, by: 1 | -1): number => {
    for (let next = from + by; next >= 0 && next < shown.length; next += by) {
      if (!shown[next]?.disabled) return next;
    }
    return from;
  };
  const stand = (position: number) => {
    setActive(shown[position]?.value ?? null);
  };
  const choose = (option: SelectOption<T> | undefined) => {
    if (option && !option.disabled) onSelect(option.value);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const now = event.timeStamp;
    const typing =
      typed.current.text !== "" &&
      (typed.current.at === null || now - typed.current.at < TYPE_AHEAD_MS);
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        stand(step(index, 1));
        return;
      case "ArrowUp":
        event.preventDefault();
        stand(step(index, -1));
        return;
      case "Home":
        event.preventDefault();
        stand(step(-1, 1));
        return;
      case "End":
        event.preventDefault();
        stand(step(shown.length, -1));
        return;
      case "Enter":
        event.preventDefault();
        choose(shown[index]);
        return;
      case " ":
        // In the search field a space is a letter, and so it is in the middle of a name
        // that is being typed ("Kunden B").
        if (searchable) return;
        event.preventDefault();
        if (!typing) {
          choose(shown[index]);
          return;
        }
        break;
      default:
    }
    if (searchable || event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    // Typing jumps to the first entry that begins with the letters typed in a row.
    const text = (typing ? typed.current.text : "") + event.key.toLocaleLowerCase();
    typed.current = { text, at: now };
    const hit = startsWith(text);
    if (hit) setActive(hit.value);
  };

  const listId = id ?? `${baseId}-list`;
  const activeId = index >= 0 ? optionId(index) : undefined;
  return (
    <>
      {searchable ? (
        <div className="mx-0.5 mt-0.5 mb-1.5 flex h-control items-center gap-2 rounded-md bg-well px-2.5 text-muted-foreground">
          <SearchIcon aria-hidden="true" className="size-4 shrink-0" />
          <input
            ref={search}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={activeId}
            aria-label={t("common.searchIn", { name: label })}
            autoComplete="off"
            spellCheck={false}
            // 44 px to touch, also where the form around it is 36 px high.
            className="-my-1 h-11 min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
            placeholder={t("common.search")}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              // A new search starts at its first hit.
              setActive(null);
            }}
            onKeyDown={onKeyDown}
          />
        </div>
      ) : null}
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-label={label}
        aria-multiselectable={multiple || undefined}
        // Without a search field the list itself holds the keyboard.
        {...(searchable
          ? {}
          : { tabIndex: 0, "aria-activedescendant": activeId, onKeyDown, "data-autofocus": true })}
        className="flex flex-col outline-none"
      >
        {shown.map((option, position) => {
          const selected = isSelected(option.value);
          return (
            // The keyboard stays on the list (aria-activedescendant); a row is reached with the
            // arrow keys and chosen with Enter there, so it takes no focus and no keys of its own.
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
            <div
              key={option.value}
              id={optionId(position)}
              role="option"
              aria-selected={selected}
              aria-disabled={option.disabled ? true : undefined}
              data-value={option.value}
              data-active={position === index ? "" : undefined}
              className={cn(
                "flex min-h-control cursor-pointer items-center gap-2.5 rounded-md px-2.5 select-none",
                // The active row is where the keyboard stands: a frame, not only a surface (W4).
                "data-active:bg-well data-active:outline-2 data-active:-outline-offset-2 data-active:outline-(--accent) aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground",
                selected && "font-semibold",
              )}
              onPointerMove={() => {
                if (position !== index) stand(position);
              }}
              onClick={() => {
                choose(option);
              }}
            >
              {option.icon}
              <span className="min-w-0 flex-1 name-wrap">{option.label}</span>
              {option.hint ? (
                <span className="text-sm font-normal text-muted-foreground">{option.hint}</span>
              ) : null}
              <CheckIcon
                aria-hidden="true"
                className={cn("size-4 shrink-0 text-primary", !selected && "invisible")}
              />
            </div>
          );
        })}
        {shown.length === 0 ? (
          <p className="px-2.5 py-1.5 text-sm text-muted-foreground">
            {/* Nothing fits the search, or there is nothing to choose from (yet). */}
            {t(needle ? "common.noMatches" : "common.noEntries")}
          </p>
        ) : null}
      </div>
    </>
  );
}

type TriggerProps = Omit<ComponentProps<"button">, "value" | "onChange" | "type" | "role">;

interface SelectProps<T extends string> extends TriggerProps {
  /** The chosen value; null when nothing is chosen yet. "" is a value like any other. */
  value: T | null;
  onValueChange: (value: T) => void;
  options: readonly SelectOption<T>[];
  /** Shown while nothing is chosen. */
  placeholder?: string;
  /** Name of the list of choices for screen readers; default is the name of the field. */
  listLabel?: string;
  /**
   * "field" is the form in a form. "row" stands in a row of details: it shows only the value
   * and the arrow, like the rows around it. "bare" has no look of its own: `className` and
   * `face` give it one.
   */
  variant?: "field" | "row" | "bare";
  /**
   * What the trigger shows instead of the chosen value and the arrow, e.g. a row with a sign,
   * the name of a detail and its value. The trigger then needs a name of its own
   * (`aria-label`).
   */
  face?: ReactNode;
  /**
   * A choice is on its way to the server: the select takes no other one meanwhile. Unlike
   * `disabled` it keeps the focus, so the keyboard stays where it was after choosing.
   */
  busy?: boolean;
  /**
   * Choosing the value that is already chosen calls `onValueChange` too: for a value the
   * server may hold differently from what this user sees.
   */
  reselect?: boolean;
}

const TRIGGER = {
  field: "field flex w-full items-center justify-between gap-2 text-left",
  row: "flex min-h-11 w-full items-center gap-2 rounded-md text-left transition-colors duration-(--dur-state) hover:bg-well disabled:cursor-not-allowed disabled:text-muted-foreground",
  bare: "",
};

/**
 * The select (design guide, "Gestaltung 2"): a button in the form of a field with the value
 * on the left and an arrow on the right. It opens a popup with one row per entry. There is no
 * select of the browser anywhere in the interface.
 *
 * Closed, it opens with Enter, space, the arrow keys, or by typing the start of an entry.
 */
export function Select<T extends string>({
  value,
  onValueChange,
  options,
  placeholder,
  listLabel,
  variant = "field",
  face,
  busy = false,
  reselect = false,
  className,
  onKeyDown,
  onFocus,
  ...props
}: SelectProps<T>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  /** The letter that opened the list, if one did. */
  const [startText, setStartText] = useState("");
  /** What the label of the field says: the title of the list when it comes as a sheet. */
  const [fieldName, setFieldName] = useState<string>();
  const listId = useId();
  const current = options.find((option) => option.value === value);
  const change = (next: boolean) => {
    if (next && busy) return;
    if (!next) setStartText("");
    setOpen(next);
  };
  return (
    <Popup
      open={open}
      onOpenChange={change}
      label={listLabel ?? props["aria-label"] ?? t("common.choose")}
      {...(fieldName ? { title: fieldName } : {})}
      list
      onOpenAutoFocus={focusOptionList}
      trigger={
        <button
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          aria-busy={busy || undefined}
          data-value={value ?? ""}
          className={cn(TRIGGER[variant], className)}
          {...props}
          onFocus={(event) => {
            onFocus?.(event);
            setFieldName(event.currentTarget.labels[0]?.textContent.trim());
          }}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.defaultPrevented || open || busy) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              change(true);
              return;
            }
            // A letter opens the list on the first entry that begins with it.
            const letter =
              event.key.length === 1 &&
              event.key !== " " &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.altKey;
            if (letter) {
              event.preventDefault();
              setStartText(event.key);
              setOpen(true);
            }
          }}
        >
          {face ?? (
            <>
              <span className={cn("min-w-0 flex-1 truncate", !current && "text-muted-foreground")}>
                {current ? (
                  <span className="inline-flex max-w-full items-center gap-2">
                    {current.icon}
                    <span className="truncate" title={current.label}>
                      {current.label}
                    </span>
                  </span>
                ) : (
                  (placeholder ?? "")
                )}
              </span>
              <ChevronDownIcon
                aria-hidden="true"
                className={cn("size-4 shrink-0 text-muted-foreground", variant === "row" && "mr-1")}
              />
            </>
          )}
        </button>
      }
    >
      <OptionList
        id={listId}
        options={options}
        startText={startText}
        isSelected={(candidate) => candidate === value}
        onSelect={(next) => {
          change(false);
          if (reselect || next !== value) onValueChange(next);
        }}
        label={listLabel ?? props["aria-label"] ?? t("common.choose")}
      />
    </Popup>
  );
}
