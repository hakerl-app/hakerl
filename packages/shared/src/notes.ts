import { z } from "zod";

import type { UserSummary } from "./directory.js";
import type { ProjectRole } from "./projects.js";

// Notes (C19): pages of text of a project or list, linked with tasks. Reading and changing
// follow the project (spec 4.24).

export const NOTE_TITLE_MAX = 200;
export const NOTE_BODY_MAX = 50_000;
export const NOTES_PER_PROJECT = 200;
export const TASKS_PER_NOTE = 50;

/** A note in the list of a project. */
export interface NoteSummary {
  readonly id: string;
  readonly title: string;
  /** The beginning of the text, without line breaks; may be empty. */
  readonly excerpt: string;
  readonly updatedAt: string;
  /** Null once the account is deleted (I6). */
  readonly updatedBy: UserSummary | null;
}

/** A task that a note is linked with; only those the reader sees. */
export interface NoteTask {
  readonly id: string;
  readonly title: string;
  readonly done: boolean;
}

export interface NoteInfo {
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly role: ProjectRole;
  readonly title: string;
  /** Markdown. */
  readonly body: string;
  /** Counts every change of title or text; a change names the version it started from. */
  readonly version: number;
  readonly createdAt: string;
  readonly createdBy: UserSummary | null;
  readonly updatedAt: string;
  readonly updatedBy: UserSummary | null;
  readonly tasks: readonly NoteTask[];
}

/** A note as the view of a task names it. */
export interface TaskNote {
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly title: string;
}

export interface TrashedNote {
  readonly id: string;
  readonly title: string;
  readonly deletedAt: string;
  readonly purgeAt: string;
}

/** A note the search found (G1). */
export interface NoteHit extends TaskNote {
  /** A stretch of the text around the hit, marked as for tasks; null when only the title matched. */
  readonly snippet: string | null;
}

const title = z.string().trim().min(1).max(NOTE_TITLE_MAX);
const body = z.string().max(NOTE_BODY_MAX);

/** Body of POST /api/projects/:id/notes. */
export const createNoteSchema = z.strictObject({ title, body: body.default("") });
export type CreateNoteRequest = z.infer<typeof createNoteSchema>;

/** Body of PATCH /api/notes/:id. Refused when `version` is no longer the current one. */
export const updateNoteSchema = z
  .strictObject({ version: z.int().min(1), title: title.optional(), body: body.optional() })
  .refine((change) => change.title !== undefined || change.body !== undefined, {
    error: "nothing to change",
  });
export type UpdateNoteRequest = z.infer<typeof updateNoteSchema>;
