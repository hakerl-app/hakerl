import { type ReactNode, use } from "react";
import { createPortal } from "react-dom";

import { useIsPhone } from "@/lib/use-is-phone";

import { DockSlotContext } from "./dock-slot";

/**
 * On a phone, shows the line for something new at the bottom of the screen, right above the
 * bottom bar (V37): where the thumb is. In a wide window it shows nothing; the page has the
 * line at its top there. In the tab order it comes after the content, like on the screen.
 */
export function Dock({ children }: { children: ReactNode }) {
  const slot = use(DockSlotContext);
  const phone = useIsPhone();
  return phone && slot ? createPortal(children, slot) : null;
}
