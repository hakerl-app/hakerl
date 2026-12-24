import { type ReactNode, useId } from "react";

import { cn } from "@/lib/utils";

/** A titled block on a settings page, below the name of the page (PageHead). */
export function Section({
  title,
  hint,
  headClassName,
  children,
}: {
  title: string;
  hint?: string;
  /** For a heading that shares its line with a button. */
  headClassName?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className={cn("flex flex-col gap-1", headClassName)}>
        <h3 id={headingId}>{title}</h3>
        {hint ? <p className="text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * The head of a settings page (V12): its name, one sentence below it, and at the right the
 * main button of the page, e.g. "Benutzer anlegen".
 */
export function PageHead({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string | undefined;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-col gap-1">
        {/* The name of the section: 20 px, in the type of titles (design guide, "Bereich"). */}
        <h2 className="font-heading text-lg">{title}</h2>
        {hint ? <p className="text-muted-foreground">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** Rows that belong together, in one frame with lines between them. */
export function Group({
  as: Tag = "div",
  label,
  children,
  className,
}: {
  as?: "div" | "ul";
  /** Name of the list for screen readers, e.g. "Benutzer". */
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Tag
      // A named block of rows is a group for screen readers; a list stays a list.
      role={label !== undefined && Tag === "div" ? "group" : undefined}
      aria-label={label}
      className={cn("flex flex-col divide-y overflow-hidden rounded-lg border bg-card", className)}
    >
      {children}
    </Tag>
  );
}

/** One row of a Group: what it is on the left, its value or its actions on the right. */
export function GroupRow({
  as: Tag = "div",
  children,
  className,
}: {
  as?: "div" | "li";
  children: ReactNode;
  className?: string;
}) {
  return (
    <Tag
      className={cn("flex min-h-16 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2", className)}
    >
      {children}
    </Tag>
  );
}

/** A bordered row of a list: text on the left, actions on the right, wrapping on phones. */
export function Row({ children }: { children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card p-3">
      {children}
    </li>
  );
}

/** A state shown as text in a pill; never colour alone. */
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "danger";
}) {
  const tones = {
    neutral: "bg-muted text-foreground",
    accent: "bg-secondary text-secondary-foreground",
    danger: "border border-destructive text-destructive",
  };
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${tones[tone]}`}>
      {children}
    </span>
  );
}
