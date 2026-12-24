import { dateInZone } from "@hakerl/shared";
import { use } from "react";

import { UserContext } from "@/auth/user-context";

/**
 * Today as a calendar date, in the time zone of the signed-in user. Without a user (the pages
 * of the sign-in) the zone of the browser counts.
 */
export function useToday(): string {
  const user = use(UserContext);
  const zone = user?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return dateInZone(new Date(), zone);
}
