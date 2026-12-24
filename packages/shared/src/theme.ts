import { z } from "zod";

import { DESIGN_TOKENS } from "./design-tokens.generated.js";
import type { Mode } from "./tokens.js";

/** How the user wants light/dark to be chosen. "system" follows the device (J1). */
export const THEME_MODES = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

/** A resolved mode, i.e. what is actually shown. */
export type EffectiveMode = Exclude<ThemeMode, "system">;

/** design/tokens.json uses German keys; code and HTML attributes use the English names. */
export const TOKEN_MODE_KEYS = { light: "hell", dark: "dunkel" } as const satisfies Record<
  EffectiveMode,
  Mode
>;

export interface ThemeTemplate {
  readonly id: string;
  /** German display name from design/tokens.json; the UI may translate it. */
  readonly name: string;
}

/** Colour templates (J2). The list comes from design/tokens.json: a new entry needs no code change. */
export const THEME_TEMPLATES: readonly ThemeTemplate[] = DESIGN_TOKENS.templates.map(
  ({ id, name }) => ({ id, name }),
);

export function isTemplateId(value: unknown): value is string {
  return typeof value === "string" && THEME_TEMPLATES.some((template) => template.id === value);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === "string" && (THEME_MODES as readonly string[]).includes(value);
}

/** The pictures behind the pages (V72), in the order of the choice; "none" is the plain surface. */
export const THEME_BACKGROUNDS = [
  "waves",
  "mountains",
  "leaves",
  "bubbles",
  "network",
  "shapes",
  "none",
] as const;
export type ThemeBackground = (typeof THEME_BACKGROUNDS)[number];

export function isThemeBackground(value: unknown): value is ThemeBackground {
  return typeof value === "string" && (THEME_BACKGROUNDS as readonly string[]).includes(value);
}

/** How soft the picture behind the pages is drawn (V76): the softer, the calmer below a text. */
export const THEME_BLURS = ["none", "soft", "strong"] as const;
export type ThemeBlur = (typeof THEME_BLURS)[number];

export function isThemeBlur(value: unknown): value is ThemeBlur {
  return typeof value === "string" && (THEME_BLURS as readonly string[]).includes(value);
}

export interface ThemePreference {
  readonly template: string;
  readonly mode: ThemeMode;
  readonly background: ThemeBackground;
  readonly blur: ThemeBlur;
}

function modeFromTokens(modus: "system" | Mode): ThemeMode {
  if (modus === "hell") return "light";
  if (modus === "dunkel") return "dark";
  return "system";
}

export const DEFAULT_THEME: ThemePreference = {
  template: DESIGN_TOKENS.standard.template,
  mode: modeFromTokens(DESIGN_TOKENS.standard.modus),
  background: "waves",
  blur: "soft",
};

/** Validates a stored or submitted theme preference. */
export const themePreferenceSchema = z.object({
  template: z.string().refine(isTemplateId, { error: "unknown colour template" }),
  mode: z.enum(THEME_MODES),
  /** Left out, the picture stays as it is. */
  background: z.enum(THEME_BACKGROUNDS).optional(),
  /** Left out, the blur stays as it is. */
  blur: z.enum(THEME_BLURS).optional(),
});
