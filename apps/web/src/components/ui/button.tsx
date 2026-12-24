import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps, MouseEvent, ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * The button of the app (design guide, "Gestaltung 2"). There are five kinds:
 *
 *   primary    filled with the accent colour; at most one per view or dialog
 *   secondary  white with a line around it; every other action that stands for itself
 *   plain      no surface; only inside a row, next to what it belongs to
 *   danger     filled red; only in the dialog that confirms something final
 *   icon       a symbol alone, without a frame; always with a name for screen readers
 *
 * A control is 36px high with a fine pointer and 44px otherwise (h-control). Its touch area is
 * always at least 44px: the ::before reaches 4px beyond the form above and below. A button
 * that is switched off looks the same for every kind.
 */
const buttonVariants = cva(
  [
    "relative inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap select-none",
    "transition-[background-color,box-shadow,color,transform] ease-soft active:scale-[0.97]",
    "before:absolute before:inset-x-0 before:-inset-y-1",
    // Switched off, every kind looks the same (V1): the well, quiet text, no line, one weight.
    "disabled:cursor-not-allowed disabled:bg-well disabled:font-medium disabled:text-muted-foreground disabled:inset-ring-0 disabled:active:scale-100",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4.5",
  ],
  {
    variants: {
      variant: {
        primary:
          "bg-primary font-semibold text-primary-foreground hover:bg-primary-hover active:bg-primary-press",
        secondary: "bg-card text-foreground inset-ring inset-ring-border hover:bg-well",
        plain: "",
        danger: "bg-destructive font-semibold text-background hover:bg-destructive-hover",
        icon: "text-muted-foreground before:-inset-x-1 hover:bg-well hover:text-foreground active:scale-[0.92] aria-pressed:text-primary",
      },
      /** Only for "plain": the accent colour, a quiet grey for minor things, red for "Entfernen". */
      tone: {
        accent: "",
        quiet: "",
        danger: "",
      },
      size: {
        default: "h-control px-3.5",
        /** 44px for every pointer: only for a symbol on a phone, e.g. "send" at a comment. */
        lg: "h-11 px-4",
      },
    },
    compoundVariants: [
      { variant: "plain", tone: "accent", class: "text-accent-foreground hover:bg-secondary" },
      {
        variant: "plain",
        tone: "quiet",
        class: "text-muted-foreground hover:bg-well hover:text-foreground",
      },
      { variant: "plain", tone: "danger", class: "text-destructive hover:bg-destructive-soft" },
      { variant: "plain", size: "default", class: "px-2" },
      { variant: "icon", size: "default", class: "size-control px-0" },
      { variant: "icon", size: "lg", class: "size-11 px-0" },
    ],
    defaultVariants: {
      variant: "primary",
      tone: "accent",
      size: "default",
    },
  },
);

type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    /** Render the child element (e.g. a link) with the button styles instead of a <button>. */
    asChild?: boolean;
    /**
     * The action is on its way: a turning circle stands before the text, the button does not
     * take a second click and keeps its width.
     */
    loading?: boolean;
  };

/** The turning circle of "lädt". 14px wide; with its gap it takes what the padding gives up. */
function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent"
    />
  );
}

function Button({
  className,
  variant,
  tone,
  size,
  asChild = false,
  loading = false,
  children,
  ...props
}: ButtonProps) {
  const classes = cn(
    buttonVariants({ variant, tone, size }),
    // 14px of circle and 6px of gap come out of the padding: the width stays.
    loading && "pointer-events-none",
    loading && variant !== "icon" && variant !== "plain" && (size === "lg" ? "px-1.5" : "px-1"),
    className,
  );
  // While it works it takes no second click, by mouse or by keyboard, and keeps the focus: it
  // is not switched off, it just does nothing. The click is stopped on its way in, so a
  // handler of the caller or of a link inside does not run either.
  const working = loading
    ? {
        "aria-busy": true,
        "aria-disabled": true,
        onClickCapture: (event: MouseEvent<HTMLElement>) => {
          event.preventDefault();
          event.stopPropagation();
        },
      }
    : {};
  // Filled and framed buttons get a frame in forced colours (W2), where their surface is gone.
  const framed =
    variant === undefined ||
    variant === null ||
    variant === "primary" ||
    variant === "secondary" ||
    variant === "danger"
      ? { "data-framed": "" }
      : {};
  if (asChild) {
    return (
      <Slot.Root className={classes} {...framed} {...props} {...working}>
        {children}
      </Slot.Root>
    );
  }
  const content: ReactNode = loading ? (
    <>
      <Spinner />
      {variant === "icon" ? null : children}
    </>
  ) : (
    children
  );
  return (
    <button className={classes} {...framed} {...props} {...working}>
      {content}
    </button>
  );
}

export { Button, type ButtonProps };
