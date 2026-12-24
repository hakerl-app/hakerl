import type { Page } from "@playwright/test";

import { expect } from "./fixtures.js";

// V53: the style inventory, shared by tests/style-inventory.spec.ts (every page with the AI
// off) and tests/ai-settings.spec.ts (the surfaces of the AI and of Phase 8c, with the AI on).
// See the first of them for what is measured.

export interface Found {
  kind: "button" | "field" | "heading";
  /** The height the eye sees, for buttons (V3). */
  height?: number;
  look: string;
  where: string;
  text: string;
}

export interface Inventory {
  found: Found[];
  fonts: string[];
  radii: { radius: string; where: string; text: string }[];
  browserChoices: string[];
  /** Names cut with "…" though they would fit their row (V60). */
  cutNames: string[];
}

/** What one state of a page shows: read in the browser. */
export function collect(page: Page, where: string): Promise<Inventory> {
  return page.evaluate((place) => {
    // Colours by the name of their token, so that a look reads the same in every template.
    const root = getComputedStyle(document.documentElement);
    const probe = document.createElement("div");
    document.body.append(probe);
    const tokens = new Map<string, string>();
    // The first name of a colour wins: white is the surface, not the text on the accent.
    for (const name of [
      "bg",
      "surface",
      "text",
      "muted",
      "accent",
      "well",
      "track",
      "border",
      "side",
      "raised",
      "soft",
      "soft-text",
      "danger",
      "on-accent",
    ]) {
      if (!root.getPropertyValue(`--${name}`)) continue;
      probe.style.color = `var(--${name})`;
      const value = getComputedStyle(probe).color;
      if (!tokens.has(value)) tokens.set(value, name);
    }
    probe.remove();
    const colour = (value: string) =>
      value === "rgba(0, 0, 0, 0)" || value === "transparent"
        ? "none"
        : (tokens.get(value) ?? value);

    const shown = (element: Element): element is HTMLElement => {
      if (!(element instanceof HTMLElement)) return false;
      const box = element.getBoundingClientRect();
      // Text for screen readers only is 1 px small.
      if (box.width < 2 || box.height < 2) return false;
      const style = getComputedStyle(element);
      return style.visibility !== "hidden" && Number(style.opacity) > 0.01;
    };
    const textOf = (element: HTMLElement) =>
      (element.getAttribute("aria-label") ?? (element.textContent.trim() || element.tagName))
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);
    const ring = (style: CSSStyleDeclaration) => {
      // A ring of 0 px is none.
      const match = /(rgba?\([^)]+\)) 0px 0px 0px (?!0px)[\d.]+px inset/.exec(style.boxShadow);
      const border =
        Number.parseFloat(style.borderTopWidth) > 0 ? colour(style.borderTopColor) : null;
      return match ? colour(match[1] ?? "") : (border ?? "none");
    };
    /** The height the eye sees: a transparent border only widens the area to hit (fields). */
    const seen = (element: HTMLElement, style: CSSStyleDeclaration) => {
      const box = element.getBoundingClientRect().height;
      const clear = colour(style.borderTopColor) === "none";
      return Math.round(
        clear
          ? box -
              Number.parseFloat(style.borderTopWidth) -
              Number.parseFloat(style.borderBottomWidth)
          : box,
      );
    };
    /** A state of a look, not a look of its own: open, pressed, or with the focus. */
    const inState = (element: HTMLElement) =>
      element === document.activeElement ||
      element.getAttribute("aria-expanded") === "true" ||
      element.getAttribute("aria-pressed") === "true" ||
      element.getAttribute("data-state") === "open";
    const radius = (style: CSSStyleDeclaration, height: number) => {
      const value = Number.parseFloat(style.borderTopLeftRadius);
      return value >= height / 2 - 0.5 && value > 0 ? "round" : String(Math.round(value));
    };

    const found: {
      kind: "button" | "field" | "heading";
      height?: number;
      look: string;
      where: string;
      text: string;
    }[] = [];
    // Buttons, without navigation and the rows of menus and lists (the measurement did the
    // same). Rows that are text with a frame on hover are buttons as well.
    const buttons = document.querySelectorAll('button, [role="button"], a[data-slot="button"]');
    for (const element of buttons) {
      if (!shown(element)) continue;
      if (
        element.closest(
          'nav, [role="menu"], [role="listbox"], [role="tablist"], [role="radiogroup"], [data-sonner-toaster]',
        )
      ) {
        continue;
      }
      const role = element.getAttribute("role");
      if (role && !["button"].includes(role)) continue;
      if (inState(element)) continue;
      const style = getComputedStyle(element);
      const height = seen(element, style);
      // A symbol alone has no font to compare.
      const words =
        element.textContent.trim() !== "" && !element.querySelector(".sr-only:only-child");
      found.push({
        kind: "button",
        // A handle to drag a row is as high as its row.
        height: element.hasAttribute("aria-roledescription") ? 36 : height,
        look: [
          `r${radius(style, height)}`,
          words ? `${style.fontSize}/${style.fontWeight}` : "symbol",
          `fill:${colour(style.backgroundColor)}`,
          `text:${colour(style.color)}`,
          `ring:${ring(style)}`,
        ].join(" "),
        where: place,
        text: textOf(element),
      });
    }
    // Fields: what is typed into, and the choices that look like a field.
    const fields = document.querySelectorAll(
      'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="file"]), textarea, select, [role="combobox"]',
    );
    for (const element of fields) {
      if (!shown(element) || inState(element)) continue;
      const style = getComputedStyle(element);
      const height = seen(element, style);
      found.push({
        kind: "field",
        look: [
          `r${radius(style, height)}`,
          style.fontSize,
          `fill:${colour(style.backgroundColor)}`,
          `ring:${ring(style)}`,
        ].join(" "),
        where: place,
        text: textOf(element),
      });
    }
    // Headings and labels.
    for (const element of document.querySelectorAll(
      'h1, h2, h3, h4, h5, h6, [role="heading"], label, legend, .field-label',
    )) {
      if (!shown(element)) continue;
      // A label that holds a box or a switch is the text next to it: body text.
      if (element.tagName === "LABEL" && element.querySelector("input, button")) continue;
      // A label of a box or a switch is the text of its row.
      const control = element instanceof HTMLLabelElement ? element.control : null;
      if (
        control &&
        ((control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type)) ||
          control.getAttribute("role") === "switch")
      ) {
        continue;
      }
      const style = getComputedStyle(element);
      found.push({
        kind: "heading",
        look: [
          element.tagName.toLowerCase().startsWith("h") ? "heading" : "label",
          `${style.fontSize}/${style.fontWeight}`,
          `text:${colour(style.color)}`,
          style.textTransform === "none" ? "" : style.textTransform,
          style.letterSpacing === "normal" ? "" : `ls:${style.letterSpacing}`,
        ]
          .filter(Boolean)
          .join(" "),
        where: place,
        text: textOf(element),
      });
    }

    // Every font size of text in sight, and every corner of something with a fill or frame.
    const fonts = new Set<string>();
    const radii: { radius: string; where: string; text: string }[] = [];
    for (const element of document.body.querySelectorAll("*")) {
      if (!shown(element)) continue;
      const style = getComputedStyle(element);
      const hasText = [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
      // The page title is a level of its own (design guide, "Seitentitel").
      if (hasText && !element.closest("h1")) fonts.add(`${style.fontSize} ${textOf(element)}`);
      const visible =
        colour(style.backgroundColor) !== "none" ||
        style.boxShadow !== "none" ||
        Number.parseFloat(style.borderTopWidth) > 0;
      const value = Number.parseFloat(style.borderTopLeftRadius);
      if (!visible || value === 0) continue;
      const height = element.getBoundingClientRect().height;
      radii.push({
        radius: radius(style, height),
        where: place,
        text: `${element.tagName.toLowerCase()}${element.getAttribute("role") ? `[${element.getAttribute("role") ?? ""}]` : ""} ${textOf(element)}`,
      });
    }

    // Choice fields, boxes and round buttons of the browser itself.
    const browserChoices: string[] = [];
    for (const element of document.querySelectorAll(
      'select, input[type="checkbox"], input[type="radio"]',
    )) {
      if (shown(element)) browserChoices.push(`${place}: ${textOf(element)}`);
    }
    // Names that are changed in their row (InlineName, V60): cut only when they do not fit.
    // A name cut although it needs less than half of its row would have fitted.
    const cutNames: string[] = [];
    for (const name of document.querySelectorAll<HTMLElement>("[data-inline-name]")) {
      if (!shown(name) || name.scrollWidth <= name.clientWidth) continue;
      const row = name.closest("li") ?? name.parentElement;
      if (row && name.scrollWidth < row.clientWidth / 2) {
        cutNames.push(`${place}: „${name.textContent}“`);
      }
    }
    return { found, fonts: [...fonts], radii, browserChoices, cutNames };
  }, where);
}

