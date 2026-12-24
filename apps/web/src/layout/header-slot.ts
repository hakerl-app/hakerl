import { createContext } from "react";

/**
 * The place in the header for the controls of the page that is shown: view switch, filter and
 * the menu of a project (design guide "Kopfzeile"). Null until the header is on the page.
 */
export const HeaderSlotContext = createContext<HTMLElement | null>(null);
