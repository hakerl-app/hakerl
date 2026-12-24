import { XIcon } from "lucide-react";
import { AlertDialog, Dialog as Primitive } from "radix-ui";
import { type ReactNode, type Ref, type RefObject, type SyntheticEvent, useRef } from "react";
import { useTranslation } from "react-i18next";

import { FormError } from "@/components/form-error";
import { giveFocus } from "@/lib/give-focus";
import { cn } from "@/lib/utils";

import { Button } from "./button";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** One sentence below the title. */
  description?: ReactNode;
  /** Gets the focus when the dialog opens; without it the first field or button does. */
  initialFocus?: RefObject<HTMLElement | null>;
  /**
   * Where the focus goes when the dialog closes. Without it: back to what had it when the
   * dialog opened, usually the button that opened it.
   */
  returnFocus?: () => HTMLElement | null;
  children: ReactNode;
  className?: string;
}

/**
 * The dialog (design guide, "Gestaltung 2"): in the middle, 480px wide, radius 16px. Title,
 * content, and at the bottom right "Abbrechen" and the main button (DialogActions). On a phone
 * it is a sheet from the bottom. The X at the top right closes every dialog, like Escape (V73).
 */
function Dialog({
  open,
  onOpenChange,
  title,
  description,
  initialFocus,
  returnFocus,
  children,
  className,
}: DialogProps) {
  const { t } = useTranslation();
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Primitive.Root open={open} onOpenChange={onOpenChange}>
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-40 bg-scrim data-[state=open]:animate-in data-[state=open]:fade-in" />
        <Primitive.Content
          // Escape belongs to the dialog: a panel behind it stays open.
          data-own-escape
          {...(description ? {} : { "aria-describedby": undefined })}
          onOpenAutoFocus={(event) => {
            // At this moment the focus is still where the dialog was opened from.
            opener.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            if (initialFocus?.current) {
              event.preventDefault();
              initialFocus.current.focus();
            }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = returnFocus ? returnFocus() : opener.current;
            if (target?.isConnected) giveFocus(target);
          }}
          className={cn(
            "fixed z-50 flex flex-col gap-4 overflow-y-auto bg-card p-5 text-foreground shadow-float",
            "max-md:inset-x-2 max-md:bottom-[max(0.5rem,var(--inset-bottom))] max-md:max-h-[85dvh] max-md:rounded-xl",
            "md:top-[12vh] md:left-1/2 md:max-h-[76vh] md:w-120 md:-translate-x-1/2 md:rounded-xl",
            "data-[state=open]:animate-in data-[state=open]:duration-(--dur-open) max-md:data-[state=open]:slide-in-from-bottom md:data-[state=open]:fade-in md:data-[state=open]:zoom-in-95",
            className,
          )}
        >
          {/* On the right, room for the X. */}
          <div className="flex flex-col gap-1.5 pr-10">
            <Primitive.Title className="font-heading text-lg font-semibold">
              {title}
            </Primitive.Title>
            {description ? (
              <Primitive.Description className="text-muted-foreground">
                {description}
              </Primitive.Description>
            ) : null}
          </div>
          {children}
          {/* Last in the page: the focus starts in the content, not on the X. */}
          <Primitive.Close asChild>
            <Button
              type="button"
              variant="icon"
              className="absolute top-4 right-4"
              aria-label={t("common.close")}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </Primitive.Close>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

/**
 * The buttons of a dialog: at the bottom right, "Abbrechen" first and the main button last
 * (V2). On a phone they stand below each other, the main button on top.
 */
function DialogActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2 max-md:flex-col-reverse">{children}</div>;
}

/** Closes the dialog: "Abbrechen", or "Schließen" in a dialog that only shows something. */
function DialogClose({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Primitive.Close asChild>
      <Button type="button" variant="secondary">
        {children ?? t("common.cancel")}
      </Button>
    </Primitive.Close>
  );
}

