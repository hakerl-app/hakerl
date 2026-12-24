import { createContext } from "react";

/**
 * The place above the bottom bar of a phone where a page puts its line for something new
 * (V37). Null until the shell has drawn it.
 */
export const DockSlotContext = createContext<HTMLElement | null>(null);
