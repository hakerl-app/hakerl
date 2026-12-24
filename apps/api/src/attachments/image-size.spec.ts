import { describe, expect, it } from "vitest";

import { jpeg, png, webp } from "../../test/pictures.js";
import { pictureSize, pictureType } from "./image-size.js";

// Type and size of a cover from its header (C15): what the server checks before it keeps the
// small file of a cover. Test pictures are built byte by byte.

describe("the type of a picture from its bytes (C15)", () => {
  it("knows PNG, JPEG and WebP, and nothing else", () => {
    expect(pictureType(png(1, 1))).toBe("image/png");
    expect(pictureType(jpeg(1, 1))).toBe("image/jpeg");
    expect(pictureType(webp("VP8X", 1, 1))).toBe("image/webp");
    expect(pictureType(Buffer.from("GIF89a\x01\x00\x01\x00", "latin1"))).toBeNull();
    expect(pictureType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(pictureType(Buffer.from("<html><body>x</body></html>"))).toBeNull();
    expect(pictureType(Buffer.alloc(0))).toBeNull();
  });
});

describe("the size of a picture from its header (C15)", () => {
  it("reads PNG, baseline and progressive JPEG, and the three kinds of WebP", () => {
    expect(pictureSize(png(640, 480), "image/png")).toEqual({ width: 640, height: 480 });
    expect(pictureSize(png(20_000, 20_000), "image/png")).toEqual({
      width: 20_000,
      height: 20_000,
    });
    expect(pictureSize(jpeg(641, 1), "image/jpeg")).toEqual({ width: 641, height: 1 });
    expect(pictureSize(jpeg(320, 200, 0xc2), "image/jpeg")).toEqual({ width: 320, height: 200 });
    expect(pictureSize(webp("VP8 ", 300, 200), "image/webp")).toEqual({ width: 300, height: 200 });
    expect(pictureSize(webp("VP8L", 640, 1), "image/webp")).toEqual({ width: 640, height: 1 });
    expect(pictureSize(webp("VP8X", 4000, 3000), "image/webp")).toEqual({
      width: 4000,
      height: 3000,
    });
  });

  it("gives up on a header it cannot read", () => {
    expect(pictureSize(png(1, 1).subarray(0, 20), "image/png")).toBeNull();
    expect(pictureSize(Buffer.from("ffd8ffda0000", "hex"), "image/jpeg")).toBeNull();
    expect(pictureSize(Buffer.from("ffd8ff", "hex"), "image/jpeg")).toBeNull();
    expect(pictureSize(Buffer.from("ffd8ffe00001", "hex"), "image/jpeg")).toBeNull();
    const broken = webp("VP8 ", 10, 10);
    broken[23] = 0;
    expect(pictureSize(broken, "image/webp")).toBeNull();
  });
});
