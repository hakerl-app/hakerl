import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

// Time-based one-time passwords (RFC 6238) as authenticator apps make them: HMAC-SHA1, a new
// code every 30 seconds, six digits. Written out here with node:crypto: the whole of it is
// two short functions, and a second factor should not hang on a package from elsewhere.

/** Seconds a code is valid for. */
export const TOTP_PERIOD_SECONDS = 30;
const DIGITS = 6;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Bytes as base32 without padding (RFC 4648), the form authenticator apps take a secret in. */
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let text = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += BASE32.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) text += BASE32.charAt((value << (5 - bits)) & 31);
  return text;
}

/** The bytes of a base32 text; blanks and case do not count. Throws on any other character. */
export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of text.toUpperCase().replaceAll(/[\s=]/g, "")) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new RangeError("Not a base32 text");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** A new secret for one account: 160 random bits, as base32 (32 characters). */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** The number of the 30-second step an instant lies in. */
export function totpStep(now: Date): number {
  return Math.floor(now.getTime() / 1000 / TOTP_PERIOD_SECONDS);
}

/** The six digits of a secret for one step (RFC 4226, section 5.3). */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = (digest.at(-1) ?? 0) & 15;
  const number = digest.readUInt32BE(offset) & 0x7fff_ffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, "0");
}

/**
 * Checks a code against a secret. A code counts for its own step and for the one before and
 * after, so that a clock that is half a minute off still works.
 *
 * @param after the last step a code was accepted for; a code for that step or an earlier one
 *   is refused, so that a code that was seen cannot be used a second time
 * @returns the step the code belongs to, or null when it is wrong or used up
 */
export function verifyTotp(
  secret: string,
  code: string,
  now: Date,
  after: number | null = null,
): number | null {
  const given = code.replaceAll(/\s/g, "");
  if (!/^\d{6}$/.test(given)) return null;
  const current = totpStep(now);
  for (const step of [current, current - 1, current + 1]) {
    if (after !== null && step <= after) continue;
    const expected = Buffer.from(totpCode(secret, step));
    if (timingSafeEqual(expected, Buffer.from(given))) return step;
  }
  return null;
}

/** What an authenticator app reads from the QR code (the "otpauth" form all of them know). */
export function otpauthUri(secret: string, account: string, issuer = "Hakerl"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const query = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/** Letters and digits that are not mistaken for one another when read off paper. */
const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** A recovery code: ten characters in two groups, e.g. "k7m2p-x9rqa" (about 49 bits). */
export function newRecoveryCode(): string {
  const chars = Array.from({ length: 10 }, () =>
    CODE_ALPHABET.charAt(randomInt(CODE_ALPHABET.length)),
  );
  return `${chars.slice(0, 5).join("")}-${chars.slice(5).join("")}`;
}

/** A recovery code as it is compared: lower case, without blanks and hyphens. */
export function normalizeRecoveryCode(code: string): string {
  return code.toLowerCase().replaceAll(/[\s-]/g, "");
}

/** What is stored of a recovery code: its SHA-256. The code itself is shown once. */
export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(normalizeRecoveryCode(code)).digest("hex");
}
