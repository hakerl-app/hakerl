import { createContext } from "react";

import type { Merging } from "./use-lane-drag";

/**
 * The two cards that are about to merge while a card rests on another (K14): both glow, and
 * the one below says so in words.
 */
export const MergeGlowContext = createContext<Merging | null>(null);
