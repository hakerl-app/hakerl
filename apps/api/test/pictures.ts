// Pictures built byte by byte for the tests of covers (C15): just the header, enough for
// pictureType and pictureSize (src/attachments/image-size.ts).

export function png(width: number, height: number): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    Buffer.from("0000000d", "hex"),
    Buffer.from("IHDR", "latin1"),
    header,
    Buffer.from("0100000000", "hex"),
  ]);
}

/** A JPEG with an APP0 segment first, then a frame header with the given marker (SOF0, SOF2). */
export function jpeg(width: number, height: number, marker = 0xc0): Buffer {
  const app0 = Buffer.concat([Buffer.from("ffe00010", "hex"), Buffer.alloc(14)]);
  const frame = Buffer.alloc(19);
  frame[0] = 0xff;
  frame[1] = marker;
  frame.writeUInt16BE(17, 2);
  frame[4] = 8;
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from("ffd8", "hex"), app0, frame, Buffer.from("ffd9", "hex")]);
}

export function webp(kind: "VP8 " | "VP8L" | "VP8X", width: number, height: number): Buffer {
  const head = Buffer.concat([
    Buffer.from("RIFF", "latin1"),
    Buffer.alloc(4),
    Buffer.from("WEBP", "latin1"),
    Buffer.from(kind, "latin1"),
    Buffer.alloc(4),
  ]);
  const data = Buffer.alloc(14);
  if (kind === "VP8 ") {
    data.set([0x9d, 0x01, 0x2a], 3);
    data.writeUInt16LE(width, 6);
    data.writeUInt16LE(height, 8);
  } else if (kind === "VP8L") {
    data[0] = 0x2f;
    data.writeUInt32LE(((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14), 1);
  } else {
    data.writeUIntLE(width - 1, 4, 3);
    data.writeUIntLE(height - 1, 7, 3);
  }
  return Buffer.concat([head, data]);
}
