import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createReadStream, createWriteStream, type ReadStream } from "node:fs";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { finished } from "node:stream/promises";

import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";

import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";

/** Thrown by receive() when the stream holds more bytes than allowed. */
export class TooLargeError extends Error {}

export interface StoredFile {
  /** Name of the file in the attachments folder. */
  readonly key: string;
  readonly size: number;
  /** The first bytes, enough to recognise a file signature. */
  readonly head: Buffer;
}

const KEY = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HEAD_BYTES = 16;

/**
 * The attachments folder (A10). Files get a random name; the name the user gave lives only in
 * the database. Nothing here checks rights: callers do that before they ask for a file.
 */
@Injectable()
export class AttachmentsStorage implements OnModuleInit {
  private readonly dir: string;

  constructor(@Inject(ENV) env: Env) {
    this.dir = resolve(env.ATTACHMENTS_DIR);
  }

  /** Fails at start when the folder cannot be created, e.g. a volume without write access. */
  async onModuleInit(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
  }

  /**
   * Writes a stream to a new file and stops with TooLargeError after maxBytes. The source is
   * left open on failure so that the HTTP answer can still be sent; a partial file is removed.
   */
  async receive(source: Readable, maxBytes: number): Promise<StoredFile> {
    const key = randomUUID();
    const path = this.path(key);
    const out = createWriteStream(path, { flags: "wx", mode: 0o600 });
    // A write can fail at any time (disk full, folder gone). Without a listener that is always
    // there, Node would treat the error as uncaught and end the whole process.
    let failure: Error | undefined;
    out.on("error", (error) => {
      failure = error;
    });
    let size = 0;
    let head: Buffer = Buffer.alloc(0);
    try {
      const chunks = source.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>;
      for await (const chunk of chunks) {
        if (failure) throw failure;
        size += chunk.length;
        if (size > maxBytes) throw new TooLargeError();
        if (head.length < HEAD_BYTES) head = Buffer.concat([head, chunk]).subarray(0, HEAD_BYTES);
        if (!out.write(chunk)) await once(out, "drain");
      }
      if (failure) throw failure;
      out.end();
      await finished(out);
      return { key, size, head };
    } catch (error) {
      out.destroy();
      await rm(path, { force: true });
      throw error;
    }
  }

  /** Writes bytes held in memory to a new file, e.g. the small copy of a cover (C15). */
  async store(bytes: Buffer): Promise<string> {
    const key = randomUUID();
    await writeFile(this.path(key), bytes, { flag: "wx", mode: 0o600 });
    return key;
  }

  open(key: string): ReadStream {
    return createReadStream(this.path(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  /** Names of the stored files that were last written before the given time. */
  async keysOlderThan(before: Date): Promise<string[]> {
    const keys: string[] = [];
    for (const name of await readdir(this.dir)) {
      if (!KEY.test(name)) continue;
      const info = await stat(join(this.dir, name)).catch(() => null);
      if (info && info.mtimeMs < before.getTime()) keys.push(name);
    }
    return keys;
  }

  private path(key: string): string {
    if (!KEY.test(key)) throw new Error("Invalid storage key");
    return join(this.dir, key);
  }
}
