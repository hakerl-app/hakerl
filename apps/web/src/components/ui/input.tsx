import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Text field (design guide, "Gestaltung 2"): as high as every control, radius 8px. The look
 * itself is the utility "field" in styles/index.css, shared with textarea and select.
 */
function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn("field w-full", className)} {...props} />;
}

/** A field of several lines. */
function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn("field field-area w-full", className)} {...props} />;
}

export { Input, Textarea };
