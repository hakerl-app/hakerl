import { z } from "zod";

import { isWebAddress, LINK_URL_MAX } from "./attachments.js";
import { fitDescription, fitTitle } from "./paste-lines.js";
import type { Language } from "./language.js";
import { parseQuickEntry } from "./quick-entry.js";
import { DESCRIPTION_MAX, type TaskPriority } from "./tasks.js";

/**
 * Quick capture from a phone (H3, spec 4.18): what another app shares, as Android
 * hands it to the installed app (title, text, address) and as a shortcut on an iPhone sends
 * it. One share always makes exactly one task, in the user's own inbox.
 */
export const SHARE_TITLE_MAX = 1000;
export const SHARE_TEXT_MAX = DESCRIPTION_MAX;
export const SHARE_URL_MAX = LINK_URL_MAX;

/** No NUL anywhere: the database and many tools would cut the text there. */
const withoutNul = (value: string) => !value.includes("\u0000");

const shareFields = {
  title: z.string().trim().max(SHARE_TITLE_MAX).refine(withoutNul).optional(),
  text: z.string().max(SHARE_TEXT_MAX).refine(withoutNul).optional(),
  /** Only http and https; an empty address counts as none. */
  url: z
    .string()
    .trim()
    .max(SHARE_URL_MAX)
    .refine((value) => value === "" || isWebAddress(value), { error: "not a web address" })
    .optional(),
};

const notEmpty = (input: {
  title?: string | undefined;
  text?: string | undefined;
  url?: string | undefined;
}) => [input.title, input.text, input.url].some((value) => (value ?? "").trim() !== "");

/** What was shared; every field is voluntary, but at least one is not empty. */
export const shareInputSchema = z
  .strictObject(shareFields)
  .refine(notEmpty, { error: "Nothing was shared" });
export type ShareInput = z.infer<typeof shareInputSchema>;

/** Body of POST /api/inbox/tasks (H3): what was shared, and whether to read day and priority. */
export const shareTaskRequestSchema = z
  .strictObject({ ...shareFields, parse: z.boolean().default(false) })
  .refine(notEmpty, { error: "Nothing was shared" });
export type ShareTaskRequest = z.infer<typeof shareTaskRequestSchema>;

/**
 * The task a share becomes: the title is the shared title, else the first line of the text,
 * else the address, cut to 300 characters. The description holds the rest of the text, the
 * whole title where it had to be cut, and the address on a line of its own unless the text
 * already holds it; at most 20 000 characters.
 */
export function taskFromShare(input: {
  title?: string | undefined;
  text?: string | undefined;
  url?: string | undefined;
}): { title: string; description: string | null } {
  const title = (input.title ?? "").trim();
  const text = (input.text ?? "").replace(/\r\n?/g, "\n").trim();
  const url = (input.url ?? "").trim();
  let headline: string;
  let rest: string;
  if (title) {
    headline = title;
    rest = text;
  } else if (text) {
    const [first = "", ...others] = text.split("\n");
    headline = first.trim();
    rest = others.join("\n").trim();
  } else {
    headline = url;
    rest = "";
  }
  const fitted = fitTitle(headline);
  const parts = [
    ...(fitted.cut ? [headline] : []),
    ...(rest ? [rest] : []),
    ...(url && url !== headline && !text.includes(url) ? [url] : []),
  ];
  return {
    title: fitted.text,
    description: parts.length > 0 ? fitDescription(parts.join("\n\n")).text : null,
  };
}

/** The new task of POST /api/inbox/tasks, in the fields of POST /api/projects/:id/tasks. */
export interface ShareTaskBody {
  title: string;
  description?: string;
  due?: { date: string; time: string | null };
  priority?: TaskPriority;
}

/**
 * The task a shortcut makes (H3): `taskFromShare`, and with `parse` the title read by the quick
 * entry (B4) for day, time and priority. Shared text never names a project or a person: it
 * should neither change where the task goes nor make anyone responsible. A title that would be
 * empty once read stays as it was.
 */
export function shareTaskBody(
  request: ShareTaskRequest,
  /** Today and now on the clocks of the user ("YYYY-MM-DD", "HH:MM"), and their language (J8). */
  clock: { today: string; now: string; language: Language },
): ShareTaskBody {
  const { title, description } = taskFromShare(request);
  const entry = request.parse
    ? parseQuickEntry(title, { ...clock, projects: [], people: [] })
    : null;
  const read = entry && entry.title.trim() !== "" ? entry : null;
  return {
    title: read ? read.title : title,
    ...(description ? { description } : {}),
    ...(read?.due ? { due: { date: read.due.date, time: read.due.time } } : {}),
    ...(read?.priority ? { priority: read.priority } : {}),
  };
}
