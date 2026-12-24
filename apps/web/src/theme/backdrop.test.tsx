import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { THEME_BACKGROUNDS } from "@hakerl/shared";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Backdrop, Scene } from "./backdrop";
import { ThemeProvider } from "./theme-provider";

const themeCss = readFileSync(resolve(import.meta.dirname, "../styles/theme.css"), "utf8");

describe("the pictures behind the pages (V72)", () => {
  it.each(THEME_BACKGROUNDS.filter((name) => name !== "none"))(
    "%s is decoration in solid steps of the template, never stronger than its tint",
    (background) => {
      const { container } = render(<Scene background={background} />);
      const svg = container.querySelector("svg");
      expect(svg).toHaveAttribute("aria-hidden", "true");
      const shapes = [...container.querySelectorAll("path, circle, rect")];
      expect(shapes.length).toBeGreaterThan(2);
      for (const shape of shapes) {
        const painted = shape.closest("[class*='--scene-']");
        expect(painted).not.toBeNull();
        expect(shape).not.toHaveAttribute("opacity");
        expect(shape).not.toHaveAttribute("fill");
      }
    },
  );

  it("mixes the steps from the page and the tint alone", () => {
    const steps = [...themeCss.matchAll(/--scene-\d: ([^;]+);/g)].map((match) => match[1]);
    expect(steps).toHaveLength(4);
    for (const step of steps) {
      expect(step).toMatch(
        /^(var\(--soft\)|color-mix\(in srgb, var\(--soft\) \d+%, var\(--bg\)\))$/,
      );
    }
  });

  it("shows the stored choice, and nothing for „Ohne Bild“", () => {
    localStorage.setItem("hakerl.background", "leaves");
    const { container, unmount } = render(<Backdrop />, { wrapper: ThemeProvider });
    expect(container.querySelector("[data-backdrop]")).toHaveAttribute("data-backdrop", "leaves");
    unmount();
    localStorage.setItem("hakerl.background", "none");
    const { container: plain } = render(<Backdrop />, { wrapper: ThemeProvider });
    expect(plain).toBeEmptyDOMElement();
  });
});
