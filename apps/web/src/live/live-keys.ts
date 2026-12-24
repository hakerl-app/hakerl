import type { LiveEvent } from "@hakerl/shared";
import type { QueryKey } from "@tanstack/react-query";

/**
 * Which data to load again for a live event (D6). The keys are prefixes: ["task", id] also
 * holds the comments, files and reminders of the task. Only queries that something on the
 * screen uses are loaded at once; the others when they are next needed.
 */
export function keysFor(event: LiveEvent): QueryKey[] {
  switch (event.type) {
    case "hello":
      return [];
    case "project":
      return [
        ["board", event.projectId],
        // The own fields of the project (A15).
        ["project", event.projectId, "fields"],
        // Its buttons (E4), rules (E3) and form (E5).
        ["project", event.projectId, "buttons"],
        ["project", event.projectId, "rules"],
        ["project", event.projectId, "form"],
        // Its notes (C19).
        ["project", event.projectId, "notes"],
        ["archive", event.projectId],
        ["trash", event.projectId],
        // Mein Tag, the views, the search and their counters show tasks of every project.
        ["views"],
        // The AI switch of a project shows in its tasks (K8).
        ["ai", "project", event.projectId],
        ["ai", "status"],
        ...(event.taskIds ?? []).map((id) => ["task", id]),
      ];
    case "projects":
      // A share that ends hides the notifications about the project: the bell changes too.
      return [
        ["projects"],
        ["folders"],
        // What the sidebar pins, and the names of the projects of saved filters.
        ["favorites"],
        ["saved-filters"],
        ["views"],
        ["board"],
        ["task"],
        ["ai", "status"],
        ["notifications"],
      ];
    case "labels":
      return [["labels"], ["board"], ["task"], ["views"]];
    case "customers":
      return [["customers"], ["projects"], ["board"], ["task"], ["views"]];
    case "templates":
      return [["templates"]];
    case "settings":
      // Settings of the admins (F2, F6): their pages, the list of users, the login page and
      // the own address for mails, which comes from the mailbox.
      return [["admin"], ["auth", "options"], ["mail-address"]];
    case "notifications":
      // Who is asked for an approval (D13) hears of it this way: "Mein Tag" lists it.
      return [["notifications"], ["views", "approvals"]];
    case "me":
      return [
        ["auth", "me"],
        // The own access tokens, calendar subscription and webhooks (F4, F5).
        ["api-tokens"],
        // The connection to Microsoft and the own address for mails (F2, F6).
        ["auth", "microsoft"],
        // The own passkeys (I13).
        ["auth", "passkeys"],
        ["mail-address"],
        ["calendar-feed"],
        // Calendars of other programs (F8).
        ["external-calendars"],
        ["webhooks"],
        ["views"],
        ["folders"],
        ["favorites"],
        ["saved-filters"],
        ["templates"],
        ["notifications"],
        ["task"],
      ];
  }
}

/**
 * The boards a key covers, for waiting while a card of one of them is in the hand: a project
 * id, "my-day", or "*" for every board.
 */
export function boardsOf(key: QueryKey): string[] {
  if (key[0] === "board") return typeof key[1] === "string" ? [key[1]] : ["*"];
  // All views, "Mein Tag" and the matrix (B10): a row in the hand stays where it is.
  if (key[0] === "views" && key[1] === undefined) return ["my-day", "matrix"];
  if (key[0] === "views" && key[1] === "my-day") return ["my-day"];
  if (key[0] === "views" && key[1] === "matrix") return ["matrix"];
  return [];
}
