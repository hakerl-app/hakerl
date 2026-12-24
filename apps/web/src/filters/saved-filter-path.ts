import type { SavedFilterInfo } from "@hakerl/shared";

import { FILTER_KEYS, withChoice, withFieldCondition } from "@/board/filters";
import { withView } from "@/board/project-view";

/**
 * Where a saved filter opens (B7): a filter of one project opens that project with its
 * filter, grouping and look in the address, like a link passed on; a filter over all projects
 * has a page of its own.
 */
export function savedFilterPath(saved: SavedFilterInfo): string {
  if (saved.projectId === null) return `/filters/${saved.id}`;
  let params = new URLSearchParams();
  for (const key of FILTER_KEYS) params = withChoice(params, key, saved.filter[key]);
  // Conditions on own fields of the project (A15).
  for (const [id, condition] of Object.entries(saved.filter.fields ?? {})) {
    params = withFieldCondition(params, id, condition);
  }
  params = withChoice(params, "group", saved.grouping);
  if (saved.view !== null) params = withView(params, saved.view);
  const query = params.toString();
  return `/projects/${saved.projectId}${query ? `?${query}` : ""}`;
}

/**
 * Whether the page shown is this address of a saved filter: the same path and the same
 * parameters, in whatever order they stand.
 */
export function showsSavedFilter(path: string, pathname: string, search: string): boolean {
  const [wantedPath, wantedQuery = ""] = path.split("?");
  if (wantedPath !== pathname) return false;
  const sorted = (query: string) => {
    const params = new URLSearchParams(query);
    params.sort();
    return params.toString();
  };
  return sorted(wantedQuery) === sorted(search);
}
