import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";

import { useMarkNotifications } from "./queries";

/** What a link in the bell carries along: the notification it stands for. */
export interface FollowedState {
  notification: string;
}

/** The parameter a link in an e-mail or a push message carries (D4, D5). */
const PARAM = "notification";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The notification a location was reached through, if it was reached from the bell. */
function followedOf(state: unknown): string | null {
  if (typeof state !== "object" || state === null || !("notification" in state)) return null;
  return typeof state.notification === "string" ? state.notification : null;
}

/**
 * Marks a notification as read once the user has arrived where it leads (D3). Arriving
 * counts, not the click. Has to be used where the real address is known, outside the page
 * that is drawn behind a task. A link from outside the app (an e-mail, a push message) names
 * it in the address as `?notification=<id>`; the parameter is taken out of the address again.
 */
export function useReadFollowedNotification(): void {
  const location = useLocation();
  const navigate = useNavigate();
  const fromLink = new URLSearchParams(location.search).get(PARAM);
  const linked = fromLink !== null && UUID.test(fromLink) ? fromLink : null;
  const id = followedOf(location.state) ?? linked;
  const { key, pathname, search, hash } = location;
  const state: unknown = location.state;
  const { mutate } = useMarkNotifications().read;
  useEffect(() => {
    if (id !== null) mutate(id);
  }, [id, key, mutate]);
  useEffect(() => {
    if (fromLink === null) return;
    const rest = new URLSearchParams(search);
    rest.delete(PARAM);
    const query = rest.toString();
    void navigate({ pathname, search: query ? `?${query}` : "", hash }, { replace: true, state });
  }, [fromLink, pathname, search, hash, state, navigate]);
}
