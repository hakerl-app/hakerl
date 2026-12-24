import { createContext, use } from "react";

/** What just happened, in one sentence, and the way back (G5, V52). */
export interface UndoOffer {
  text: string;
  /** Puts the state on the server back; rejects when the server refuses. */
  undo: () => Promise<unknown>;
  /**
   * What the offer is about, e.g. "done:<task>". The opposite action on the same thing takes
   * the offer (useTakeUndo): unticking a task that was just ticked goes the way back.
   */
  key?: string;
}

/** A notice on the page: its offer, and a number that tells two offers apart. */
export interface ShownOffer extends UndoOffer {
  id: number;
}

/**
 * Offers "Rückgängig" for what was just done (V52): a notice at the bottom in the middle. It
 * takes the place of a question beforehand. A new offer replaces the one before.
 */
export const UndoContext = createContext<{
  offer: (offer: UndoOffer) => void;
  /** Takes the offer that stands, if it is about this key: the notice goes. */
  take: (key: string) => UndoOffer | null;
}>({ offer: () => undefined, take: () => null });

export function useOfferUndo(): (offer: UndoOffer) => void {
  return use(UndoContext).offer;
}

export function useTakeUndo(): (key: string) => UndoOffer | null {
  return use(UndoContext).take;
}

/** How long the notice stays when nobody points at it or works in it. */
export const UNDO_TIME = 5000;
