/**
 * Shape of design/tokens.json plus the list of text/surface pairs that must reach 4.5:1
 * (design guide, section "Tokens"). Pure functions only: callers load the JSON themselves.
 */

import { PROJECT_COLORS } from "./projects.js";

export const MODES = ["hell", "dunkel"] as const;
export type Mode = (typeof MODES)[number];

export interface NeutralColours {
  /** The page. */
  readonly bg: string;
  /** Sidebar and bottom bar. */
  readonly side: string;
  /** Card, popover, dialog, task panel. */
  readonly surface: string;
  /** Search field, segmented control, chip, bar, a button that is switched off. */
  readonly well: string;
  /** The chosen part of a segmented control. */
  readonly raised: string;
  /** A switch that is off, the frame of checks and boxes. A form, not a surface for text. */
  readonly track: string;
  /** Lines. */
  readonly border: string;
  readonly text: string;
  readonly muted: string;
  readonly danger: string;
}

export interface TemplateColours {
  readonly accent: string;
  readonly onAccent: string;
  readonly soft: string;
  readonly softText: string;
  /** "Leuchten" (J7): decoration only, for the shadow of a dragged card and light; never text. */
  readonly glowA?: string;
  readonly glowB?: string;
}

export interface LabelColours {
  readonly bg: string;
  readonly fg: string;
}

export interface TemplateTokens extends Record<Mode, TemplateColours> {
  readonly id: string;
  readonly name: string;
  /** Own neutral colours instead of the common ones (J7, "Overdrive"). */
  readonly neutral?: Record<Mode, NeutralColours>;
}

/** The neutral colours a template stands on: its own, or the common ones. */
export const neutralOf = (tokens: DesignTokens, template: TemplateTokens, mode: Mode) =>
  template.neutral?.[mode] ?? tokens.neutral[mode];

export interface DesignTokens {
  readonly standard: { readonly template: string; readonly modus: "system" | Mode };
  readonly schrift: { readonly text: string; readonly ueberschrift: string };
  readonly neutral: Record<Mode, NeutralColours>;
  readonly templates: readonly TemplateTokens[];
  readonly labels: Record<Mode, Record<string, LabelColours>>;
  /** The parts of a bar in the overview of a project (C10), checked as a palette. */
  readonly chart: Record<Mode, ChartColours>;
}

/** Overdue, open and done in the charts of the overview (C10). */
export interface ChartColours {
  readonly overdue: string;
  readonly open: string;
  readonly done: string;
}

export interface ContrastPair {
  /** Human-readable id, e.g. "dunkel / petrol: softText on soft". */
  readonly id: string;
  readonly foreground: string;
  readonly background: string;
}

/** Surfaces that carry forms without text of their own: checks, boxes, switches. */
const SHAPE_SURFACES = ["bg", "side", "surface"] as const;

/**
 * Every pair of a form and the surface it stands on: the track of a switch that is off and the
 * frame of checks and boxes, and the accent colour as fill of a check, a switch or a focus
 * ring. A form needs 3:1 (WCAG 1.4.11), not the 4.5:1 of text.
 */
