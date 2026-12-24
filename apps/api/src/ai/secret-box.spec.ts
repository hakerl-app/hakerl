import { describe, expect, it } from "vitest";

import { SecretBox, SecretBoxError } from "./secret-box.js";

// The API key of the AI is stored encrypted (rules "Sicherheit", K6): AES-256-GCM with a
// key from APP_SECRET. These tests pin what the storage relies on.

const APP_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
const KEY = "sk-ant-api03-beispiel-schluessel-nur-fuer-tests";

describe("SecretBox", () => {
  it("gives back what was sealed", () => {
    const box = new SecretBox(APP_SECRET, "ai-api-key");
    expect(box.open(box.seal(KEY))).toBe(KEY);
    expect(box.open(box.seal("Schlüssel mit Ümläuten ✓"))).toBe("Schlüssel mit Ümläuten ✓");
    expect(box.open(box.seal(""))).toBe("");
  });

  it("stores nothing readable and never the same value twice", () => {
    const box = new SecretBox(APP_SECRET, "ai-api-key");
    const first = box.seal(KEY);
    const second = box.seal(KEY);
    expect(first).not.toBe(second);
    for (const sealed of [first, second]) {
      expect(sealed).toMatch(/^v1\.[\w-]{16}\.[\w-]{22}\.[\w-]+$/);
      expect(sealed).not.toContain(KEY);
      expect(Buffer.from(sealed.split(".")[3] ?? "", "base64url").toString("utf8")).not.toContain(
        "sk-ant",
      );
    }
  });

  it("cannot be opened with another APP_SECRET", () => {
    const sealed = new SecretBox(APP_SECRET, "ai-api-key").seal(KEY);
    const other = new SecretBox(`${APP_SECRET}x`, "ai-api-key");
    expect(() => other.open(sealed)).toThrow(SecretBoxError);
  });

  it("cannot be opened for another purpose", () => {
    const sealed = new SecretBox(APP_SECRET, "ai-api-key").seal(KEY);
    expect(() => new SecretBox(APP_SECRET, "push-key").open(sealed)).toThrow(SecretBoxError);
  });

  it("notices every change to the stored value", () => {
    const box = new SecretBox(APP_SECRET, "ai-api-key");
    const sealed = box.seal(KEY);
    const [version, iv, tag, data] = sealed.split(".") as [string, string, string, string];
    const flip = (part: string) => {
      const bytes = Buffer.from(part, "base64url");
      bytes[0] = (bytes[0] ?? 0) ^ 1;
      return bytes.toString("base64url");
    };
    for (const changed of [
      [version, flip(iv), tag, data],
      [version, iv, flip(tag), data],
      [version, iv, tag, flip(data)],
      [version, iv, tag, data.slice(0, -4)],
    ]) {
      expect(() => box.open(changed.join("."))).toThrow(SecretBoxError);
    }
  });

  it("refuses values of an unknown form, without saying what is inside", () => {
    const box = new SecretBox(APP_SECRET, "ai-api-key");
    for (const value of [
      "",
      KEY,
      "v2.a.b.c",
      "v1.a.b",
      "v1.AAAA.BBBB.CCCC",
      "v1....",
      "v1.a.b.c.d",
    ]) {
      let message = "";
      try {
        box.open(value);
      } catch (error) {
        expect(error).toBeInstanceOf(SecretBoxError);
        message = (error as Error).message;
      }
      expect(message).not.toBe("");
      if (value) expect(message).not.toContain(value);
    }
  });
});
