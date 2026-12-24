import { Dialog, Popover, Slot } from "radix-ui";
import { XIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";

import { Button } from "./button";

interface PopupProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The control that opens the popup. A click on it opens and closes. Without one the popup
   * is opened from elsewhere (an entry of a menu, say): it then comes as a sheet, and
   * `returnFocus` names where the keyboard goes when it closes.
   */
  trigger?: ReactNode;
  /** Where the focus goes after closing when the popup has no trigger. */
  returnFocus?: () => HTMLElement | null;
  /** Name of the popup for screen readers. */
  label: string;
  /** What stands at the top beside the X; default is `label`. */
  title?: string;
  /**
   * A mere list to choose from: beside its trigger it needs no head, as choosing closes it.
   * As a sheet on a phone it has one like every other popup.
   */
  list?: boolean;
  /** Id of the surface, for a trigger that points at it itself (aria-controls). */
  id?: string;
  children: ReactNode;
  className?: string;
  align?: "start" | "center" | "end";
  /** Where the focus goes when the popup opens; default is its first control. */
  onOpenAutoFocus?: (event: Event) => void;
  /**
   * Called when a click or the focus leaves the popup. Preventing the default keeps the popup
   * open, e.g. while something typed in it cannot be taken over as it is.
   */
  onInteractOutside?: (event: Event) => void;
}

const SURFACE = "flex flex-col bg-popover text-popover-foreground shadow-float outline-none";

/**
 * A surface that floats over the page next to its trigger: the base of select, date and menu
 * (design guide, "Gestaltung 2": "Auswahlfenster"). On a phone the same content comes as a
 * sheet from the bottom, over a veil.
 *
 * The trigger is one element for both forms: it stays where it is, with its focus, when the
 * window gets as narrow as a phone or wide again. A popup that is open at that moment closes.
 */
export function Popup({
  open,
  onOpenChange,
  trigger,
  returnFocus,
  label,
  title = label,
  list = false,
  id,
  children,
  className,
  align = "start",
  onOpenAutoFocus,
  onInteractOutside,
}: PopupProps) {
  const { t } = useTranslation();
  const narrow = useIsPhone();
  // Without a trigger there is nothing to stand next to: a sheet in every window.
  const phone = narrow || !trigger;
  const triggerRef = useRef<HTMLElement>(null);

  // The content of a sheet and of a popover are different trees: one that is open while the
  // window changes its kind would be built anew, without what was typed in it.
  const kind = useRef(phone);
  const stillOpen = useRef(open);
  useEffect(() => {
    stillOpen.current = open;
  }, [open]);
  useEffect(() => {
    if (kind.current === phone) return;
    kind.current = phone;
    if (stillOpen.current) onOpenChange(false);
  }, [phone, onOpenChange]);

  // True when the popup next to its trigger closes because the user went elsewhere: a click
  // on another field, the tab key. The focus then stays where they went. (A sheet is closed
  // by a tap on the veil, which is no place to stay: there the focus always goes back.)
  const leftForElsewhere = useRef(false);
  const content = {
    id,
    "aria-label": label,
    ...(onOpenAutoFocus ? { onOpenAutoFocus } : {}),
    // The trigger is no Radix trigger, so the way back is named here.
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      const elsewhere = leftForElsewhere.current;
      leftForElsewhere.current = false;
      if (elsewhere) return;
      (triggerRef.current ?? returnFocus?.())?.focus();
    },
    onInteractOutside: (event: Event) => {
      // A click on the trigger closes by itself; dismissing as well would open it again.
      if (event.target instanceof Node && triggerRef.current?.contains(event.target)) {
        event.preventDefault();
        return;
      }
      onInteractOutside?.(event);
      if (!event.defaultPrevented && !phone) leftForElsewhere.current = true;
    },
  };

  // Every window can be closed with an X (V73). The head stands on top and stays there while the
  // content scrolls, but comes last in the page: the focus starts in the content.
  const head =
    list && !phone ? null : (
      <div
        data-popup-head
        className="sticky -top-(--popup-pad) z-10 order-first -mx-(--popup-pad) mb-1 -mt-(--popup-pad) flex shrink-0 items-center gap-2 border-b bg-popover py-1 pr-1.5 pl-3.5"
      >
        <p aria-hidden="true" className="line-clamp-2 min-w-0 flex-1 font-semibold break-words">
          {title}
        </p>
        <Button
          type="button"
          variant="icon"
          aria-label={t("common.close")}
          onClick={() => {
            onOpenChange(false);
          }}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
    );

  return (
    <>
      {trigger ? (
        <Slot.Root
          ref={triggerRef}
          onClick={() => {
            onOpenChange(!open);
          }}
        >
          {trigger}
        </Slot.Root>
      ) : null}
      {phone ? (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim data-[state=open]:animate-in data-[state=open]:fade-in" />
            <Dialog.Content
              {...content}
              aria-describedby={undefined}
              className={cn(
                SURFACE,
                "fixed inset-x-2 bottom-[max(0.5rem,var(--inset-bottom))] z-[71] max-h-[70dvh] overflow-y-auto rounded-xl p-(--popup-pad) [--popup-pad:0.375rem]",
                "data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom data-[state=open]:duration-(--dur-open)",
                className,
              )}
            >
              <Dialog.Title className="sr-only">{label}</Dialog.Title>
              {children}
              {head}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : (
        <Popover.Root open={open} onOpenChange={onOpenChange}>
          {/* The popover stands at the trigger without owning it. */}
          <Popover.Anchor virtualRef={triggerRef} />
          <Popover.Portal>
            <Popover.Content
              {...content}
              align={align}
              sideOffset={6}
              collisionPadding={8}
              className={cn(
                SURFACE,
                "z-[71] max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-1rem)] min-w-50 overflow-y-auto rounded-lg p-(--popup-pad) [--popup-pad:0.375rem] inset-ring inset-ring-border",
                "origin-(--radix-popover-content-transform-origin) data-[state=open]:animate-in data-[state=open]:fade-in data-[state=open]:zoom-in-95 data-[state=open]:duration-(--dur-state)",
                className,
              )}
            >
              {children}
              {head}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </>
  );
}
