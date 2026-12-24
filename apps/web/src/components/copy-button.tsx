import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { useSavedHint } from "@/lib/use-saved-hint";

/**
 * Puts text into the clipboard. The clipboard of the browser needs a secure address (HTTPS
 * or localhost); in a network without it the older way through a hidden field still works.
 * That field stands next to the button: inside a dialog, whose focus trap would not let a
 * field elsewhere have the focus. Afterwards the focus is back on the button.
 */
async function copyText(value: string, button: HTMLElement): Promise<void> {
  try {
    // The clipboard is missing altogether on a plain http address.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // Not allowed here: the older way below.
  }
  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.setAttribute("aria-hidden", "true");
  field.tabIndex = -1;
  field.style.position = "fixed";
  field.style.opacity = "0";
  (button.parentElement ?? document.body).append(field);
  field.focus();
  field.select();
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- the only way to copy on a plain http address
  const done = document.execCommand("copy");
  field.remove();
  button.focus();
  if (!done) throw new Error("copy failed");
}

interface CopyButtonProps {
  /** What goes to the clipboard. */
  value: string;
  /**
   * What is copied, for screen readers: the button reads "Kopieren: Codes". In sight it says
   * "Kopieren" alone, next to the thing itself.
   */
  what: string;
}

/**
 * "Kopieren" for everything that is handed on (V15): a temporary password, recovery codes, the
 * secret of the two-factor sign-in. After a click it says "Kopiert" for a moment.
 */
export function CopyButton({ value, what }: CopyButtonProps) {
  const { t } = useTranslation();
  const copied = useSavedHint();
  const [failed, setFailed] = useState(false);
  const word = t(copied.shown ? "common.copied" : "common.copy");
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        // The name follows what is in sight: "Kopieren: Codes", then "Kopiert: Codes".
        aria-label={`${word}: ${what}`}
        onClick={(event) => {
          copyText(value, event.currentTarget).then(
            () => {
              setFailed(false);
              copied.flash();
            },
            () => {
              setFailed(true);
            },
          );
        }}
      >
        {copied.shown ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        {word}
      </Button>
      {/* Said to screen readers when it happens; a failure also stands there to read. */}
      <span role="status" className={failed ? "text-sm text-muted-foreground" : "sr-only"}>
        {copied.shown ? t("common.copied") : failed ? t("common.copyFailed") : ""}
      </span>
    </>
  );
}