interface FormDialogProps extends DialogProps {
  /** The words on the main button, e.g. "Anlegen". */
  submitLabel: string;
  onSubmit: () => void;
  /** The request is on its way. */
  pending?: boolean;
  /** The main button is locked, e.g. while a required field is empty. */
  disabled?: boolean;
  /** A failure of the whole form. What is wrong with one field stands at that field. */
  error?: string | null;
  /** The form itself, e.g. for useFieldErrors, which looks the first wrong field up in it. */
  formRef?: Ref<HTMLFormElement>;
  /** The main button does something final (V52): filled in the colour of danger. */
  danger?: boolean;
}

/** A dialog that is one form: fields, then "Abbrechen" and the main button. Enter sends it. */
function FormDialog({
  submitLabel,
  onSubmit,
  pending = false,
  disabled = false,
  error,
  formRef,
  danger = false,
  children,
  ...dialog
}: FormDialogProps) {
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    // A form inside the page behind must not be sent as well.
    event.stopPropagation();
    if (!pending && !disabled) onSubmit();
  };
  return (
    <Dialog
      {...dialog}
      // While the request is on its way the dialog stays: its answer belongs in here.
      onOpenChange={(next) => {
        if (!next && pending) return;
        dialog.onOpenChange(next);
      }}
    >
      <form ref={formRef} className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <FormError message={error} />
        {children}
        <DialogActions>
          <DialogClose />
          <Button
            type="submit"
            variant={danger ? "danger" : "primary"}
            loading={pending}
            disabled={disabled}
          >
            {submitLabel}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The question, e.g. "Team löschen?". */
  title: string;
  /** What happens, in one or two sentences. */
  text: ReactNode;
  /** The words on the button that does it, e.g. "Entfernen". */
  confirmLabel: string;
  onConfirm: () => void;
  pending?: boolean;
  /** Where the focus goes when the question closes; without it, back to where it came from. */
  returnFocus?: () => HTMLElement | null;
}

/**
 * The question before something final (V52): "Abbrechen" is the quiet button and has the
 * focus, the action is filled in the colour of danger. Escape answers "no".
 */
function ConfirmDialog({
  open,
  onOpenChange,
  title,
  text,
  confirmLabel,
  onConfirm,
  pending = false,
  returnFocus,
}: ConfirmDialogProps) {
  const { t } = useTranslation();
  const opener = useRef<HTMLElement | null>(null);
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-scrim data-[state=open]:animate-in data-[state=open]:fade-in" />
        <AlertDialog.Content
          data-own-escape
          onOpenAutoFocus={() => {
            // The focus goes to "Abbrechen" by itself; where it came from is kept.
            opener.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = returnFocus ? returnFocus() : opener.current;
            if (target?.isConnected) giveFocus(target);
          }}
          className={cn(
            "fixed z-50 flex flex-col gap-4 bg-card p-5 text-foreground shadow-float",
            "max-md:inset-x-2 max-md:bottom-[max(0.5rem,var(--inset-bottom))] max-md:rounded-xl",
            "md:top-[20vh] md:left-1/2 md:w-120 md:-translate-x-1/2 md:rounded-xl",
            "data-[state=open]:animate-in data-[state=open]:duration-(--dur-open) max-md:data-[state=open]:slide-in-from-bottom md:data-[state=open]:fade-in md:data-[state=open]:zoom-in-95",
          )}
        >
          <div className="flex flex-col gap-1.5">
            <AlertDialog.Title className="font-heading text-lg font-semibold">
              {title}
            </AlertDialog.Title>
            <AlertDialog.Description className="text-muted-foreground">
              {text}
            </AlertDialog.Description>
          </div>
          <DialogActions>
            <AlertDialog.Cancel asChild>
              <Button type="button" variant="secondary">
                {t("common.cancel")}
              </Button>
            </AlertDialog.Cancel>
            <Button type="button" variant="danger" loading={pending} onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </DialogActions>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export { ConfirmDialog, Dialog, DialogActions, DialogClose, FormDialog };
