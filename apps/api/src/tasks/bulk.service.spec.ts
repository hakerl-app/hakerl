import { describe, expect, it } from "vitest";

import { Prisma } from "../generated/prisma/client.js";
import { gaveUp } from "./bulk.service.js";

// A transaction that Postgres gave up on runs once more (G4): for Prisma's own queries and
// for raw ones such as the locks of the boards.

const known = (code: string, message: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError(message, {
    code,
    clientVersion: "7",
    ...(meta ? { meta } : {}),
  });

describe("a transaction that Postgres gave up on", () => {
  it("is a deadlock or a conflict of serialization, in a model query or a raw one", () => {
    expect(gaveUp(known("P2034", "Transaction failed due to a write conflict or a deadlock"))).toBe(
      true,
    );
    expect(
      gaveUp(known("P2010", "Raw query failed. Code: `40P01`. Message: `deadlock detected`")),
    ).toBe(true);
    expect(gaveUp(known("P2010", "Raw query failed.", { code: "40001" }))).toBe(true);
  });

  it("is nothing else", () => {
    expect(
      gaveUp(known("P2010", "Raw query failed. Code: `23505`. Message: `duplicate key`")),
    ).toBe(false);
    expect(gaveUp(known("P2002", "Unique constraint failed"))).toBe(false);
    expect(gaveUp(new Error("40P01"))).toBe(false);
  });
});
