import { SEARCH_MIN_LENGTH, type SearchResult } from "@hakerl/shared";
import { useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";
import { VIEWS_KEY } from "@/tasks/queries";

/**
 * Search (G1). The key lies under the views: a task that is checked off or renamed refreshes
 * the hits as well. Nothing is asked for a text that is too short.
 */
export function useSearch(text: string) {
  const query = text.trim();
  return useQuery({
    queryKey: [...VIEWS_KEY, "search", query],
    queryFn: () => api<SearchResult>(`/search?q=${encodeURIComponent(query)}`),
    enabled: query.length >= SEARCH_MIN_LENGTH,
  });
}
