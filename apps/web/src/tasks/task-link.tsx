import { Link, type LinkProps } from "react-router";

import { useTaskLinkState } from "./task-location";

type TaskLinkProps = Omit<LinkProps, "to" | "state"> & {
  taskId: string;
  /** More to carry along, next to the page behind the panel. */
  extraState?: object;
};

/**
 * A link to a task. From a board, a list, a view or the search it opens the task as a panel
 * over that page (U1): the address becomes the one of the task, the page stays behind.
 */
export function TaskLink({ taskId, extraState, onKeyDown, ...props }: TaskLinkProps) {
  const state = useTaskLinkState();
  return (
    <Link
      to={`/tasks/${taskId}`}
      state={extraState ? { ...state, ...extraState } : state}
      {...props}
      // Enter opens a link; the space bar opens the card in focus as well (V51).
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || event.key !== " ") return;
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        event.currentTarget.click();
      }}
    />
  );
}
