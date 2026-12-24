import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** A stored secret cannot be read: APP_SECRET changed, or the stored value is damaged. */
export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretBoxError";
  }
}

/**
 * Encrypts small secrets before they go into the database (the Anthropic API key, K6).
 *
 * AES-256-GCM with a key derived from APP_SECRET (HKDF-SHA256). The purpose separates the
 * keys: a value sealed for one purpose cannot be opened for another. Every value gets a
 * fresh random nonce, so the same secret never looks the same twice. The stored form is
 * "v1.<nonce>.<tag>.<data>", each part base64url.
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(appSecret: string, purpose: string) {
    this.key = Buffer.from(hkdfSync("sha256", appSecret, Buffer.alloc(0), purpose, 32));
  }

  seal(plain: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return [
      VERSION,
      ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")),
    ].join(".");
  }

  /** The secret behind a stored value. Throws SecretBoxError when it cannot be read. */
  open(sealed: string): string {
    const [version, ...parts] = sealed.split(".");
    const [iv, tag, data] = parts.map((part) => Buffer.from(part, "base64url"));
    if (
      version !== VERSION ||
      parts.length !== 3 ||
      !iv ||
      !tag ||
      !data ||
      iv.length !== IV_BYTES ||
      tag.length !== TAG_BYTES
    ) {
      throw new SecretBoxError("The stored secret has an unknown form");
    }
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    } catch {
      // Never the cause: it could carry parts of the key material into a log.
      throw new SecretBoxError("The stored secret cannot be read with this APP_SECRET");
    }
  }
}
