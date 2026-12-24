import { describe, expect, it } from "vitest";

import {
  base32Decode,
  base32Encode,
  hashRecoveryCode,
  newRecoveryCode,
  newTotpSecret,
  otpauthUri,
  totpCode,
  totpStep,
  verifyTotp,
} from "./totp.js";

// The secret of the test vectors in RFC 6238, appendix B: the ASCII text "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));
const at = (seconds: number) => new Date(seconds * 1000);

describe("one-time passwords (I4, RFC 6238)", () => {
  it("writes and reads base32 as authenticator apps do", () => {
    expect(RFC_SECRET).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Encode(Buffer.from("f"))).toBe("MY");
    expect(base32Encode(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    expect(base32Decode("MZXW6YTBOI").toString()).toBe("foobar");
    // As people type it: lower case, in groups.
    expect(base32Decode("gezd gnbv gy3t qojq").toString()).toBe("1234567890");
    expect(() => base32Decode("GEZD1")).toThrow(RangeError);
  });

  it("gives the codes of the standard's test vectors", () => {
    // The last six of the eight digits the RFC lists for SHA-1.
    for (const [seconds, code] of [
      [59, "287082"],
      [1_111_111_109, "081804"],
      [1_111_111_111, "050471"],
      [1_234_567_890, "005924"],
      [2_000_000_000, "279037"],
    ] as const) {
      expect(totpCode(RFC_SECRET, totpStep(at(seconds)))).toBe(code);
    }
  });

  it("accepts the code of this half minute, the one before and the one after", () => {
    const now = at(1_111_111_111);
    const step = totpStep(now);
    expect(verifyTotp(RFC_SECRET, "050471", now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 2), now)).toBeNull();
    // As people type it: with a blank in the middle.
    expect(verifyTotp(RFC_SECRET, "050 471", now)).toBe(step);
    for (const wrong of ["050472", "50471", "0504711", "abcdef", ""]) {
      expect(verifyTotp(RFC_SECRET, wrong, now)).toBeNull();
    }
  });

  it("refuses a code that was used already, and every older one", () => {
    const now = at(1_111_111_111);
    const step = totpStep(now);
    expect(verifyTotp(RFC_SECRET, "050471", now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now, step)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, "050471", now, step - 1)).toBe(step);
  });

  it("makes secrets of 160 bits and the address an app reads from the QR code", () => {
    const secret = newTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(newTotpSecret()).not.toBe(secret);
    expect(otpauthUri(RFC_SECRET, "anna.kern@example.com")).toBe(
      "otpauth://totp/Hakerl:anna.kern%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Hakerl&algorithm=SHA1&digits=6&period=30",
    );
  });

  it("makes recovery codes that read well and compare without regard to how they are typed", () => {
    const code = newRecoveryCode();
    expect(code).toMatch(/^[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{5}$/);
    expect(hashRecoveryCode(code)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRecoveryCode(code.toUpperCase().replace("-", " "))).toBe(hashRecoveryCode(code));
    expect(hashRecoveryCode(newRecoveryCode())).not.toBe(hashRecoveryCode(code));
  });
});
