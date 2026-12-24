import { TASK_PRIORITIES, type TaskEventValue, type TaskHistoryEntry } from "@hakerl/shared";
import type { TFunction } from "i18next";

import { formatDuration } from "@/lib/duration";

import { formatDay } from "./recurrence-text";

type Value = TaskEventValue;
type Record_ = Readonly<Record<string, Value>>;

const record = (value: Value): Record_ | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record_) : null;
const text = (value: Value | undefined): string | null =>
  typeof value === "string" ? value : null;
const names = (value: Value, empty?: string): string[] =>
  Array.isArray(value)
    ? value.flatMap((entry) => {
        const name = text(record(entry as Value)?.["name"]) ?? empty ?? null;
        return name === null ? [] : [name];
      })
    : [];

/** A day as people say it, with the time when there is one: "Fr., 4. Dez., 14:30". */
function dueText(value: Value, locale: string, timeZone: string): string | null {
  const due = record(value);
  const date = text(due?.["date"]);
  if (!due || date === null) return null;
  const at = text(due["at"]);
  if (at === null) return formatDay(date, locale);
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone }).format(
    new Date(at),
  );
  return `${formatDay(date, locale)}, ${time}`;
}

/**
 * One entry of the history of a task as a sentence (A12): "Anna Kern hat die Fälligkeit auf
 * Fr., 4. Dez. gesetzt." Projects and tasks the reader does not see are "ein anderes Projekt"
 * and "eine andere Aufgabe"; the server sends no name for them.
 */
export function historyLine(
  entry: TaskHistoryEntry,
  t: TFunction,
  locale: string,
  timeZone: string,
): string {
  // Only a deleted account (I6) leaves an entry without the one who made it.
  const name = entry.actor?.name ?? t("common.deletedAccount");
  const after = entry.after;
  const before = entry.before;
  const title = (value: Value) => text(record(value)?.["title"]) ?? t("history.otherTask");
  switch (entry.kind) {
    case "CREATED":
      return t("history.created", { name });
    case "DONE":
      return t("history.done", { name });
    case "REOPENED":
      return t("history.reopened", { name });
    case "ARCHIVED":
      return t("history.archived", { name });
    case "UNARCHIVED":
      return t("history.unarchived", { name });
    case "TRASHED":
      return t("history.trashed", { name });
    case "RESTORED":
      return t("history.restored", { name });
    case "COMMENT_ADDED":
      return t("history.commentAdded", { name });
    case "COMMENT_REMOVED":
      return t("history.commentRemoved", { name });
    case "SUBTASK_ADDED":
      return t("history.subtaskAdded", { name, title: title(after) });
    case "SUBTASK_REMOVED":
      return t("history.subtaskRemoved", { name, title: title(before) });
    case "SUBTASK_CHANGED": {
      const done = record(after)?.["done"];
      if (done !== record(before)?.["done"]) {
        return t(done === true ? "history.subtaskDone" : "history.subtaskOpened", {
          name,
          title: title(after),
        });
      }
      return t("history.subtaskChanged", { name, title: title(after) });
    }
    case "ATTACHMENT_ADDED": {
      const added = record(after);
      return t(added?.["kind"] === "LINK" ? "history.linkAdded" : "history.fileAdded", {
        name,
        file: text(added?.["name"]) ?? "",
      });
    }
    case "ATTACHMENT_REMOVED":
      return t("history.attachmentRemoved", { name, file: text(record(before)?.["name"]) ?? "" });
    case "RELATION_ADDED":
    case "RELATION_REMOVED": {
      const relation = record(entry.kind === "RELATION_ADDED" ? after : before);
      const other = title(relation);
      const kind = text(relation?.["kind"]);
      const how =
        kind === "WAITS_FOR"
          ? t("history.relation.WAITS_FOR", { title: other })
          : kind === "BLOCKS"
            ? t("history.relation.BLOCKS", { title: other })
            : kind === "DUPLICATE_OF"
              ? t("history.relation.DUPLICATE_OF", { title: other })
              : kind === "DUPLICATED_BY"
                ? t("history.relation.DUPLICATED_BY", { title: other })
                : t("history.relation.RELATES", { title: other });
      return entry.kind === "RELATION_ADDED"
        ? t("history.relationAdded", { name, how })
        : t("history.relationRemoved", { name, how });
    }
    case "MERGED":
      return before === null
        ? t("history.mergedInto", { name, title: title(after) })
        : t("history.mergedFrom", { name, title: title(before) });
    case "APPROVAL_ASKED":
    case "APPROVAL_GRANTED":
    case "APPROVAL_REFUSED":
    case "APPROVAL_WITHDRAWN":
      return t(`history.approval.${entry.kind}`, { name });
    case "HANDED_OVER":
      return t("history.handedOver", {
        name,
        deputy: text(record(after)?.["name"]) ?? t("common.deletedAccount"),
      });
    case "NEXT_IN_SERIES":
      return t("history.nextInSeries", { title: title(after) });
    case "MOVED": {
      const project = text(record(after)?.["name"]);
      return project === null
        ? t("history.movedAway", { name })
        : t("history.moved", { name, project });
    }
    case "PLACED": {
      const from = text(record(before)?.["columnId"]);
      const to = record(after);
      // On a board the reader does not see, only `reordered` says the card kept its column.
      if (to?.["reordered"] === true || (from !== null && from === text(to?.["columnId"]))) {
        return t("history.reordered", { name });
      }
      // The column of a project the reader does not see has no name for them.
      const column = text(to?.["column"]);
      return column === null
        ? t("history.placedHidden", { name })
        : t("history.placed", { name, column });
    }
    case "CHANGED":
      return changedLine(entry, name, t, locale, timeZone);
  }
}

