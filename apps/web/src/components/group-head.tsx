import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

interface GroupHeadProps {
  /** Id of the heading, for the section it names. */
  id?: string;
  /** 2 right below the title of a page, 3 below a heading of the page. */
  level?: 2 | 3;
  /** The name of the group. */
  children: ReactNode;
  /** How many entries the group holds: shown after the name, in a quieter tone. */
  count?: number;
  /** The number in words for screen readers, e.g. "3 Aufgaben". */
  countLabel?: string;
  /**
   * The number is part of the name of the group ("Offen 3 Aufgaben"), for sections that are
   * told apart by it. Otherwise it stands next to the heading.
   */
  countInName?: boolean;
  /** A mark that belongs to the name and stands after the number, e.g. "Erledigt-Spalte". */
  mark?: ReactNode;
  /** Controls at the end of the line. */
  end?: ReactNode;
  className?: string;
}

/**
 * The heading of a group in a list or on the board (design guide, "Gestaltung 2", V42): the
 * name in the size of the text, semibold, in the text colour; after it the number of entries
 * in the quiet tone. One look for every group.
 */
export function GroupHead({
  id,
  level = 2,
  children,
  count,
  countLabel,
  countInName = false,
  mark,
  end,
  className,
}: GroupHeadProps) {
  const Heading = level === 2 ? "h2" : "h3";
  const number =
    count === undefined ? null : (
      <span className="text-sm font-normal text-muted-foreground">
        <span aria-hidden="true">{count}</span>
        {countLabel ? <span className="sr-only">{countLabel}</span> : null}
      </span>
    );
  return (
    <div className={cn("flex min-h-11 items-center gap-2", className)}>
      <Heading
        id={id}
        data-group-heading
        className="min-w-0 font-sans font-semibold break-words text-foreground"
      >
        {children}
        {countInName && number ? <> {number}</> : null}
        {mark ? <> {mark}</> : null}
      </Heading>
      {countInName ? null : number}
      {end ? <span className="ml-auto flex shrink-0 items-center gap-2">{end}</span> : null}
    </div>
  );
}
