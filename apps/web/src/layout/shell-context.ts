import { createContext, use } from "react";

/**
 * Puts a message on the page that stays until it is closed. Only for what went wrong, e.g.
 * when the place that would have said so is gone: a field that saves by itself while its view
 * is closed. Never for a success or a confirmation: that is the short notice at the bottom
 * (useOfferUndo, design guide "Hinweis", V58), which goes by itself.
 */
export const NoticesContext = createContext<(text: string) => void>(() => undefined);

/**
 * The message of the app that stays until it is closed: only for errors. A success or a
 * confirmation never goes here; it is the short notice with "Rückgängig" (useOfferUndo), which
 * goes by itself (V58).
 */
export function useNotify(): (text: string) => void {
  return use(NoticesContext);
}

/**
 * The name for the browser tab while a task is open in the panel; null without a panel. The
 * header is the only place that writes the title of the tab.
 */
export const PanelTitleContext = createContext<string | null>(null);

/**
 * The key of the step of the history the address is at. The layout cannot ask the router for
 * it: behind an open task it is drawn for the page behind, which has no step of its own.
 */
export const HistoryStepContext = createContext("default");

/**
 * Opens the quick entry "Neue Aufgabe" from anywhere on a page, e.g. from an empty view. When
 * it closes, the focus returns to the control that asked for it.
 */
export const QuickAddContext = createContext<() => void>(() => undefined);

export function useOpenQuickAdd(): () => void {
  return use(QuickAddContext);
}

/** What "Aufgaben aus Text oder Bild" opens with (K12, K13). */
export interface CaptureOptions {
  /** A picture that was pasted on the page. */
  image?: File;
  /** The target chosen before, e.g. in "Neue Aufgabe"; else the page decides. */
  projectId?: string | null;
}

/**
 * Opens "Aufgaben aus Text oder Bild" from anywhere (K12, K13). When it closes, the focus
 * returns to the control that asked for it.
 */
export const CaptureContext = createContext<(options?: CaptureOptions) => void>(() => undefined);

export function useOpenCapture(): (options?: CaptureOptions) => void {
  return use(CaptureContext);
}

/**
 * Opens the command search (V51) from anywhere, optionally with a text in its field, e.g. the
 * text of the search page.
 */
export const CommandPaletteContext = createContext<(text?: string) => void>(() => undefined);

export function useOpenCommandPalette(): (text?: string) => void {
  return use(CommandPaletteContext);
}
