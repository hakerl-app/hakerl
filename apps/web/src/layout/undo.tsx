import { CheckIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { giveFocus } from "@/lib/give-focus";
import { isTextField } from "@/lib/text-field";

import { type ShownOffer, UNDO_TIME } from "./undo-context";

/**
 * The notice with "Rückgängig" (design guide, "Hinweis"): a tick, one sentence, the button.
 * It goes after five seconds, but not while the pointer is on it or the focus is in it. Ctrl+Z
 * (Cmd+Z) does the same as the button, except in a field, where it undoes typing. When the way
 * back fails, the reason becomes a message of the app that stays (onFailed).
 */
export function UndoNotice({
  offer,
  onClose,
  onFailed,
}: {
  offer: ShownOffer;
  onClose: () => void;
  onFailed: (error: unknown) => void;
}) {
  const { t } = useTranslation();
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Where the keyboard was before it came into the notice: it goes back there afterwards.
  const cameFrom = useRef<HTMLElement | null>(null);
  const latest = useRef({ onClose, onFailed, offer });
  useEffect(() => {
    latest.current = { onClose, onFailed, offer };
  });

  const held = pointed || focused || busy;
  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(() => {
      latest.current.onClose();
    }, UNDO_TIME);
    return () => {
      window.clearTimeout(timer);
    };
  }, [held]);

  /** Closes the notice; the focus, when it was in here, goes back where it came from. */
  const leave = () => {
    if (box.current?.contains(document.activeElement)) {
      const back = cameFrom.current;
      giveFocus(back?.isConnected ? back : document.getElementById("main"));
    }
    latest.current.onClose();
  };
  const running = useRef(false);
  const undo = () => {
    // Once: a second click or key while the first is on its way does nothing.
    if (running.current) return;
    running.current = true;
    setBusy(true);
    latest.current.offer.undo().then(
      () => {
        leave();
      },
      (error: unknown) => {
        leave();
        latest.current.onFailed(error);
      },
    );
  };
  const undoRef = useRef(undo);
  useEffect(() => {
    undoRef.current = undo;
  });

  // Listening from the moment the notice is on the screen: a key pressed as soon as it shows
  // is not lost.
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "z" || event.shiftKey || event.altKey) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      // In a field the keys undo the typing, as everywhere.
      if (isTextField(event.target)) return;
      event.preventDefault();
      undoRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // While the pointer rests on the notice it stays. Listened to on the element itself: the
  // notice is no control, only the button in it is.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const enter = () => {
      setPointed(true);
    };
    const away = () => {
      setPointed(false);
    };
    element.addEventListener("pointerenter", enter);
    element.addEventListener("pointerleave", away);
    return () => {
      element.removeEventListener("pointerenter", enter);
      element.removeEventListener("pointerleave", away);
    };
  }, []);

  return (
    <div
      ref={box}
      data-undo
      className="pointer-events-auto flex w-full max-w-md items-center gap-2 rounded-lg bg-card py-1.5 pr-1.5 pl-3 text-foreground shadow-float inset-ring inset-ring-border animate-in fade-in slide-in-from-bottom-2 duration-(--dur-open)"
    >
      <CheckIcon aria-hidden="true" className="size-4.5 shrink-0 text-primary" />
      <p className="min-w-0 flex-1 py-2 font-medium break-words">{offer.text}</p>
      <Button
        type="button"
        variant="plain"
        tone="accent"
        loading={busy}
        aria-keyshortcuts="Control+Z Meta+Z"
        onClick={undo}
        // The button is the only place for the keyboard in the notice.
        onFocus={(event) => {
          if (event.relatedTarget instanceof HTMLElement) cameFrom.current = event.relatedTarget;
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          // Escape lets the notice go; nothing is undone.
          event.stopPropagation();
          leave();
        }}
      >
        {t("notices.undo")}
      </Button>
    </div>
  );
}
