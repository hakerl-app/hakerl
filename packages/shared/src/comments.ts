import { z } from "zod";

import type { UserSummary } from "./directory.js";

export const COMMENT_MAX = 5000;

/** A person named in a comment with "@Name". */
export interface CommentMention {
  readonly id: string;
  /** The name as it stands in the comment; it stays when the person is renamed later. */
  readonly name: string;
}

/** Comment on a task (A11): plain text with line breaks and mentions. */
export interface CommentInfo {
  readonly id: string;
  readonly taskId: string;
  readonly body: string;
  /** Null once the account that wrote it is deleted (I6). */
  readonly author: UserSummary | null;
  readonly mentions: readonly CommentMention[];
  readonly createdAt: string;
  /** Set when the author changed the text later. */
  readonly editedAt: string | null;
  /** The current user wrote the comment and may still change it. */
  readonly canEdit: boolean;
  /** The current user may remove the comment: its author, or the owner of the project. */
  readonly canDelete: boolean;
}

/**
 * Body of POST /api/tasks/:id/comments and PATCH /api/comments/:id. mentionIds lists the people
 * chosen with "@"; a mention only counts when "@Name" still stands in the text.
 */
export const commentRequestSchema = z.strictObject({
  body: z.string().trim().min(1).max(COMMENT_MAX),
  mentionIds: z.array(z.uuid()).max(50).optional(),
});
export type CommentRequest = z.infer<typeof commentRequestSchema>;

/** A stretch of comment text; `mention` is set where a person is named. */
export interface CommentPart {
  readonly text: string;
  readonly mention: boolean;
}

/**
 * Cuts a comment into plain text and mentions ("@Name"), for highlighting.
 * Example: splitMentions("Hallo @Max Steiner!", ["Max Steiner"])
 *   → [{ text: "Hallo " }, { text: "@Max Steiner", mention: true }, { text: "!" }]
 */
export function splitMentions(body: string, names: readonly string[]): CommentPart[] {
  // Longest name first, so that "@Max Steiner" wins over "@Max".
  const tokens = [...new Set(names)]
    .filter((name) => name.length > 0)
    .sort((a, b) => b.length - a.length)
    .map((name) => `@${name}`);
  const parts: CommentPart[] = [];
  let plain = "";
  let index = 0;
  while (index < body.length) {
    const token =
      body[index] === "@"
        ? tokens.find((candidate) => body.startsWith(candidate, index))
        : undefined;
    if (token) {
      if (plain) parts.push({ text: plain, mention: false });
      plain = "";
      parts.push({ text: token, mention: true });
      index += token.length;
    } else {
      plain += body[index] ?? "";
      index += 1;
    }
  }
  if (plain) parts.push({ text: plain, mention: false });
  return parts;
}
