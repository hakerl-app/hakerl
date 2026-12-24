import { inflateRawSync } from "node:zlib";

/**
 * A small reader for ZIP files, enough for an .xlsx (F3). It reads the central directory and
 * unpacks single entries on request, with hard limits against ZIP bombs: few entries, and
 * every entry is unpacked with a cap on its size, whatever its header claims. ZIP64,
 * encryption and methods other than "stored" and "deflate" are refused.
 */
export class ZipError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "ZipError";
  }
}

/** Entries a file may have; an .xlsx from Planner has about a dozen. */
const MAX_ENTRIES = 1000;
/** The end record is at most this far from the end (22 bytes and a comment of up to 64 kB). */
const END_SEARCH = 22 + 0xffff;

const END_RECORD = 0x06054b50;
const CENTRAL_HEADER = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;

interface Entry {
  readonly method: number;
  readonly flags: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
}

export class ZipReader {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly data: Buffer) {
    if (data.length < 22) throw new ZipError("too short");
    let end = -1;
    for (let at = data.length - 22; at >= Math.max(0, data.length - END_SEARCH); at--) {
      if (data.readUInt32LE(at) === END_RECORD) {
        end = at;
        break;
      }
    }
    if (end < 0) throw new ZipError("no end record");
    const count = data.readUInt16LE(end + 10);
    const size = data.readUInt32LE(end + 12);
    const offset = data.readUInt32LE(end + 16);
    if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
      throw new ZipError("zip64");
    }
    if (count > MAX_ENTRIES) throw new ZipError("too many entries");
    if (offset + size > end) throw new ZipError("central directory out of range");
    let at = offset;
    for (let index = 0; index < count; index++) {
      if (at + 46 > end || data.readUInt32LE(at) !== CENTRAL_HEADER) {
        throw new ZipError("broken central directory");
      }
      const flags = data.readUInt16LE(at + 8);
      const method = data.readUInt16LE(at + 10);
      const compressedSize = data.readUInt32LE(at + 20);
      const uncompressed = data.readUInt32LE(at + 24);
      const nameLength = data.readUInt16LE(at + 28);
      const extraLength = data.readUInt16LE(at + 30);
      const commentLength = data.readUInt16LE(at + 32);
      const localOffset = data.readUInt32LE(at + 42);
      const name = data.toString("utf8", at + 46, at + 46 + nameLength);
      this.entries.set(name, { method, flags, compressedSize, size: uncompressed, localOffset });
      at += 46 + nameLength + extraLength + commentLength;
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /**
   * The entry unpacked, at most `limit` bytes; more is refused, whatever the header said.
   * @returns null when there is no such entry
   */
  read(name: string, limit: number): Buffer | null {
    const entry = this.entries.get(name);
    if (!entry) return null;
    if ((entry.flags & 0x1) !== 0) throw new ZipError("encrypted");
    if (entry.size > limit) throw new ZipError("entry too large");
    const at = entry.localOffset;
    if (at + 30 > this.data.length || this.data.readUInt32LE(at) !== LOCAL_HEADER) {
      throw new ZipError("broken local header");
    }
    const start = at + 30 + this.data.readUInt16LE(at + 26) + this.data.readUInt16LE(at + 28);
    const stop = start + entry.compressedSize;
    if (stop > this.data.length) throw new ZipError("entry out of range");
    const raw = this.data.subarray(start, stop);
    if (entry.method === 0) {
      if (raw.length > limit) throw new ZipError("entry too large");
      return Buffer.from(raw);
    }
    if (entry.method !== 8) throw new ZipError("unknown method");
    try {
      // The cap holds whatever the header claims: a bomb stops at the limit.
      return inflateRawSync(raw, { maxOutputLength: limit });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      throw new ZipError(code === "ERR_BUFFER_TOO_LARGE" ? "entry too large" : "broken data");
    }
  }
}
