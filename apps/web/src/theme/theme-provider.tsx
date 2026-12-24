import type { ThemePreference } from "@hakerl/shared";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";

import { syncBarColour } from "./bar-colour";
import { applyTheme, readStoredTheme, storeTheme, THEME_STORAGE_KEYS } from "./theme";
import { ThemeContext, type ThemeContextValue } from "./theme-context";

const STORAGE_KEYS: readonly string[] = Object.values(THEME_STORAGE_KEYS);

/**
 * Holds the theme preference (J1, J2). In Phase 0 it lives in localStorage; when accounts arrive
 * the same interface is fed from the user's settings on the server.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>(() => readStoredTheme());

  // Keep <html> in sync (the boot script already set the attributes before the first paint).
  useEffect(() => {
    applyTheme(theme);
    syncBarColour();
  }, [theme]);

  // The device changes between light and dark: the system bars go with the page.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", syncBarColour);
    return () => {
      dark.removeEventListener("change", syncBarColour);
    };
  }, []);

  // Follow changes made in another tab or window.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || STORAGE_KEYS.includes(event.key)) {
        setThemeState(readStoredTheme());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setTheme = useCallback(
    (patch: Partial<ThemePreference>) => {
      const next = { ...theme, ...patch };
      storeTheme(next);
      setThemeState(next);
    },
    [theme],
  );

  const value = useMemo<ThemeContextValue>(() => ({ theme, setTheme }), [theme, setTheme]);

  return <ThemeContext value={value}>{children}</ThemeContext>;
}
