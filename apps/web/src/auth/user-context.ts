import type { CurrentUser } from "@hakerl/shared";
import { createContext, use } from "react";

/** The signed-in user for everything below <RequireAuth>. */
export const UserContext = createContext<CurrentUser | null>(null);

/** The signed-in user. Only for components below <RequireAuth>. */
export function useUser(): CurrentUser {
  const user = use(UserContext);
  if (!user) {
    throw new Error("useUser must be used below <RequireAuth>");
  }
  return user;
}
