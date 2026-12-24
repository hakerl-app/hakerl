import { z } from "zod";

// Real time (D6): the server tells the browsers of everybody concerned that something changed.
// The browser then asks the API again, which checks the rights itself. An event carries ids
// only, never titles or texts (spec 4.1).

/** Where the browser opens the live connection, on its own origin. */
export const LIVE_PATH = "/api/live";

/** Why the server closed the live connection. The browser does not try again after these. */
export const LIVE_CLOSE = {
  /** No valid session (any more): signed out, session ended, expired or account blocked. */
  UNAUTHENTICATED: 4401,
  /** A foreign or missing origin, or the session may not be used yet (password, 2FA). */
  FORBIDDEN: 4403,
  /** Too many connections of one user at once. */
  TOO_MANY: 4429,
} as const;

/** The most live connections one user may have open at once, over all tabs and devices. */
export const LIVE_MAX_CONNECTIONS = 20;

/**
 * The header with the id of the browser tab a request comes from. An event carries it back as
 * `origin`, so that the tab that made a change does not load its own change once more.
 */
export const TAB_HEADER = "x-hakerl-tab";
/** What a tab id may look like. */
export const TAB_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

const origin = z.string().regex(TAB_ID_PATTERN).nullable();
const id = z.uuid();

/** What the server sends over the live connection. Ids only, never a title or a text. */
export const liveEventSchema = z.discriminatedUnion("type", [
  /** The connection is open and signed in. */
  z.strictObject({ type: z.literal("hello") }),
  /**
   * Something on the board or the list of a project changed: tasks, columns, checklists,
   * comments, files. With `taskIds` the tasks concerned, as far as they are known.
   */
  z.strictObject({
    type: z.literal("project"),
    projectId: id,
    taskIds: z.array(id).optional(),
    origin,
  }),
  /** The projects and lists the user can see, or their names or folders, changed. */
  z.strictObject({ type: z.literal("projects"), origin }),
  /** The labels changed. */
  z.strictObject({ type: z.literal("labels"), origin }),
  /** The customers changed. */
  z.strictObject({ type: z.literal("customers"), origin }),
  /** The templates every user sees changed (E1, E2). */
  z.strictObject({ type: z.literal("templates"), origin }),
  /**
   * Settings of the admins changed (F2, F6): the sign-in with Microsoft, the mailbox for
   * tasks, the connection of an account. The pages of the admins load them again, everybody
   * the own address for mails.
   */
  z.strictObject({ type: z.literal("settings"), origin }),
  /** Something of the user's own changed in another tab: "Mein Tag", folders, reminders. */
  z.strictObject({ type: z.literal("me"), origin }),
  /** New notifications for the user, or their state changed. */
  z.strictObject({ type: z.literal("notifications"), origin }),
]);
export type LiveEvent = z.infer<typeof liveEventSchema>;
