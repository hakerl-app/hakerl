import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { useFocusSwap } from "@/lib/use-focus-swap";

interface ConfirmActionProps {
  /** Text or icon of the button that asks for the action, e.g. "Löschen". */
  children: ReactNode;
  /** Accessible name of that button when the text alone is not enough, e.g. "Löschen: Team Technik". */
  label?: string;
  /** Text of the button that carries the action out, e.g. "Wirklich löschen". */
  confirmLabel: string;
  onConfirm: () => void;
  /** True while the action is running. */
  pending?: boolean;
  /** The kind of the first button: "plain" inside a row, "icon" for a symbol alone. */
  variant?: "secondary" | "plain" | "icon";
  /** The colour of a "plain" first button. */
  tone?: "accent" | "quiet" | "danger";
}

/**
 * An action that cannot be undone, in two steps: the first button turns into "really do it"
 * and "Abbrechen". The keyboard focus follows: to the confirmation, and back to the first
 * button on "Abbrechen" or Escape. Renders the buttons only; the caller lays them out.
 */
export function ConfirmAction({
  children,
  label,
  confirmLabel,
  onConfirm,
  pending = false,
  variant = "secondary",
  tone = "quiet",
}: ConfirmActionProps) {
  const { t } = useTranslation();
  const [armed, setArmed] = useState(false);
  const ask = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  useFocusSwap(armed, confirm, ask);

  if (!armed) {
    return (
      <Button
        ref={ask}
        type="button"
        variant={variant}
        tone={tone}
        aria-label={label}
        onClick={() => {
          setArmed(true);
        }}
      >
        {children}
      </Button>
    );
  }
  const cancelOnEscape = (event: { key: string }) => {
    if (event.key === "Escape") setArmed(false);
  };
  // As in every question before something final (V52, V2): "Abbrechen" first and quiet, the
  // action last and filled in the colour of danger.
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          setArmed(false);
        }}
        onKeyDown={cancelOnEscape}
        // Escape belongs to this step: a panel around it must not close on it.
        data-own-escape
      >
        {t("common.cancel")}
      </Button>
      <Button
        ref={confirm}
        type="button"
        variant="danger"
        disabled={pending}
        onClick={onConfirm}
        onKeyDown={cancelOnEscape}
        data-own-escape
      >
        {confirmLabel}
      </Button>
    </>
  );
}
