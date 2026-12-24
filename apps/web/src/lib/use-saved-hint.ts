import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The short "Gespeichert" after a field saved by itself (U1): `flash()` shows it, and it
 * goes away again after a moment.
 */
export function useSavedHint(milliseconds = 2500): { shown: boolean; flash: () => void } {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flash = useCallback(() => {
    setShown(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setShown(false);
    }, milliseconds);
  }, [milliseconds]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  return { shown, flash };
}