export function requiredShapePairs(tokens: DesignTokens): ContrastPair[] {
  const pairs: ContrastPair[] = [];
  for (const mode of MODES) {
    const neutral = tokens.neutral[mode];
    for (const surface of SHAPE_SURFACES) {
      pairs.push({
        id: `${mode}: track on ${surface}`,
        foreground: neutral.track,
        background: neutral[surface],
      });
      for (const template of tokens.templates) {
        const own = neutralOf(tokens, template, mode);
        pairs.push({
          id: `${mode} / ${template.id}: accent on ${surface}`,
          foreground: template[mode].accent,
          background: own[surface],
        });
        if (template.neutral) {
          pairs.push({
            id: `${mode} / ${template.id}: track on ${surface}`,
            foreground: own.track,
            background: own[surface],
          });
        }
        for (const part of CHART_PARTS) {
          pairs.push({
            id: `${mode} / ${template.id}: chart ${part} on ${surface}`,
            foreground: tokens.chart[mode][part],
            background: own[surface],
          });
        }
      }
    }
    // Checks and fields of a page also lie on the pictures behind it (V72), up to `soft`.
    for (const template of tokens.templates) {
      const { accent, soft } = template[mode];
      const { track } = neutralOf(tokens, template, mode);
      pairs.push(
        { id: `${mode} / ${template.id}: track on soft`, foreground: track, background: soft },
        { id: `${mode} / ${template.id}: accent on soft`, foreground: accent, background: soft },
      );
    }
    // The colour of a project (C15) as a form: the sign of its kind in the sidebar, the stripe
    // of a card, the dot in a row. On page, sidebar, card, the active row of the sidebar
    // (`soft`) and the surface under the pointer (`well`), in every template.
    for (const template of tokens.templates) {
      const own = neutralOf(tokens, template, mode);
      const surfaces = {
        bg: own.bg,
        side: own.side,
        surface: own.surface,
        well: own.well,
        soft: template[mode].soft,
      };
      for (const color of PROJECT_COLORS) {
        const label = tokens.labels[mode][color];
        if (!label) throw new Error(`design/tokens.json has no label colour ${color}`);
        for (const [surface, background] of Object.entries(surfaces)) {
          pairs.push({
            id: `${mode} / ${template.id}: project ${color} on ${surface}`,
            foreground: label.fg,
            background,
          });
        }
      }
    }
  }
  return pairs;
}

const CHART_PARTS = ["overdue", "open", "done"] as const;

const NEUTRAL_TEXTS = ["text", "muted", "danger"] as const;
const NEUTRAL_SURFACES = ["bg", "side", "surface", "well", "raised"] as const;

/**
 * Every pair of text colour and surface colour that the interface uses for readable text.
 * Deliberately not included: accent as text on surface, and label dots on surface (decorative).
 */
export function requiredContrastPairs(tokens: DesignTokens): ContrastPair[] {
  const pairs: ContrastPair[] = [];
  for (const mode of MODES) {
    const neutral = tokens.neutral[mode];
    for (const text of NEUTRAL_TEXTS) {
      for (const surface of NEUTRAL_SURFACES) {
        pairs.push({
          id: `${mode}: ${text} on ${surface}`,
          foreground: neutral[text],
          background: neutral[surface],
        });
      }
    }
    for (const template of tokens.templates) {
      const colours = template[mode];
      const prefix = `${mode} / ${template.id}`;
      const own = neutralOf(tokens, template, mode);
      // A template with its own neutral colours needs every text pair on them as well.
      if (template.neutral) {
        for (const text of NEUTRAL_TEXTS) {
          for (const surface of NEUTRAL_SURFACES) {
            pairs.push({
              id: `${prefix}: ${text} on ${surface}`,
              foreground: own[text],
              background: own[surface],
            });
          }
        }
      }
      pairs.push(
        {
          id: `${prefix}: onAccent on accent`,
          foreground: colours.onAccent,
          background: colours.accent,
        },
        {
          id: `${prefix}: softText on soft`,
          foreground: colours.softText,
          background: colours.soft,
        },
        {
          id: `${prefix}: softText on surface`,
          foreground: colours.softText,
          background: own.surface,
        },
        // "Höchstzahl überschritten" (C13) on the chosen button of a column on a phone.
        {
          id: `${prefix}: danger on soft`,
          foreground: own.danger,
          background: colours.soft,
        },
        // The pictures behind the pages (V72) go up to `soft`; the text of the page lies on them.
        { id: `${prefix}: text on soft`, foreground: own.text, background: colours.soft },
        { id: `${prefix}: muted on soft`, foreground: own.muted, background: colours.soft },
      );
    }
    for (const [name, label] of Object.entries(tokens.labels[mode])) {
      pairs.push({
        id: `${mode} / label ${name}: fg on bg`,
        foreground: label.fg,
        background: label.bg,
      });
    }
  }
  return pairs;
}
