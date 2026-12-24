import { type ReactNode, use } from "react";
import { createPortal } from "react-dom";

import { HeaderSlotContext } from "./header-slot";

/**
 * Shows the controls of a page in the header, between the title and the search (U11). In the
 * tab order they come after the title and before the search, like on the screen.
 */
export function HeaderActions({ children }: { children: ReactNode }) {
  const slot = use(HeaderSlotContext);
  return slot ? createPortal(children, slot) : null;
}
