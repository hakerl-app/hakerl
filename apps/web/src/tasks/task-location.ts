import { type Location, matchPath, type Path, useLocation } from "react-router";

/** The page a task was opened from; it stays behind the task panel (U1). */
export type Background = Pick<Path, "pathname" | "search" | "hash">;

/** What a link to a task carries along: the page to keep behind the panel. */
export interface TaskLinkState {
  background: Background;
}

function isBackground(value: unknown): value is Background {
  if (typeof value !== "object" || value === null) return false;
  const { pathname, search, hash } = value as Record<string, unknown>;
  return (
    typeof pathname === "string" &&
    pathname.startsWith("/") &&
    typeof search === "string" &&
    typeof hash === "string"
  );
}

/** The page behind, when the location was reached through a link that carried one. */
function backgroundOf(location: Pick<Location, "state">): Background | null {
  const state: unknown = location.state;
  if (typeof state !== "object" || state === null || !("background" in state)) return null;
  return isBackground(state.background) ? state.background : null;
}

/**
 * Reads a location as "a task in the panel": the address is the one of the task, and the link
 * that led here said which page to keep behind. A task called directly (typed, shared, opened
 * in a new tab) has no page behind and is shown as a page of its own.
 */
export function taskPanelOf(
  location: Pick<Location, "pathname" | "state">,
): { taskId: string; background: Background } | null {
  const taskId = matchPath("/tasks/:taskId", location.pathname)?.params.taskId;
  const background = backgroundOf(location);
  return taskId && background ? { taskId, background } : null;
}

/**
 * What a link to a task has to carry so that the task opens as a panel over the page shown.
 * Inside the panel the page behind stays the same one. On the page of a task itself there is
 * nothing to keep behind: links lead on plainly.
 */
export function useTaskLinkState(): TaskLinkState | undefined {
  const location = useLocation();
  const held = backgroundOf(location);
  if (held) return { background: held };
  if (matchPath("/tasks/:taskId", location.pathname)) return undefined;
  return {
    background: { pathname: location.pathname, search: location.search, hash: location.hash },
  };
}
