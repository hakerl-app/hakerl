import { AI_REFINE_MAX, AI_REFINE_PREVIOUS_MAX, type AiRefine } from "@hakerl/shared";
import { RefreshCwIcon, WandSparklesIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";

/**
 * "Nachschärfen" (K9, design guide "Nachschärfen") below a suggestion of the AI:
 * "Nachschärfen" opens a field "Was soll anders werden?" with the quick wishes
 * "Ausführlicher", "Kürzer" and "Einfacher"; "Neu erzeugen" asks once more without a wish.
 * The wish goes to the model with the suggestion it is about, as content; it changes no rule.
 *
 * No form of its own: it often stands in the form of the suggestion, and Enter in the field
 * sends the wish, not that form.
 */
export function RefineBar({
  previous,
  onRefine,
}: {
  /** The suggestion as the AI sent it. */
  previous: unknown;
  /** Asks again: with a wish and the suggestion, or without both (null). */
  onRefine: (refine: AiRefine | null) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [wish, setWish] = useState("");
  const groupId = useId();
  const json = JSON.stringify(previous) as string | undefined;
  // A suggestion that is too long to send back can only be made anew.
  const refinable = json !== undefined && json.length <= AI_REFINE_PREVIOUS_MAX;
  const send = (value: string) => {
    const trimmed = value.trim();
    if (trimmed === "") return;
    onRefine({ wish: trimmed, previous: JSON.parse(json ?? "null") as AiRefine["previous"] });
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {refinable ? (
          <Button
            type="button"
            variant="secondary"
            aria-expanded={open}
            aria-controls={groupId}
            onClick={() => {
              setOpen(!open);
            }}
          >
            <WandSparklesIcon aria-hidden="true" />
            {t("ai.refine.open")}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="plain"
          onClick={() => {
            onRefine(null);
          }}
        >
          <RefreshCwIcon aria-hidden="true" />
          {t("ai.refine.again")}
        </Button>
      </div>
      {refinable ? (
        <div
          id={groupId}
          role="group"
          aria-label={t("ai.refine.open")}
          hidden={!open}
          className="flex flex-col gap-2"
        >
          <FormField
            label={t("ai.refine.label")}
            name="refine-wish"
            autoComplete="off"
            maxLength={AI_REFINE_MAX}
            hint={t("ai.refine.hint")}
            value={wish}
            onChange={(event) => {
              setWish(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              // Not "Übernehmen" of the form around it.
              event.preventDefault();
              send(wish);
            }}
          />
          <div className="flex flex-wrap gap-2">
            {[t("ai.refine.more"), t("ai.refine.shorter"), t("ai.refine.simpler")].map((quick) => (
              <Button
                key={quick}
                type="button"
                variant="plain"
                onClick={() => {
                  send(quick);
                }}
              >
                {quick}
              </Button>
            ))}
            <Button
              type="button"
              variant="secondary"
              aria-disabled={wish.trim() === "" || undefined}
              onClick={() => {
                send(wish);
              }}
            >
              {t("ai.refine.send")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
