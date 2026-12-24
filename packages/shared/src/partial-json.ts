/**
 * Reads a JSON document that is still being written: the text so far, cut off anywhere, as
 * the value it holds up to now. For answers that arrive piece by piece and are shown while
 * they grow (spec 6.1).
 *
 * A string that is cut off counts up to where it stands; a key without its value, a half
 * word like "tru" or a comma at the end are left out. Returns undefined while the text holds
 * nothing readable yet, and for text that is no JSON at all.
 *
 * Example: `{"titel": "Router tau` gives `{ titel: "Router tau" }`.
 */
export function partialJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Not complete yet: read on below.
  }
  // The brackets that are open at the end, and the places the text can be cut back to: right
  // after an opening bracket, and right before a comma, each with the brackets open there.
  const open: string[] = [];
  const cuts: { at: number; closers: string }[] = [];
  let inString = false;
  let escaped = false;
  // Where an escape began that has not ended yet ("\" or "\u12"), or -1; and how many of
  // the four digits of a "\u" escape are still to come.
  let halfEscape = -1;
  let digitsLeft = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (inString) {
      if (digitsLeft > 0) {
        digitsLeft -= 1;
        if (digitsLeft === 0) halfEscape = -1;
      } else if (escaped) {
        escaped = false;
        if (char === "u") digitsLeft = 4;
        else halfEscape = -1;
      } else if (char === "\\") {
        escaped = true;
        halfEscape = index;
      } else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{" || char === "[") {
      open.push(char === "{" ? "}" : "]");
      cuts.push({ at: index + 1, closers: open.toReversed().join("") });
    } else if (char === "}" || char === "]") open.pop();
    else if (char === ",") cuts.push({ at: index, closers: open.toReversed().join("") });
  }

  // First the text as it stands, with an open string closed. A string must not end in the
  // middle of an escape: a half one is left out, a finished one ("\\" is a backslash) stays.
  const whole = inString ? `${halfEscape >= 0 ? text.slice(0, halfEscape) : text}"` : text;
  const tries = [`${whole}${open.toReversed().join("")}`];
  // Then cut back, step by step, to where the last complete part ends.
  for (const cut of cuts.toReversed().slice(0, 4)) {
    tries.push(`${text.slice(0, cut.at)}${cut.closers}`);
  }
  for (const candidate of tries) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next, shorter reading.
    }
  }
  return undefined;
}
