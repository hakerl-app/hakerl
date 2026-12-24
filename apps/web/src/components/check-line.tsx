import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * One result of "Verbindung prüfen" (I12): an icon and the words, so that the colour is never
 * the only sign. A result that is not in order says what to do.
 */
export function CheckLine({ ok, children }: { ok: boolean; children: ReactNode }) {
  const Icon = ok ? CircleCheckIcon : TriangleAlertIcon;
  return (
    <span className="flex items-start gap-2 text-sm">
      <Icon
        aria-hidden="true"
        className={`mt-0.5 size-4 shrink-0 ${ok ? "text-primary" : "text-destructive"}`}
      />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}
