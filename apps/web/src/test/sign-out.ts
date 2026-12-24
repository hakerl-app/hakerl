import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/**
 * Signs out the way a person does. In the app the name in the sidebar opens the menu of the
 * user, and "Abmelden" is its last entry (V57). Pages outside the app (a new password, the
 * second factor) have a button "Abmelden" of their own.
 */
export async function signOut(user: UserEvent): Promise<void> {
  const nav = screen.queryByRole("navigation", { name: "Hauptmenü" });
  if (!nav) {
    await user.click(screen.getByRole("button", { name: "Abmelden" }));
    return;
  }
  await user.click(within(nav).getByRole("button", { name: /^Menü von / }));
  await user.click(await screen.findByRole("menuitem", { name: "Abmelden" }));
}
