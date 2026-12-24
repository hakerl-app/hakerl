import { COLUMN_LIMIT_MAX, type columnLoad, type ColumnInfo } from "@hakerl/shared";
import { TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** How full a column is against its limit (C13), as `columnLoad` tells it. */
export type ColumnLoad = ReturnType<typeof columnLoad>;

/**
 * The number of cards next to the name of a column, on its head and on its button on a phone
 * (design guide, "Höchstzahl einer Spalte"). With a limit it says "3/5": the open cards of
 * the whole column against the limit, and "3/5 offen" where checked-off cards lie in the
 * column too. Reached is said in the colour of the text and semibold, exceeded with a warning
 * sign in the colour for danger; screen readers and the tooltip get it in words.
 */
export function ColumnCount({
  count,
  load,
  onButton = false,
}: {
  /** The cards shown in the column: the number without a limit. */
  count: number;
  /** The load against the limit, or null where no limit is shown (a filter, a lane). */
  load: ColumnLoad | null;
  /**
   * On the button of a column on a phone: the number takes the colour of the button, as
   * before; only "überschritten" has a colour of its own.
   */
  onButton?: boolean;
}) {
  const { t } = useTranslation();
  if (load?.state == null || load.limit === null) {
    return (
      <span className={cn("text-sm", onButton ? "font-normal" : "text-muted-foreground")}>
        <span aria-hidden="true">{count}</span>
        <span className="sr-only">{t("nav.count", { count })}</span>
      </span>
    );
  }
  const values = { open: load.open, limit: load.limit };
  const words = t(`board.limit.${load.state}`, values);
  return (
    <span
      data-column-limit={load.state}
      title={words}
      className={cn(
        "inline-flex items-center gap-1 text-sm whitespace-nowrap",
        load.state === "under" && (onButton ? "font-normal" : "text-muted-foreground"),
        load.state === "reached" && (onButton ? "font-semibold" : "font-semibold text-foreground"),
        load.state === "over" && "font-semibold text-destructive",
      )}
    >
      {load.state === "over" ? (
        <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
      ) : null}
      <span aria-hidden="true">
        {load.done > 0 ? t("board.limit.shortOpen", values) : t("board.limit.short", values)}
      </span>
      <span className="sr-only">{words}</span>
    </span>
  );
}

/** Reads the field: null for empty, a number from 1 to 99, or undefined for anything else. */
function readLimit(text: string): number | null | undefined {
  const value = text.trim();
  if (value === "") return null;
  if (!/^\d{1,2}$/.test(value)) return undefined;
  const limit = Number(value);
  return limit >= 1 && limit <= COLUMN_LIMIT_MAX ? limit : undefined;
}

/**
 * The limit of a column as a small field in its head (C13), like its name (V30): Enter and
 * leaving the field save, Escape gives up. Empty means no limit. A wrong value keeps the field
 * with the error below it. The help and the error stand on a line of their own below the head.
 */
export function LimitField({
  column,
  onSave,
  onEnd,
}: {
  column: ColumnInfo;
  onSave: (limit: number | null) => void;
  /** How it ended: with a key, or because the field was left. */
  onEnd: (how: "key" | "left") => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(column.limit == null ? "" : String(column.limit));
  const [wrong, setWrong] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const id = useId();
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const end = (how: "key" | "left", save: boolean) => {
    // Once only: the field loses the focus when it goes away, and must not save again.
    if (done.current) return;
    if (save) {
      const limit = readLimit(text);
      if (limit === undefined) {
        setWrong(true);
        return;
      }
      if (limit !== (column.limit ?? null)) onSave(limit);
    }
    done.current = true;
    onEnd(how);
  };
  return (
    <>
      <form
        className="shrink-0"
        onSubmit={(event) => {
          event.preventDefault();
          end("key", true);
        }}
      >
        <Input
          ref={field}
          aria-label={t("board.limitField", { name: column.name })}
          aria-invalid={wrong ? true : undefined}
          aria-describedby={`${id}-note`}
          inputMode="numeric"
          autoComplete="off"
          maxLength={2}
          className="w-16 text-center"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setWrong(false);
          }}
          onBlur={() => {
            end("left", true);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // Escape gives the change up; the limit is the stored one again.
            event.preventDefault();
            end("key", false);
          }}
        />
      </form>
      <p
        id={`${id}-note`}
        aria-live="polite"
        className={cn(
          "order-last basis-full text-sm",
          wrong ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {wrong ? t("board.limitInvalid") : t("board.limitHelp")}
      </p>
    </>
  );
}
