import {
  ADMIN_NOTIFICATION_TYPES,
  type Language,
  LANGUAGE_LOCALES,
  type NotificationType,
} from "@hakerl/shared";

/**
 * The sentences of the notifications outside the app (mail, push, Teams), as the bell says
 * them (apps/web/src/i18n/locales, "notifications.text"), in the language of the reader (J8).
 */

interface Parts {
  readonly actor: string;
  readonly title: string;
}

const SENTENCES: Readonly<
  Record<Language, Readonly<Record<NotificationType, (parts: Parts) => string>>>
> = {
  de: {
    REMINDER: ({ title }) => `Erinnerung: „${title}“`,
    ASSIGNED: ({ actor, title }) => `${actor} hat dir „${title}“ zugewiesen`,
    MENTIONED: ({ actor, title }) => `${actor} hat dich in „${title}“ erwähnt`,
    COMMENT: ({ actor, title }) => `${actor} hat „${title}“ kommentiert`,
    TASK_DONE: ({ actor, title }) => `${actor} hat „${title}“ erledigt`,
    TASK_REOPENED: ({ actor, title }) => `${actor} hat „${title}“ wieder geöffnet`,
    DUE_TODAY: ({ title }) => `Heute fällig: „${title}“`,
    DEADLINE: ({ title }) => `Harter Termin steht an: „${title}“`,
    OVERDUE: ({ title }) => `Überfällig: „${title}“`,
    APPROVAL_ASKED: ({ actor, title }) => `${actor} bittet um deine Freigabe: „${title}“`,
    APPROVAL_GRANTED: ({ actor, title }) => `${actor} hat „${title}“ genehmigt`,
    APPROVAL_REFUSED: ({ actor, title }) => `${actor} hat „${title}“ abgelehnt`,
    PROJECT_ADDED: ({ actor, title }) => `${actor} hat dir Zugriff auf „${title}“ gegeben`,
    AI_BUDGET_WARNING: ({ title }) => `KI-Budget für ${title}: mehr als 80 % sind verbraucht`,
    AI_BUDGET_REACHED: ({ title }) =>
      `KI-Budget für ${title} erreicht: Die KI ist bis zum Monatsende gesperrt`,
    BACKUP_PROBLEM: ({ title }) =>
      title === "never"
        ? "Sicherung prüfen: Es gibt noch keine gute Sicherung"
        : `Sicherung prüfen: Die letzte gute ist vom ${title}`,
    TASK_CREATED: ({ actor, title }) => `${actor} hat „${title}“ angelegt`,
  },
  en: {
    REMINDER: ({ title }) => `Reminder: “${title}”`,
    ASSIGNED: ({ actor, title }) => `${actor} assigned “${title}” to you`,
    MENTIONED: ({ actor, title }) => `${actor} mentioned you in “${title}”`,
    COMMENT: ({ actor, title }) => `${actor} commented on “${title}”`,
    TASK_DONE: ({ actor, title }) => `${actor} completed “${title}”`,
    TASK_REOPENED: ({ actor, title }) => `${actor} reopened “${title}”`,
    DUE_TODAY: ({ title }) => `Due today: “${title}”`,
    DEADLINE: ({ title }) => `Hard deadline coming up: “${title}”`,
    OVERDUE: ({ title }) => `Overdue: “${title}”`,
    APPROVAL_ASKED: ({ actor, title }) => `${actor} asks for your approval: “${title}”`,
    APPROVAL_GRANTED: ({ actor, title }) => `${actor} approved “${title}”`,
    APPROVAL_REFUSED: ({ actor, title }) => `${actor} rejected “${title}”`,
    PROJECT_ADDED: ({ actor, title }) => `${actor} gave you access to “${title}”`,
    AI_BUDGET_WARNING: ({ title }) => `AI budget for ${title}: more than 80% is spent`,
    AI_BUDGET_REACHED: ({ title }) =>
      `AI budget for ${title} reached: the AI is blocked until the month ends`,
    BACKUP_PROBLEM: ({ title }) =>
      title === "never"
        ? "Check the backup: there is no good one yet"
        : `Check the backup: the last good one is from ${title}`,
    TASK_CREATED: ({ actor, title }) => `${actor} created “${title}”`,
  },
};

/** The zone for days in mails and push messages (spec 4.2). */
const DEFAULT_TIME_ZONE = "Europe/Vienna";

const SOMEBODY: Readonly<Record<Language, string>> = { de: "Jemand", en: "Somebody" };

/** The month "2026-11" written out, e.g. "November 2026". */
function monthName(month: string, language: Language): string {
  const first = new Date(`${month}-01T00:00:00.000Z`);
  if (Number.isNaN(first.getTime())) return month;
  return new Intl.DateTimeFormat(LANGUAGE_LOCALES[language], {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(first);
}

/** The day of an instant written out; "never" stays. Mails and push know no zone of a reader. */
function dayName(instant: string, language: Language): string {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return instant;
  return new Intl.DateTimeFormat(LANGUAGE_LOCALES[language], {
    dateStyle: "long",
    timeZone: DEFAULT_TIME_ZONE,
  }).format(date);
}

/** The AI budget names its month, the backup the day of the last good one. */
function titleOf(
  { type, title }: { readonly type: NotificationType; readonly title: string },
  language: Language,
): string {
  if (type === "BACKUP_PROBLEM") return dayName(title, language);
  return ADMIN_NOTIFICATION_TYPES.includes(type) ? monthName(title, language) : title;
}

/** A notification as one sentence; somebody whose account is gone is "Jemand". */
export function sentenceOf(
  notification: {
    readonly type: NotificationType;
    readonly title: string;
    readonly actorName: string | null;
  },
  language: Language,
): string {
  return SENTENCES[language][notification.type]({
    actor: notification.actorName ?? SOMEBODY[language],
    title: titleOf(notification, language),
  });
}
