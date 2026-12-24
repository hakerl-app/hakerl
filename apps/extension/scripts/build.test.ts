import { inflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import tokens from "../../../design/tokens.json" with { type: "json" };
import { tokensCss } from "./tokens.ts";
import { crc32, zip } from "./zip.ts";

// The build of the extension (F7): its ZIP files and its colours.

/** The files of a ZIP file, read through its central directory. */
function unzip(file: Buffer): Map<string, Buffer> {
  const end = file.length - 22;
  expect(file.readUInt32LE(end)).toBe(0x06054b50);
  const count = file.readUInt16LE(end + 10);
  let at = file.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let index = 0; index < count; index += 1) {
    expect(file.readUInt32LE(at)).toBe(0x02014b50);
    const packedSize = file.readUInt32LE(at + 20);
    const size = file.readUInt32LE(at + 24);
    const nameLength = file.readUInt16LE(at + 28);
    const offset = file.readUInt32LE(at + 42);
    const name = file.toString("utf8", at + 46, at + 46 + nameLength);
    const localName = file.readUInt16LE(offset + 26);
    const start = offset + 30 + localName + file.readUInt16LE(offset + 28);
    const data = inflateRawSync(file.subarray(start, start + packedSize));
    expect(data.length).toBe(size);
    expect(crc32(data)).toBe(file.readUInt32LE(at + 16));
    files.set(name, data);
    at += 46 + nameLength;
  }
  return files;
}

describe("the ZIP files", () => {
  it("computes the CRC-32 of ZIP", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("packs the files so that they come out the same", () => {
    const manifest = new TextEncoder().encode('{"manifest_version":3}');
    const icon = new Uint8Array(Array.from({ length: 2000 }, (_, i) => i % 251));
    const packed = zip([
      { name: "manifest.json", data: manifest },
      { name: "icons/icon-16.png", data: icon },
      { name: "_locales/de/messages.json", data: new TextEncoder().encode("{}") },
    ]);
    const files = unzip(packed);
    expect([...files.keys()]).toEqual([
      "manifest.json",
      "icons/icon-16.png",
      "_locales/de/messages.json",
    ]);
    expect(files.get("manifest.json")?.toString()).toBe('{"manifest_version":3}');
    expect(new Uint8Array(files.get("icons/icon-16.png") ?? [])).toEqual(icon);
    // The same files give the same bytes.
    expect(zip([{ name: "manifest.json", data: manifest }])).toEqual(
      zip([{ name: "manifest.json", data: manifest }]),
    );
  });
});

describe("the colours", () => {
  it("takes Stahlblau from design/tokens.json, light and dark", () => {
    const css = tokensCss(tokens);
    expect(css).toContain("--accent: #1F5FD1;");
    expect(css).toContain("--on-accent: #FFFFFF;");
    expect(css).toContain("--soft-text: #1A4FB0;");
    expect(css).toContain("--track: #7A8592;");
    expect(css).toMatch(
      /@media \(prefers-color-scheme: dark\) \{\n {2}:root \{\n[^}]*--accent: #7AA7FF;/,
    );
  });
});
