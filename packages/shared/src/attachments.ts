import { z } from "zod";

import type { UserSummary } from "./directory.js";

/**
 * File types a task may carry (A10): extension → content type the API stores and sends.
 * The type follows from the extension alone; what the browser claims is ignored. Types that
 * can run script in the browser (HTML, SVG) are left out on purpose.
 */
export const ATTACHMENT_TYPES: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  txt: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  rtf: "application/rtf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  zip: "application/zip",
  "7z": "application/x-7z-compressed",
  eml: "message/rfc822",
  msg: "application/vnd.ms-outlook",
};

/** Pictures the browser shows inside the page. Everything else is offered as a download. */
const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export const ATTACHMENT_NAME_MAX = 200;
/** The longest address of a link. */
export const LINK_URL_MAX = 2000;

/** Lower-case extension without the dot; empty when the name has none. */
export function attachmentExtension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot <= 0 || dot === fileName.length - 1 ? "" : fileName.slice(dot + 1).toLowerCase();
}

/** Content type of an allowed file, or null when the type is not allowed. */
export function attachmentContentType(fileName: string): string | null {
  const extension = attachmentExtension(fileName);
  return Object.hasOwn(ATTACHMENT_TYPES, extension) ? (ATTACHMENT_TYPES[extension] ?? null) : null;
}

export function isInlineImage(contentType: string | null): boolean {
  return contentType !== null && INLINE_IMAGE_TYPES.has(contentType);
}

/**
 * File name as it is stored: no folders, no control characters, at most ATTACHMENT_NAME_MAX
 * characters with the extension kept. Empty when nothing usable is left.
 */
export function cleanFileName(raw: string): string {
  const base = (raw.split(/[\\/]/).pop() ?? "")
    // eslint-disable-next-line no-control-regex -- control characters are exactly what goes
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  if (base.length <= ATTACHMENT_NAME_MAX) return base;
  const extension = attachmentExtension(base);
  const tail = extension ? `.${extension}` : "";
  return `${base.slice(0, ATTACHMENT_NAME_MAX - tail.length)}${tail}`;
}

export const ATTACHMENT_KINDS = ["FILE", "LINK"] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/** File or link on a task (A10). */
export interface AttachmentInfo {
  readonly id: string;
  readonly kind: AttachmentKind;
  /** File name, or the title of a link. */
  readonly name: string;
  /** Links only: the address. */
  readonly url: string | null;
  /** Files only. */
  readonly contentType: string | null;
  /** Files only: size in bytes. */
  readonly size: number | null;
  /** True for a picture the browser may show inside the page. */
  readonly image: boolean;
  /** Null once the account that added it is deleted (I6). */
  readonly creator: UserSummary | null;
  readonly createdAt: string;
  /** True for the cover picture of its task (C15). */
  readonly cover?: boolean;
}

/**
 * Pictures that can be the cover of a card (C15): PNG, JPEG and WebP. No GIF, which would run
 * on the board, and no HEIC, which the browser cannot draw.
 */
export const COVER_SOURCE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
/** What the small file of a cover may be: the browser writes WebP, JPEG where it cannot. */
export const COVER_TYPES = ["image/webp", "image/jpeg", "image/png"] as const;
export type CoverType = (typeof COVER_TYPES)[number];
/** The small file of a cover: at most 256 kB and 640 px on each side. */
export const COVER_MAX_BYTES = 256 * 1024;
export const COVER_MAX_PX = 640;

/** Whether an attachment of this type can be chosen as the cover of its task. */
export function isCoverSource(contentType: string | null): boolean {
  return COVER_SOURCE_TYPES.some((type) => type === contentType);
}

/** Answer of GET /api/attachments/limits. */
export interface AttachmentLimits {
  readonly maxBytes: number;
  /** Allowed extensions, lower case, without the dot. */
  readonly extensions: readonly string[];
}

/**
 * True for an address a browser opens as a web page: http or https with a host. The host may
 * be a name on the internet, a name in the local network ("intranet", "nas:5000") or an IP
 * address. "javascript:", "data:", "file:" and the like are not web addresses.
 */
export function isWebAddress(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
  } catch {
    return false;
  }
}

/** Body of POST /api/tasks/:id/links. */
export const createLinkRequestSchema = z.strictObject({
  url: z
    .string()
    .trim()
    .max(LINK_URL_MAX)
    .refine(isWebAddress, { error: "must be an http(s) address" }),
  title: z.string().trim().min(1).max(ATTACHMENT_NAME_MAX).optional(),
});
export type CreateLinkRequest = z.infer<typeof createLinkRequestSchema>;
