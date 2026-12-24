import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

interface ModeColours {
  bg: string;
  side: string;
  surface: string;
  well: string;
  raised: string;
  track: string;
  border: string;
  text: string;
  muted: string;
  danger: string;
}

interface TemplateColours {
  accent: string;
  onAccent: string;
  soft: string;
  softText: string;
}

interface LabelColours {
  bg: string;
  fg: string;
}

interface Tokens {
  neutral: { hell: ModeColours; dunkel: ModeColours };
  labels: { hell: Record<string, LabelColours>; dunkel: Record<string, LabelColours> };
  templates: {
    id: string;
    name: string;
    hell: TemplateColours;
    dunkel: TemplateColours;
    /** Own neutral colours of a template (J7, "Overdrive"). */
    neutral?: { hell: ModeColours; dunkel: ModeColours };
  }[];
}

/** design/tokens.json is the source of truth; the tests compare the rendered page against it. */
const tokens = JSON.parse(readFileSync(join(here, "../../design/tokens.json"), "utf8")) as Tokens;

export type Mode = "light" | "dark";
const TOKEN_KEY = { light: "hell", dark: "dunkel" } as const;

export interface Combination {
  template: string;
  name: string;
  mode: Mode;
}

/** All combinations of colour template and mode: seven templates, fourteen combinations. */
export const COMBINATIONS: Combination[] = tokens.templates.flatMap(({ id, name }) =>
  (["light", "dark"] as const).map((mode) => ({ template: id, name, mode })),
);

/** Formats "#RRGGBB" the way getComputedStyle() reports opaque colours. */
function rgb(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${value >> 16}, ${(value >> 8) & 0xff}, ${value & 0xff})`;
}

export type ExpectedColours = Record<keyof ModeColours | keyof TemplateColours, string>;

export function expectedColours(template: string, mode: Mode): ExpectedColours {
  const entry = tokens.templates.find((candidate) => candidate.id === template);
  if (!entry) throw new Error(`Unknown template ${template}`);
  // A template with its own neutral colours stands on them (J7).
  const neutral = entry.neutral?.[TOKEN_KEY[mode]] ?? tokens.neutral[TOKEN_KEY[mode]];
  const merged = { ...neutral, ...entry[TOKEN_KEY[mode]] };
  return Object.fromEntries(
    Object.entries(merged).map(([key, hex]) => [key, rgb(hex)]),
  ) as ExpectedColours;
}

/**
 * The colour pair of a label, e.g. expectedLabelColours("violett", "dark"). A chip is neutral
 * (V29): `fg` is the colour of its dot; `bg` is the soft area of the pair.
 */
export function expectedLabelColours(color: string, mode: Mode): LabelColours {
  const entry = tokens.labels[TOKEN_KEY[mode]][color];
  if (!entry) throw new Error(`Unknown label colour ${color}`);
  return { bg: rgb(entry.bg), fg: rgb(entry.fg) };
}
