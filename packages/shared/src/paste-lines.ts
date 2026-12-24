import { BULK_MAX } from "./bulk.js";
import { DESCRIPTION_MAX, TASK_TITLE_MAX } from "./tasks.js";

/**
 * Several lines pasted at once become several tasks (B8, plan step 2). These
 * rules decide what a line is; the web app asks before it makes the tasks.
 */

/** At most so many lines become tasks at once: as many as one change of many tasks takes. */
export const PASTE_LINES_MAX = BULK_MAX;

/** A bullet at the start of a line: "-", "*", "•", "–" or "·", then a space. */
const BULLET = /^[-*•–·]\s+/u;
/** A box of a Markdown checklist: "[ ]", "[x]" or "[X]", then a space or the end. */
const CHECKBOX = /^\[[ xX]\](?:\s+|$)/u;
/** A number with a bracket: "1)" or "12)". A number with a point stays: "12.12." is a day. */
const NUMBERED = /^\d{1,3}\)\s+/u;
/** Characters a task never holds: the controls of C0 and C1 apart from the tab (U+0009). */
// eslint-disable-next-line no-control-regex -- exactly these characters are meant
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/gu;

/**
 * The lines of a pasted text that become tasks, in their order: lines split at CR LF, CR or
 * LF; at the start a bullet, a box of a checklist and a number with a bracket go; tabs become
 * spaces, other controls (NUL among them) go, space is folded and trimmed; empty lines go.
 */
export function pastedLines(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r\n|\r|\n/u)) {
    let line = raw.replace(/\t/gu, " ").replace(CONTROL, "").replace(/\s+/gu, " ").trim();
    line = line.replace(BULLET, "").replace(CHECKBOX, "").replace(NUMBERED, "").trim();
    if (line !== "") lines.push(line);
  }
  return lines;
}

/** A text cut to a limit with "…" as its last character, and whether it was cut. */
export interface Fitted {
  readonly text: string;
  readonly cut: boolean;
}

/** Cut before `limit`, at the last space if there is one in the second half, never in a pair. */
function fit(value: string, limit: number): Fitted {
  if (value.length <= limit) return { text: value, cut: false };
  let end = limit - 1;
  const space = value.lastIndexOf(" ", end);
  if (space >= limit / 2) end = space;
  const last = value.charCodeAt(end - 1);
  // The first half of a surrogate pair stays with its second half: both go.
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: `${value.slice(0, end).trimEnd()}…`, cut: true };
}

/** A title of a task (at most 300 characters), cut at a space with "…" where it is longer. */
export function fitTitle(text: string): Fitted {
  return fit(text.trim(), TASK_TITLE_MAX);
}

/** A description of a task (at most DESCRIPTION_MAX characters), cut with "…" where longer. */
export function fitDescription(text: string): Fitted {
  return fit(text, DESCRIPTION_MAX);
}
