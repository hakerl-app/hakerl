import { createContext } from "react";

/**
 * The place at the lower edge of the task panel where, on a phone, the field for a new comment
 * stays in sight (V39). Null where there is no panel: a task on a page of its own puts the
 * field into the dock of the page, above the bottom bar.
 */
export const ComposerSlotContext = createContext<HTMLElement | null>(null);
