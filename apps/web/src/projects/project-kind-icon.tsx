import type { ProjectInfo } from "@hakerl/shared";
import { ListTodoIcon, SquareKanbanIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The sign of a project or a list (B5) in the colour of the project (C15, design guide
 * "Projektfarbe"). Without a colour it keeps the colour `className` gives it. The name of the
 * project always stands next to it: the colour is never the only sign.
 */
export function ProjectKindIcon({
  project,
  className,
}: {
  project: Pick<ProjectInfo, "kind" | "color">;
  className?: string;
}) {
  const Icon = project.kind === "LIST" ? ListTodoIcon : SquareKanbanIcon;
  return (
    <Icon
      aria-hidden="true"
      data-project-color={project.color ?? undefined}
      className={cn(
        "shrink-0",
        className,
        project.color ? `text-label-${project.color}-foreground` : null,
      )}
    />
  );
}
