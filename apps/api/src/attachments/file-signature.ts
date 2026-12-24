/** Leading bytes of the picture types that are shown inside the page. */
const SIGNATURES: Readonly<Record<string, (head: Buffer) => boolean>> = {
  "image/png": (head) => head.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
  "image/jpeg": (head) => head.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")),
  "image/gif": (head) => ["GIF87a", "GIF89a"].includes(head.subarray(0, 6).toString("latin1")),
  "image/webp": (head) =>
    head.subarray(0, 4).toString("latin1") === "RIFF" &&
    head.subarray(8, 12).toString("latin1") === "WEBP",
};

/**
 * False when a file claims to be a picture by its name but does not start like one. Types
 * that are only offered as a download are not inspected.
 */
export function matchesSignature(contentType: string, head: Buffer): boolean {
  const check = SIGNATURES[contentType];
  return check ? check(head) : true;
}
