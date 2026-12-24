import { CALENDAR_PROBLEMS, MAILBOX_CANNOT_DELETE, PASSKEY_LIMIT } from "@hakerl/shared";
import type { TFunction } from "i18next";

import { ApiRequestError } from "@/api/client";

/** A translated, user-facing sentence for a failed API call. */
export function errorMessage(t: TFunction, error: unknown): string {
  if (error instanceof ApiRequestError) {
    switch (error.code) {
      case "INVALID_CREDENTIALS":
        return t("errors.invalidCredentials");
      case "ACCOUNT_LOCKED": {
        const seconds = Number(error.details["retryAfterSeconds"] ?? 0);
        return t("errors.accountLocked", { minutes: Math.max(1, Math.ceil(seconds / 60)) });
      }
      case "ACCOUNT_DISABLED":
        return t("errors.accountDisabled");
      case "WRONG_PASSWORD":
        return t("errors.wrongPassword");
      case "PASSWORD_UNCHANGED":
        return t("errors.passwordUnchanged");
      case "OFFLINE":
        return t("offline.onlyOnline");
      case "RATE_LIMITED":
        return t("errors.rateLimited");
      case "EMAIL_TAKEN":
        return t("errors.emailTaken");
      case "NAME_TAKEN":
        return t("errors.nameTaken");
      case "OWN_ACCOUNT":
        return t("errors.ownAccount");
      case "LAST_ADMIN":
        return t("errors.lastAdmin");
      case "FORBIDDEN":
        return t("errors.forbidden");
      case "FILE_TOO_LARGE": {
        const maxBytes = Number(error.details["maxBytes"] ?? 0);
        return maxBytes > 0
          ? t("errors.fileTooLargeMax", { max: Math.floor(maxBytes / (1024 * 1024)) })
          : t("errors.fileTooLarge");
      }
      case "FILE_TYPE_NOT_ALLOWED":
        return t("errors.fileTypeNotAllowed");
      case "FILE_EMPTY":
        return t("errors.fileEmpty");
      case "MENTION_WITHOUT_ACCESS":
        return t("errors.mentionWithoutAccess");
      case "TASK_NOT_DONE":
        return t("errors.taskNotDone");
      case "REMINDER_IN_PAST":
        return t("errors.reminderInPast");
      case "TOO_MANY_REMINDERS":
        return t("errors.tooManyReminders", { max: Number(error.details["max"] ?? 10) });
      case "RECURRENCE_NEEDS_DUE":
        return t("errors.recurrenceNeedsDue");
      case "START_AFTER_DUE":
        return t("errors.startAfterDue");
      case "MILESTONE_HAS_NO_START":
        return t("errors.milestoneHasNoStart");
      case "DEPENDENCY_CYCLE":
        return t("errors.dependencyCycle");
      case "RELATION_EXISTS":
        return t("errors.relationExists");
      case "RELATION_INVALID":
        return t("errors.relationInvalid");
      case "TOO_MANY_RELATIONS":
        return t("errors.tooManyRelations");
      case "TOO_MANY_WATCHERS":
        return t("errors.tooManyWatchers");
      case "TOO_MANY_TIME_ENTRIES":
        return t("errors.tooManyTimeEntries");
      case "TIME_ENTRY_DAY":
        return t("errors.timeEntryDay");
      case "TOO_MANY_FIELDS":
        return t("errors.tooManyFields");
      case "FIELD_NAME_TAKEN":
        return t("errors.fieldNameTaken");
      case "FIELD_ORDER":
        return t("errors.fieldOrder");
      case "TOO_MANY_BUTTONS":
        return t("errors.tooManyButtons");
      case "BUTTON_ORDER":
        return t("errors.buttonOrder");
      case "TOO_MANY_RULES":
        return t("errors.tooManyRules");
      case "RULE_LOOP":
        return t("errors.ruleLoop");
      case "FORM_DONE_COLUMN":
        return t("errors.formDoneColumn");
      case "TOO_MANY_REQUESTS":
        return t("errors.tooManyRequests");
      case "UNKNOWN_OPTION":
        return t("errors.unknownOption");
      case "UNKNOWN_FIELD":
        return t("errors.unknownField");
      case "INVALID_FIELD_VALUE":
        return t("errors.invalidFieldValue");
      case "NEEDS_HOME_PROJECT":
        return t("errors.needsHomeProject");
      case "TOO_MANY_PROJECTS":
        return t("errors.tooManyProjects");
      case "ALREADY_IN_PROJECT":
        return t("errors.alreadyInProject");
      case "CANNOT_PLACE_HERE":
        return t("errors.cannotPlaceHere");
      case "INBOX_FIXED":
        return t("errors.inboxFixed");
      case "PROJECT_PARENT_INVALID":
        return t("errors.projectParentInvalid");
      case "MY_DAY_FULL":
        return t("errors.myDayFull");
      case "TOO_MANY_FOLDERS":
        return t("errors.tooManyFolders");
      case "TOO_MANY_FILTERS":
        return t("errors.tooManyFilters");
      case "TOO_MANY_FAVORITES":
        return t("errors.tooManyFavorites");
      case "TOO_MANY_TEMPLATES":
        return t("errors.tooManyTemplates");
      case "TOO_MANY_TOKENS":
        return t("errors.tooManyTokens");
      case "UPDATE_NOT_SET_UP":
        return t("errors.updateNotSetUp");
      case "UPDATE_NOT_AVAILABLE":
        return t("errors.updateNotAvailable");
      case "UPDATE_RUNNING":
        return t("errors.updateRunning");
      case "WEBHOOKS_OFF":
        return t("errors.webhooksOff");
      case "TOO_MANY_WEBHOOKS":
        return t("errors.tooManyWebhooks");
      case "PASSKEY_NEEDS_HTTPS":
        return t("passkeys.noAddress");
      case "PASSKEY_EXPIRED":
        return t("passkeys.error.expired");
      case "PASSKEY_REFUSED":
        return t("passkeys.error.refused");
      case "TOO_MANY_PASSKEYS":
        return t("passkeys.full", { max: PASSKEY_LIMIT });
      case "CALENDAR_SECRET_MISSING":
        return t("errors.calendarSecretMissing");
      case "TOO_MANY_CALENDARS":
        return t("errors.tooManyCalendars");
      case "CALENDAR_NOT_READ": {
        // Why, in words: the same as below a calendar whose last reading failed (F8).
        const problem = CALENDAR_PROBLEMS.find((entry) => entry === error.details["problem"]);
        return problem
          ? t(`settings.externalCalendars.problem.${problem}`)
          : t("errors.calendarNotRead");
      }
      case "WEBHOOK_SECRET_MISSING":
        return t("errors.webhookSecretMissing");
      case "WEBHOOK_TEST_RATE_LIMITED":
        return t("errors.webhookTestRateLimited");
      case "WEBHOOK_ADDRESS_REFUSED":
        return t("errors.webhookAddressRefused");
      case "IMPORT_REFUSED":
        return t("errors.importRefused");
      case "USER_NOT_BLOCKED":
        return t("errors.userNotBlocked");
      case "NAME_MISMATCH":
        return t("errors.nameMismatch");
      case "USER_HAS_SHARED_PROJECTS":
        return t("errors.userHasSharedProjects");
      case "TEMPLATE_TOO_LARGE":
        return t("errors.templateTooLarge");
      case "TOO_MANY_COLUMNS":
        return t("errors.tooManyColumns");
      case "NOT_A_BOARD":
        return t("errors.notABoard");
      case "LIMIT_ON_DONE_COLUMN":
        return t("errors.limitOnDoneColumn");
      case "NOT_A_COVER_IMAGE":
        return t("errors.notACoverImage");
      case "COVER_UNREADABLE":
        return t("errors.coverUnreadable");
      case "COVER_TOO_LARGE":
        return t("errors.coverTooLarge");
      case "COVER_CHANGED":
        return t("errors.coverChanged");
      case "LAST_COLUMN":
        return t("errors.lastColumn");
      case "LAST_OPEN_COLUMN":
        return t("errors.lastOpenColumn");
      case "COLUMN_NOT_EMPTY":
        return t("errors.columnNotEmpty");
      case "NOTE_CHANGED":
        return t("errors.noteChanged");
      case "TOO_MANY_NOTES":
        return t("errors.tooManyNotes");
      case "TOO_MANY_LINKS":
        return t("errors.tooManyLinks");
      case "APPROVAL_PERSON":
        return t("errors.approvalPerson");
      case "APPROVAL_OPEN":
        return t("errors.approvalOpen");
      case "APPROVAL_CLOSED":
        return t("errors.approvalClosed");
      case "PROJECT_ARCHIVED":
        return t("errors.projectArchived");
      case "PROJECT_TOO_LARGE":
        return t("errors.projectTooLarge");
      case "TASK_MOVED":
        return t("errors.taskMoved");
      case "SERIES_MOVED_ON":
        return t("errors.seriesMovedOn");
      case "UNDO_TOO_LATE":
        return t("errors.undoTooLate");
      case "MAIL_SECRET_MISSING":
        return t("errors.mailSecretMissing");
      case "MAIL_PASSWORD_UNREADABLE":
        return t("errors.mailPasswordUnreadable");
      case "MAIL_PASSWORD_REQUIRED":
        return t("errors.mailPasswordRequired");
      case "MAIL_NOT_SET_UP":
        return t("errors.mailNotSetUp");
      case "MICROSOFT_SECRET_MISSING":
        return t("errors.microsoftSecretMissing");
      case "MICROSOFT_NEEDS_PUBLIC_URL":
        return t("errors.microsoftNeedsPublicUrl");
      case "MICROSOFT_SECRET_REQUIRED":
        return t("errors.microsoftSecretRequired");
      case "MAIL_INBOX_SECRET_MISSING":
        return t("errors.mailInboxSecretMissing");
      case "MAIL_INBOX_PASSWORD_REQUIRED":
        return t("errors.mailInboxPasswordRequired");
      case "MAIL_INBOX_NOT_SET_UP":
        return t("errors.mailInboxNotSetUp");
      case "MAIL_INBOX_TEST_FAILED":
        return t("errors.mailInboxTestFailed", {
          reason:
            typeof error.details["reason"] === "string"
              ? mailboxError(t, error.details["reason"])
              : "?",
        });
      case "MAIL_INBOX_TEST_RATE_LIMITED":
        return t("errors.mailInboxTestRateLimited");
      case "MAIL_TEST_FAILED":
        return t("errors.mailTestFailed", {
          reason: typeof error.details["reason"] === "string" ? error.details["reason"] : "?",
        });
      case "MAIL_TEST_RATE_LIMITED":
        return t("errors.mailTestRateLimited");
      case "PUSH_SECRET_MISSING":
        return t("errors.pushSecretMissing");
      case "PUSH_KEY_UNREADABLE":
        return t("errors.pushKeyUnreadable");
      case "PUSH_NOT_SET_UP":
        return t("errors.pushNotSetUp");
      case "TEAMS_SECRET_MISSING":
        return t("errors.teamsSecretMissing");
      case "TEAMS_NOT_SET_UP":
        return t("errors.teamsNotSetUp");
      case "TEAMS_TEST_FAILED":
        return t("errors.teamsTestFailed", {
          reason: typeof error.details["reason"] === "string" ? error.details["reason"] : "?",
        });
      case "TEAMS_TEST_RATE_LIMITED":
        return t("errors.teamsTestRateLimited");
      case "AI_SECRET_MISSING":
        return t("errors.aiSecretMissing");
      case "AI_KEY_UNREADABLE":
        return t("errors.aiKeyUnreadable");
      case "AI_KEY_MISSING":
        return t("errors.aiKeyMissing");
      case "CHECK_RATE_LIMITED":
        return t("errors.checkRateLimited");
      case "MICROSOFT_NOT_SET_UP":
        return t("errors.microsoftNotSetUp");
      case "MICROSOFT_SECRET_UNREADABLE":
        return t("errors.microsoftSecretUnreadable");
      case "AI_PRICE_MISSING":
        return t("errors.aiPriceMissing");
      case "AI_OFF":
        return t("errors.aiOff");
      case "AI_PROJECT_OFF":
        return t("errors.aiProjectOff");
      case "AI_IMAGES_OFF":
        return t("errors.aiImagesOff");
      case "AI_WEB_OFF":
        return t("errors.aiWebOff");
      case "AI_WEB_REJECTED":
        return t("errors.aiWebRejected");
      case "MERGE_SAME":
        return t("errors.mergeSame");
      case "MERGE_DONE":
        return t("errors.mergeDone");
      case "MERGE_RECURRING":
        return t("errors.mergeRecurring");
      case "MERGE_CUSTOMERS":
        return t("errors.mergeCustomers");
      case "HANDOVER_DEPUTY":
        return t("errors.handoverDeputy");
      case "HANDOVER_NOTHING":
        return t("errors.handoverNothing");
      case "AI_BUDGET_REACHED":
        return t("errors.aiBudgetReached");
      case "AI_DAILY_LIMIT":
        return t("errors.aiDailyLimit");
      case "AI_RATE_LIMITED":
        return t("errors.aiRateLimited");
      case "AI_KEY_INVALID":
        return t("errors.aiKeyInvalid");
      case "AI_MODEL_REJECTED":
        return t("errors.aiModelRejected");
      case "AI_UNAVAILABLE":
        return t("errors.aiUnavailable");
      case "AI_TIMEOUT":
        return t("errors.aiTimeout");
      case "AI_INVALID_ANSWER":
        return t("errors.aiInvalidAnswer");
      case "AI_REFUSED":
        return t("errors.aiRefused");
      case "AI_NOTHING_TO_PLAN":
        return t("errors.aiNothingToPlan");
      case "EXPORT_TOO_LARGE":
        return t("errors.exportTooLarge");
      case "INVALID_CODE":
        return t("errors.invalidCode");
      case "LOGIN_EXPIRED":
        return t("errors.loginExpired");
      case "TWO_FACTOR_SETUP_REQUIRED":
        return t("errors.twoFactorSetupRequired");
      case "TWO_FACTOR_REQUIRED":
        return t("errors.twoFactorRequired");
      case "TWO_FACTOR_NOT_SET_UP":
        return t("errors.twoFactorNotSetUp");
      case "SECRET_MISSING":
        return t("errors.secretMissing");
      case "DESCRIPTION_TOO_LONG":
        return t("errors.descriptionTooLong");
      case "NETWORK":
        return t("errors.network");
      default:
        return error.status === 400 ? t("errors.invalidInput") : t("errors.unknown");
    }
  }
  return t("errors.unknown");
}

/** Why the mailbox for tasks failed (F7): the words of the mail server, or those of Hakerl. */
export function mailboxError(t: TFunction, reason: string): string {
  return reason === MAILBOX_CANNOT_DELETE ? t("settings.system.mailInbox.cannotDelete") : reason;
}
