import type { ThemePreference } from "@hakerl/shared";
import { createContext, use } from "react";

export interface ThemeContextValue {
  readonly theme: ThemePreference;
  /** Applies and persists a change immediately. */
  readonly setTheme: (patch: Partial<ThemePreference>) => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Current theme preference and its setter. Must be used below <ThemeProvider>. */
export function useTheme(): ThemeContextValue {
  const value = use(ThemeContext);
  if (!value) {
    throw new Error("useTheme must be used inside <ThemeProvider>");
  }
  return value;
}
