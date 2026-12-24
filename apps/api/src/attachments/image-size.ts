import type { CoverType } from "@hakerl/shared";

/**
 * Type and size of a picture from its first bytes and its header, without decoding it (C15,
 * plan step 8): PNG (IHDR), JPEG (SOFn, also progressive) and WebP (VP8, VP8L,
 * VP8X). The type comes from the bytes alone, never from a header of the request.
 */

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");

/** The type of a picture by its first bytes, or null for anything else. */
export function pictureType(bytes: Buffer): CoverType | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** Width and height from the header of a picture of the given type, or null when unreadable. */
export function pictureSize(bytes: Buffer, type: CoverType): PictureSize | null {
  switch (type) {
    case "image/png":
      return pngSize(bytes);
    case "image/jpeg":
      return jpegSize(bytes);
    case "image/webp":
      return webpSize(bytes);
  }
}

function pngSize(bytes: Buffer): PictureSize | null {
  // Signature (8), then the first chunk: length (4), "IHDR" (4), width (4), height (4).
  if (bytes.length < 24 || bytes.subarray(12, 16).toString("latin1") !== "IHDR") return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The markers that start a frame and carry its size: SOF0 to SOF15 without DHT, JPG and DAC. */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function jpegSize(bytes: Buffer): PictureSize | null {
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    // Fill bytes: any number of 0xff before a marker.
    while (at < bytes.length && bytes[at] === 0xff) at += 1;
    const marker = bytes[at];
    if (marker === undefined) return null;
    at += 1;
    // Markers without a length: restart markers, TEM and a second start of image.
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
    // The pictures data starts, or the image ends, before a frame header: unreadable.
    if (marker === 0xda || marker === 0xd9) return null;
    if (at + 2 > bytes.length) return null;
    const length = bytes.readUInt16BE(at);
    if (length < 2) return null;
    if (SOF.has(marker)) {
      // Length (2), precision (1), height (2), width (2).
      if (at + 7 > bytes.length) return null;
      return { width: bytes.readUInt16BE(at + 5), height: bytes.readUInt16BE(at + 3) };
    }
    at += length;
  }
  return null;
}

function webpSize(bytes: Buffer): PictureSize | null {
  if (bytes.length < 30) return null;
  const chunk = bytes.subarray(12, 16).toString("latin1");
  if (chunk === "VP8 ") {
    // Frame tag (3) and the start code 9d 01 2a, then width and height in 14 bits each.
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    // The signature 0x2f, then width - 1 and height - 1 in 14 bits each.
    if (bytes[20] !== 0x2f) return null;
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") {
    // Flags (1), reserved (3), then width - 1 and height - 1 in 24 bits each.
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  return null;
}
