import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { verifyPassword } from "../src/auth/password.js";
import { ApiError } from "../src/common/api-error.js";
import type { PrismaService } from "../src/database/prisma.service.js";
import { deriveInitials, UsersService } from "../src/users/users.service.js";
import { createTestPrisma, resetDatabase } from "./database.js";

let prisma: PrismaService;
let users: UsersService;

beforeAll(async () => {
  prisma = createTestPrisma();
  await prisma.onModuleInit();
  users = new UsersService(prisma);
});

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.onModuleDestroy();
});

describe("UsersService.create (I1)", () => {
  it("stores a member with a hashed password and sensible defaults", async () => {
    const user = await users.create({
      email: "  Anna.Kern@Example.com ",
      name: " Anna Kern ",
      password: "ein-langes-passwort",
    });

    expect(user).toMatchObject({
      email: "anna.kern@example.com",
      name: "Anna Kern",
      initials: "AK",
      role: "MEMBER",
      mustChangePassword: false,
      disabledAt: null,
      failedLoginCount: 0,
      timezone: "Europe/Vienna",
      themeTemplate: "stahlblau",
      themeMode: "system",
      themeBackground: "waves",
      themeBlur: "soft",
    });
    expect(user.passwordHash).not.toContain("ein-langes-passwort");
    await expect(verifyPassword(user.passwordHash, "ein-langes-passwort")).resolves.toBe(true);
  });

  it("rejects a second account with the same address, whatever the letter case", async () => {
    await users.create({ email: "max@example.com", name: "Max", password: "ein-langes-passwort" });
    await expect(
      users.create({ email: "MAX@example.com", name: "Max 2", password: "ein-langes-passwort" }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(await prisma.user.count()).toBe(1);
  });

  it("enforces the password rule of at least 12 characters (SPEC 4.8)", async () => {
    await expect(
      users.create({ email: "kurz@example.com", name: "Kurz", password: "elf-zeichen" }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      users.create({ email: "lang@example.com", name: "Lang", password: "zwoelf-zeich" }),
    ).resolves.toMatchObject({ email: "lang@example.com" });
  });

  it("rejects invalid addresses and empty names", async () => {
    await expect(
      users.create({ email: "keine-adresse", name: "X", password: "ein-langes-passwort" }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      users.create({ email: "x@example.com", name: "  ", password: "ein-langes-passwort" }),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("finds accounts by address without regard to case", async () => {
    await users.create({
      email: "tb@example.com",
      name: "Tom Berger",
      password: "ein-langes-passwort",
    });
    await expect(users.findByEmail(" TB@Example.com")).resolves.toMatchObject({ initials: "TB" });
    await expect(users.findByEmail("niemand@example.com")).resolves.toBeNull();
  });
});

describe("deriveInitials", () => {
  it.each([
    ["Anna Kern", "AK"],
    ["anna", "AN"],
    ["Max Peter Huber", "MH"],
    ["  Élodie   Durand ", "ÉD"],
    ["X", "X"],
  ])("%s -> %s", (name, initials) => {
    expect(deriveInitials(name)).toBe(initials);
  });
});
