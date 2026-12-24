import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon: LucideIcon;
  /** What is the case, e.g. "Die Liste ist leer". */
  title: string;
  /** One sentence: what will stand here, or what to do. */
  text?: string | undefined;
  /** The fitting action: a secondary button or a link that looks like one. */
  action?: ReactNode;
  /**
   * The level of the heading: 2 right below the title of a page, 3 below a section, 4 below
   * a section of a settings page, whose name is a heading of level 2.
   */
  level?: 2 | 3 | 4;
  className?: string;
}

/**
 * The empty state (design guide, "Gestaltung 2"): a symbol in a tinted square, a heading of
 * 16px, one sentence and the fitting action. It stands on the left, on the axis of the page.
 * Every view that can be empty uses it.
 */
export function EmptyState({
  icon: Icon,
  title,
  text,
  action,
  level = 2,
  className,
}: EmptyStateProps) {
  const Heading = level === 2 ? "h2" : level === 3 ? "h3" : "h4";
  return (
    <div data-empty className={cn("flex max-w-90 flex-col items-start gap-1.5 py-6", className)}>
      <span
        aria-hidden="true"
        className="mb-1.5 grid size-10 place-items-center rounded-lg bg-secondary text-secondary-foreground"
      >
        <Icon className="size-5" />
      </span>
      <Heading className="text-md font-semibold">{title}</Heading>
      {text ? <p className="text-muted-foreground">{text}</p> : null}
      {action ? <div className="mt-1.5 flex flex-wrap gap-2">{action}</div> : null}
    </div>
  );
}
