import { XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

interface FullScreenProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The name of the flow, e.g. "Eingang aufräumen". */
  title: string;
  /** One line under it: how far the flow is. */
  sub: string;
  children: ReactNode;
  /** Controls of the flow next to "Schließen", e.g. the switch "Rauschen" (B12). */
  tools?: ReactNode;
  /** Keys of the flow; Escape closes it anyway. */
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  /** What takes the focus when the layer opens; else its first control. */
  initialFocus?: RefObject<HTMLElement | null>;
  /**
   * Where the focus goes when the layer closes: back to the button that opened it. Not
   * called when the flow hands over to something that takes the focus itself.
   */
  returnFocus: () => void;
}

/**
 * The full-screen layer (Phase 8c, design guide): a flow over the whole app, e.g. "Eingang
 * aufräumen" (B11) and "Fokus" (B12). On top the name of the flow and how far it is, at the
 * right "Schließen"; in the middle what the flow is about. The keyboard stays inside; Escape
 * closes it and the focus goes back to where it was opened. The notice with "Rückgängig" lies
 * above it and belongs to it: a click on it does not close the layer.
 */
export function FullScreen({
  open,
  onOpenChange,
  title,
  sub,
  children,
  onKeyDown,
  initialFocus,
  returnFocus,
  tools,
}: FullScreenProps) {
  const { t } = useTranslation();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Content
          data-full-screen
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            if (!initialFocus?.current) return;
            event.preventDefault();
            initialFocus.current.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus();
          }}
          onInteractOutside={(event) => {
            if (event.target instanceof Element && event.target.closest("[data-notices]")) {
              event.preventDefault();
            }
          }}
          onKeyDown={onKeyDown}
          className="fixed inset-0 z-[57] flex flex-col bg-background pt-(--inset-top) pr-(--inset-right) pb-(--inset-bottom) pl-(--inset-left) bg-[radial-gradient(900px_520px_at_50%_-10%,color-mix(in_srgb,var(--accent)_9%,var(--bg)),var(--bg))] text-foreground outline-none"
        >
          <div className="flex min-h-18 items-center gap-3 py-3 pr-4 pl-4 md:pl-8">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="name-wrap font-heading text-lg font-semibold">
                {title}
              </Dialog.Title>
              <p aria-live="polite" className="text-sm text-muted-foreground">
                {sub}
              </p>
            </div>
            {tools}
            <Dialog.Close asChild>
              <Button type="button" variant="icon" aria-label={t("common.close")}>
                <XIcon aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-auto px-4 pt-2 pb-12 md:px-6">
            {children}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
