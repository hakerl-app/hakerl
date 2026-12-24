import type { Language, NotificationType } from "@hakerl/shared";

import { writtenDay } from "../common/user-language.js";

/** The most reports one card lists; the rest are counted. */
export const CARD_LINES = 10;

/** One report as the card shows it. */
export interface CardLine {
  readonly type: NotificationType;
  readonly title: string;
  /** The due day, "2030-01-15", or null. */
  readonly due: string | null;
  readonly actorName: string | null;
}

/**
 * Text for a TextBlock: Teams reads a little Markdown there. What a user wrote is shown as
 * written, never as a link or as markup.
 */
function plain(text: string): string {
  return text.replace(/[\\`*_~[\]()#>!|{}<]/g, (sign) => `\\${sign}`);
}

/** The words of a card (J8). */
const WORDS = {
  de: {
    quote: (title: string) => `„${title}“`,
    by: "von",
    created: "Neue Aufgabe",
    done: "Erledigt",
    overdue: "Überfällig",
    due: "fällig",
    since: "fällig seit",
    more: (count: number) => `und ${String(count)} weitere`,
    open: "In Hakerl öffnen",
    test:
      "Test-Nachricht aus Hakerl. Hier erscheinen neue, erledigte und überfällige Aufgaben. " +
      "Alle im Kanal sehen Titel, Projekt und Fälligkeit.",
  },
  en: {
    quote: (title: string) => `“${title}”`,
    by: "by",
    created: "New task",
    done: "Done",
    overdue: "Overdue",
    due: "due",
    since: "due since",
    more: (count: number) => `and ${String(count)} more`,
    open: "Open in Hakerl",
    test:
      "Test message from Hakerl. New, completed and overdue tasks appear here. " +
      "Everybody in the channel sees title, project and due date.",
  },
} as const satisfies Record<Language, unknown>;

/** The sentence of the test message. */
export const teamsTestIntro = (language: Language): string => WORDS[language].test;

/** One report in words, e.g. "Neue Aufgabe: „Router tauschen“ · fällig 15.01.2030 · von Anna Kern". */
export function lineOf(line: CardLine, language: Language): string {
  const words = WORDS[language];
  const title = words.quote(plain(line.title));
  const by = line.actorName ? ` · ${words.by} ${plain(line.actorName)}` : "";
  switch (line.type) {
    case "TASK_CREATED":
      return `${words.created}: ${title}${line.due ? ` · ${words.due} ${writtenDay(line.due, language)}` : ""}${by}`;
    case "TASK_DONE":
      return `${words.done}: ${title}${by}`;
    default:
      return `${words.overdue}: ${title}${line.due ? ` · ${words.since} ${writtenDay(line.due, language)}` : ""}`;
  }
}

/**
 * The message for a Teams workflow: one Adaptive Card 1.4 with the name of the project, up to
 * ten reports and "und N weitere", and the button "In Hakerl öffnen". Never a description,
 * a comment or an attachment.
 */
export function teamsCard(input: {
  readonly projectName: string;
  /** The language of the owner of the project (J8). */
  readonly language: Language;
  readonly lines: readonly CardLine[];
  /** Where "In Hakerl öffnen" leads; without the address of the app there is no button. */
  readonly link: string | null;
  /** A sentence above the reports, e.g. for the test message. */
  readonly intro?: string;
}): object {
  const shown = input.lines.slice(0, CARD_LINES);
  const more = input.lines.length - shown.length;
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [
            {
              type: "TextBlock",
              text: plain(input.projectName),
              weight: "Bolder",
              size: "Medium",
              wrap: true,
            },
            ...(input.intro ? [{ type: "TextBlock", text: input.intro, wrap: true }] : []),
            ...shown.map((line) => ({
              type: "TextBlock",
              text: lineOf(line, input.language),
              wrap: true,
            })),
            ...(more > 0
              ? [{ type: "TextBlock", text: WORDS[input.language].more(more), isSubtle: true }]
              : []),
          ],
          ...(input.link
            ? {
                actions: [
                  { type: "Action.OpenUrl", title: WORDS[input.language].open, url: input.link },
                ],
              }
            : {}),
        },
      },
    ],
  };
}