/**
 * Compares what was collected with the looks of the building blocks, and counts.
 *
 * @param fontSizes the sizes of the type scale that may appear; without it, at most seven
 *   sizes, as the measurement counted
 */
export function checkInventory(all: readonly Inventory[], fontSizes?: readonly string[]): void {
  const looks = all.flatMap((state) => state.found);
  const byLook = new Map<string, Found[]>();
  for (const found of looks) {
    const key = `${found.kind}: ${found.look}`;
    byLook.set(key, [...(byLook.get(key) ?? []), found]);
  }
  const fontSamples = new Map<string, string>();
  for (const sample of all.flatMap((state) => state.fonts)) {
    const [size = "", ...text] = sample.split(" ");
    if (!fontSamples.has(size)) fontSamples.set(size, text.join(" "));
  }
  const fonts = [...fontSamples.keys()].sort();
  const corners = all.flatMap((state) => state.radii);
  if (process.env["STYLE_INVENTORY"] === "list") {
    const radii = new Map<string, Set<string>>();
    for (const corner of corners) {
      radii.set(
        corner.radius,
        (radii.get(corner.radius) ?? new Set()).add(corner.text.split(" ")[0] ?? ""),
      );
    }
    console.log(
      [
        ...[...byLook.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(
            ([look, where]) =>
              `${look}  ×${String(where.length)}  e.g. ${where
                .slice(0, 3)
                .map((entry) => `${entry.where} „${entry.text}“`)
                .join("; ")}`,
          ),
        `fonts: ${[...fontSamples.entries()].map(([size, text]) => `${size} („${text}“)`).join(", ")}`,
        ...[...radii.entries()].map(
          ([value, kinds]) => `radius ${value}: ${[...kinds].join(", ")}`,
        ),
      ].join("\n"),
    );
  }

  // 0. No name is cut that would fit its row (V60).
  expect(
    all.flatMap((state) => state.cutNames),
    "names cut with room to spare",
  ).toEqual([]);

  // 1. Every look belongs to a building block.
  const unknown = [...byLook.entries()]
    .filter(([key]) => !(key in ALLOWED))
    .map(
      ([key, where]) =>
        `${key} – ${where
          .slice(0, 3)
          .map((entry) => `${entry.where}: „${entry.text}“`)
          .join("; ")}`,
    );
  expect(unknown, "looks of no building block").toEqual([]);

  // 2. The target values of the measurement (findings, "Messung").
  const counted = (kind: Found["kind"]) =>
    [...byLook.keys()].filter((key) => key.startsWith(`${kind}:`) && !ALLOWED[key]?.uncounted)
      .length;
  expect(counted("button"), "looks of buttons").toBeLessThanOrEqual(8);
  // Switched off, a button has one look (V1).
  expect(
    [...byLook.keys()].filter(
      (key) =>
        key.startsWith("button:") &&
        key.includes("text:muted") &&
        key.includes("fill:well") &&
        !key.includes("/400"),
    ),
    "looks of switched-off buttons",
  ).toHaveLength(1);
  // Every button is 36 px high at 1440 px (V3); rows and names that read as text are no buttons.
  expect(
    looks
      .filter((found) => found.kind === "button" && !ALLOWED[`button: ${found.look}`]?.uncounted)
      .filter((found) => found.height !== 36)
      .map((found) => `${found.where}: „${found.text}“ ${String(found.height)} px`),
  ).toEqual([]);
  // Buttons with words have 14 px (V48).
  expect(
    [...byLook.keys()].filter(
      (key) =>
        key.startsWith("button:") &&
        /\d+px\//.test(key) &&
        !key.includes(" 14px/") &&
        !ALLOWED[key]?.uncounted &&
        !key.includes("rround"),
    ),
  ).toEqual([]);
  expect(counted("field"), "looks of fields").toBeLessThanOrEqual(5);
  expect(counted("heading"), "looks of headings and labels").toBeLessThanOrEqual(6);
  if (fontSizes) {
    expect(
      fonts.filter((size) => !fontSizes.includes(size)),
      "font sizes outside the type scale",
    ).toEqual([]);
  } else {
    expect(fonts.length, `font sizes: ${fonts.join(", ")}`).toBeLessThanOrEqual(7);
  }
  // Corners: 8, 12, 16 px and round. 6 px only for the chosen part of a switch of views and
  // for small marks in the text (design guide, "Radius").
  const corner = corners.filter(
    (entry) =>
      !["8", "12", "16", "round"].includes(entry.radius) &&
      !(entry.radius === "6" && /^(kbd|mark|span|label)\b/.test(entry.text)),
  );
  expect(corner.map((entry) => `${entry.radius} px: ${entry.where} „${entry.text}“`)).toEqual([]);
  expect(
    all.flatMap((state) => state.browserChoices),
    "choices of the browser",
  ).toEqual([]);
}

/**
 * The looks the building blocks allow (design guide, "Gestaltung 2"), as the inventory reads
 * them: corner, font (a symbol alone has none), fill, text and line by the name of their
 * colour token. Heights are no part of a look: 36 px with a fine pointer, 44 px with a coarse
 * one and on the sign-in pages, measured by the tests of V3. "uncounted" marks what the
 * measurement did not count either: rows and names that read as text, the title of the page.
 */
export const ALLOWED: Record<string, { block: string; uncounted?: true }> = {
  "button: r8 14px/600 fill:accent text:bg ring:none": { block: "Hauptschaltfläche" },
  "button: r8 14px/500 fill:bg text:text ring:border": { block: "Zweite Schaltfläche" },
  "button: r8 14px/500 fill:none text:muted ring:none": { block: "Stille Schaltfläche" },
  "button: r8 14px/500 fill:none text:soft-text ring:none": {
    block: "Stille Schaltfläche in der Akzentfarbe",
  },
  "button: r8 14px/600 fill:soft text:soft-text ring:none": {
    block: "Knopf „KI“ in der Aufgabe (V69)",
    uncounted: true,
  },
  "button: r8 14px/500 fill:none text:danger ring:none": {
    block: "Stille Schaltfläche in der Farbe der Gefahr",
  },
  "button: r8 14px/600 fill:danger text:bg ring:none": { block: "Gefährliche Handlung" },
  // Switched off is a state every kind shares (V1), no kind of its own: it is not counted
  // among the eight kinds, and a check of its own wants exactly one look for it.
  "button: r8 14px/500 fill:well text:muted ring:none": { block: "Gesperrt (V1)", uncounted: true },
  "button: r8 symbol fill:none text:muted ring:none": { block: "Symbolknopf" },
  "button: rround 13px/500 fill:none text:muted ring:border": {
    block: "Knopf für eine leere Angabe",
  },
  "button: r8 14px/400 fill:well text:muted ring:none": { block: "Suche der Kopfzeile" },
  // A filter that is on, below the title (V31); measured since saved filters (B7) open with one.
  // A building block of its own in design guide, no kind of button: the measurement of the
  // buttons did not count it either, as no filter was on.
  "button: rround 12px/500 fill:well text:text ring:none": { block: "Chip", uncounted: true },
  "button: r8 14px/500 fill:none text:text ring:none": {
    block: "Name in der Zeile",
    uncounted: true,
  },
  "button: r8 13px/400 fill:none text:muted ring:none": {
    block: "Ort der Aufgabe",
    uncounted: true,
  },
  "button: r8 14px/400 fill:none text:text ring:none": {
    block: "Zeile einer Angabe",
    uncounted: true,
  },
  // The name above a column of the board: a click renames it (V68). It reads as a heading.
  "button: r8 14px/600 fill:none text:text ring:none": {
    block: "Name einer Spalte",
    uncounted: true,
  },
  // The days of the calendar (C7): one control per day of the month, as wide as the day.
  "button: r0 14px/400 fill:none text:text ring:none": {
    block: "Tag im Kalender",
    uncounted: true,
  },
  "button: r0 14px/400 fill:none text:muted ring:none": {
    block: "Tag eines anderen Monats im Kalender",
    uncounted: true,
  },
  "field: r8 14px fill:bg ring:track": { block: "Feld" },
  "field: rround 13px fill:none ring:border": { block: "Knopf für eine leere Angabe, als Auswahl" },
  "field: rround 13px fill:well ring:none": { block: "Ziel in der Eingabezeile" },
  "field: r0 14px fill:none ring:none": { block: "Feld der Eingabezeile und der Befehlssuche" },
  "field: r8 14px fill:none ring:none": { block: "Auswahl in einer Zeile" },
  "field: r8 22px fill:none ring:none": { block: "Titel der Aufgabe", uncounted: true },
  "heading: heading 24px/600 text:text": { block: "Seitentitel", uncounted: true },
  "heading: heading 28px/600 text:text": { block: "Seitentitel der Anmeldung", uncounted: true },
  "heading: heading 20px/600 text:text": { block: "Bereich" },
  "heading: heading 22px/600 text:text": { block: "Titel der Aufgabe", uncounted: true },
  "heading: heading 16px/600 text:text": { block: "Leerer Zustand" },
  "heading: heading 14px/600 text:text": { block: "Gruppe" },
  "heading: heading 12px/600 text:muted": { block: "Klein" },
  "heading: label 13px/600 text:text": { block: "Beschriftung" },
  "heading: label 14px/500 text:text": { block: "Name einer Zeile" },
};
