/**
 * The colours of the extension (F7) from design/tokens.json: the neutral tones and the
 * template "Stahlblau", light and, where the system asks for it, dark.
 */

type Tones = Record<string, string>;

interface Tokens {
  readonly neutral: { readonly hell: Tones; readonly dunkel: Tones };
  readonly templates: readonly {
    readonly id: string;
    readonly hell: Tones;
    readonly dunkel: Tones;
  }[];
}

const TEMPLATE = "stahlblau";

/** "onAccent" → "on-accent". */
function cssName(name: string): string {
  return `--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

function block(tones: Tones): string {
  return Object.entries(tones)
    .filter(([, value]) => /^#[0-9a-f]{6}$/i.test(value))
    .map(([name, value]) => `  ${cssName(name)}: ${value};`)
    .join("\n");
}

export function tokensCss(input: unknown): string {
  const tokens = input as Tokens;
  const template = tokens.templates.find((entry) => entry.id === TEMPLATE);
  if (!template) throw new Error(`design/tokens.json has no template "${TEMPLATE}"`);
  const light = block({ ...tokens.neutral.hell, ...template.hell });
  const dark = block({ ...tokens.neutral.dunkel, ...template.dunkel });
  return `/* From design/tokens.json, template "${TEMPLATE}". */\n:root {\n${light}\n}\n\n@media (prefers-color-scheme: dark) {\n  :root {\n${dark
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n")}\n  }\n}\n`;
}
