// @vitest-environment node
import { readFileSync } from "node:fs";

import { DESIGN_TOKENS } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Body of the rule whose selector list ends with the given selector. */
function ruleBody(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

describe("generated tokens.css", () => {
  it("defines every neutral colour for light and dark", () => {
    const body = ruleBody(":root");
    for (const [key, light] of Object.entries(DESIGN_TOKENS.neutral.hell)) {
      const dark = DESIGN_TOKENS.neutral.dunkel[key as keyof typeof DESIGN_TOKENS.neutral.dunkel];
      expect(body).toContain(`--${kebab(key)}: light-dark(${light}, ${dark});`);
    }
  });

  it("defines the accent variables for each of the seven templates in both modes", () => {
    expect(DESIGN_TOKENS.templates).toHaveLength(7);
    for (const template of DESIGN_TOKENS.templates) {
      const body = ruleBody(`[data-template='${template.id}']`);
      for (const [key, light] of Object.entries(template.hell)) {
        const dark = template.dunkel[key as keyof typeof template.dunkel];
        expect(body, template.id).toContain(`--${kebab(key)}: light-dark(${light}, ${dark});`);
      }
    }
  });

  it("lets „Overdrive“ bring its own neutral colours and its glow (J7)", () => {
    const overdrive = DESIGN_TOKENS.templates.find((template) => template.id === "overdrive");
    expect(overdrive?.neutral).toBeDefined();
    const body = ruleBody("[data-template='overdrive']");
    for (const [key, light] of Object.entries(overdrive?.neutral?.hell ?? {})) {
      const dark = overdrive?.neutral?.dunkel[key as keyof typeof DESIGN_TOKENS.neutral.dunkel];
      expect(body, key).toContain(`--${kebab(key)}: light-dark(${light}, ${dark ?? ""});`);
    }
    expect(body).toContain("--glow-a: light-dark(#0891B2, #5CE1E6);");
    // The six others stay on the common neutral colours.
    expect(ruleBody("[data-template='petrol']")).not.toContain("--bg:");
  });

  it("applies the standard template without any attribute", () => {
    expect(css).toContain(`:root,\n[data-template='${DESIGN_TOKENS.standard.template}'] {`);
  });

  it("follows the system by default and lets data-mode force one side", () => {
    expect(ruleBody(":root")).toContain("color-scheme: light dark;");
    expect(ruleBody("[data-mode='light']")).toContain("color-scheme: light;");
    expect(ruleBody("[data-mode='dark']")).toContain("color-scheme: dark;");
  });

  it("defines both colours of every label", () => {
    const body = ruleBody(":root");
    for (const [name, light] of Object.entries(DESIGN_TOKENS.labels.hell)) {
      const dark = DESIGN_TOKENS.labels.dunkel[name];
      expect(body).toContain(`--lb-${name}-bg: light-dark(${light.bg}, ${dark?.bg});`);
      expect(body).toContain(`--lb-${name}-fg: light-dark(${light.fg}, ${dark?.fg});`);
    }
  });
});
