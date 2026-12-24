import i18n from "@/i18n";

/** Translation keys of the label colours in design/tokens.json. */
const COLOR_KEYS = {
  blau: "tasks.labels.colors.blau",
  gruen: "tasks.labels.colors.gruen",
  bernstein: "tasks.labels.colors.bernstein",
  rot: "tasks.labels.colors.rot",
  violett: "tasks.labels.colors.violett",
} as const;

function isKnownColor(color: string): color is keyof typeof COLOR_KEYS {
  return Object.hasOwn(COLOR_KEYS, color);
}

/** Display name of a token label colour; a colour without a translation shows its key. */
export function colorName(color: string): string {
  return isKnownColor(color) ? i18n.t(COLOR_KEYS[color]) : color;
}
