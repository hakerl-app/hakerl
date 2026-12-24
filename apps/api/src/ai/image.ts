import type { Readable } from "node:stream";

import { AI_IMAGE_MAX_BYTES, type AiImageType } from "@hakerl/shared";

import { ApiError } from "../common/api-error.js";

/**
 * The type of a picture by its first bytes, not by its name or by what the browser says
 * (K13): PNG, JPEG or WebP. Anything else is null.
 */
export function imageTypeOf(head: Buffer): AiImageType | null {
  if (head.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (head.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (
    head.subarray(0, 4).toString("latin1") === "RIFF" &&
    head.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

const tooLarge = () =>
  new ApiError(413, "FILE_TOO_LARGE", "The image is too large", { maxBytes: AI_IMAGE_MAX_BYTES });

/**
 * Reads a picture from the body of the request into memory: it is never written to disk,
 * so nothing of it stays behind (K13). More than 5 MB is refused, as soon as it shows.
 *
 * @param length the length the request announces, if any
 */
export async function readImage(body: Readable, length: number | undefined): Promise<Buffer> {
  if (length !== undefined && length > AI_IMAGE_MAX_BYTES) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += piece.length;
    if (size > AI_IMAGE_MAX_BYTES) {
      body.destroy();
      throw tooLarge();
    }
    chunks.push(piece);
  }
  return Buffer.concat(chunks);
}
