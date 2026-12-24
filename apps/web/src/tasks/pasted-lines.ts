import { pastedLines } from "@hakerl/shared";
import type { ClipboardEvent } from "react";

/** The field as it was when lines were pasted into it: its text and where the cursor stood. */
export interface PasteAt {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

/**
 * Several lines pasted into a line for something new (B8, plan step 2): with
 * two lines or more the paste is taken over and the lines go to `onLines`, which asks before it
 * makes tasks. A single line is pasted by the browser as always.
 */
export function pasteLinesHandler(
  onLines: (lines: string[], at: PasteAt) => void,
): (event: ClipboardEvent<HTMLElement>) => void {
  return (event) => {
    const lines = pastedLines(event.clipboardData.getData("text/plain"));
    if (lines.length < 2) return;
    event.preventDefault();
    const field = event.currentTarget;
    const value = field instanceof HTMLInputElement ? field.value : "";
    const start = field instanceof HTMLInputElement ? (field.selectionStart ?? value.length) : 0;
    const end = field instanceof HTMLInputElement ? (field.selectionEnd ?? start) : 0;
    onLines(lines, { value, start, end });
  };
}