function changedLine(
  entry: TaskHistoryEntry,
  name: string,
  t: TFunction,
  locale: string,
  timeZone: string,
): string {
  const after = entry.after;
  switch (entry.field) {
    case "title":
      return t("history.title", { name, value: text(after) ?? "" });
    case "description":
      return t("history.description", { name });
    case "due": {
      const day = dueText(after, locale, timeZone);
      return day === null ? t("history.dueRemoved", { name }) : t("history.due", { name, day });
    }
    case "start": {
      const day = text(after);
      return day === null
        ? t("history.startRemoved", { name })
        : t("history.start", { name, day: formatDay(day, locale) });
    }
    case "deadline": {
      const day = text(after);
      return day === null
        ? t("history.deadlineRemoved", { name })
        : t("history.deadline", { name, day: formatDay(day, locale) });
    }
    case "priority": {
      const priority = TASK_PRIORITIES.find((entry) => entry === after) ?? "NONE";
      return t("history.priority", { name, value: t(`tasks.priority.${priority}`) });
    }
    case "starred":
      return t(after === true ? "history.starred" : "history.unstarred", { name });
    case "assignees": {
      // A person whose account was deleted (I6) keeps a place without a name.
      const people = names(after, t("common.deletedAccount"));
      return people.length === 0
        ? t("history.assigneesNone", { name })
        : t("history.assignees", { name, people: people.join(", ") });
    }
    case "labels": {
      const labels = names(after);
      return labels.length === 0
        ? t("history.labelsNone", { name })
        : t("history.labels", { name, labels: labels.join(", ") });
    }
    case "customer": {
      const customer = text(record(after)?.["name"]);
      return customer === null
        ? t("history.customerRemoved", { name })
        : t("history.customer", { name, customer });
    }
    case "progress":
      return typeof after === "number"
        ? t("history.progress", { name, value: after })
        : t("history.progressAuto", { name });
    case "estimate":
      return typeof after === "number"
        ? t("history.estimate", { name, value: formatDuration(after, t) })
        : t("history.estimateRemoved", { name });
    case "field": {
      // An own field (A15): its name, and the value in words as the server keeps it.
      const field = text(record(after)?.["name"]) ?? text(record(entry.before)?.["name"]) ?? "";
      const raw = record(after)?.["value"];
      const value =
        typeof raw === "number"
          ? new Intl.NumberFormat(locale).format(raw)
          : typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)
            ? formatDay(raw, locale)
            : text(raw);
      return value === null
        ? t("history.fieldCleared", { name, field })
        : t("history.field", { name, field, value });
    }
    case "milestone":
      return t(after === true ? "history.milestone" : "history.noMilestone", { name });
    case "recurrence":
      return t("history.recurrence", { name });
    case "cover": {
      // Before and after: the name of the attachment that is the cover (C15).
      const picture = text(after);
      return picture === null
        ? t("history.coverRemoved", { name })
        : t("history.cover", { name, picture });
    }
    case null:
      return t("history.changed", { name });
  }
}

/**
 * Where an entry came from when it was not done by hand (E3, E4, E5): a second sentence like
 * "Über den Button „Erledigt melden“." The name is missing when the reader does not see the
 * project of the button, rule or form.
 */
export function viaLine(entry: TaskHistoryEntry, t: TFunction): string | null {
  const via = entry.via;
  if (!via) return null;
  return via.name === null
    ? t(`history.via.${via.kind}Hidden`)
    : t(`history.via.${via.kind}`, { name: via.name });
}
