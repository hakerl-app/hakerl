import { describe, expect, it, vi } from "vitest";

import { type CliServices, runCli } from "./cli.commands.js";
import { ApiError } from "./common/api-error.js";
import { generateTemporaryPassword } from "./users/temporary-password.js";
import { createUserSchema } from "./users/users.service.js";

function setup(create?: CliServices["users"]["create"]) {
  const out: string[] = [];
  const err: string[] = [];
  const users = {
    create:
      create ??
      vi.fn((input: Parameters<CliServices["users"]["create"]>[0]) => {
        const data = createUserSchema.parse(input);
        return Promise.resolve({ name: data.name, email: data.email });
      }),
  } as unknown as CliServices["users"];
  const twoFactor = {
    resetByEmail: vi.fn((email: string) =>
      Promise.resolve(
        email.toLowerCase() === "max@example.com"
          ? { name: "Max Steiner", email: "max@example.com" }
          : null,
      ),
    ),
  };
  const mailTest = { send: vi.fn((_to: string) => Promise.resolve()) };
  const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) };
  const dataExport = { exportByEmail: vi.fn((_email: string) => Promise.resolve(null)) };
  return { out, err, users, twoFactor, mailTest, dataExport, io };
}

describe("pnpm cli two-factor:reset (for somebody locked out, I4)", () => {
  it("takes the second factor off the account with this address and says what follows", async () => {
    const { out, users, twoFactor, mailTest, dataExport, io } = setup();
    const code = await runCli(
      ["two-factor:reset", "--email", "Max@Example.com"],
      { users, twoFactor, mailTest, dataExport },
      io,
    );
    expect(code).toBe(0);
    expect(twoFactor.resetByEmail).toHaveBeenCalledWith("Max@Example.com");
    expect(out.join("\n")).toContain("Max Steiner <max@example.com>");
    expect(out.join("\n")).toContain("überall abgemeldet");
  });

  it("says so when no account has the address, or the address is missing", async () => {
    const { err, users, twoFactor, mailTest, dataExport, io } = setup();
    expect(
      await runCli(
        ["two-factor:reset", "--email", "niemand@example.com"],
        { users, twoFactor, mailTest, dataExport },
        io,
      ),
    ).toBe(1);
    expect(err.join("\n")).toContain("Kein Konto mit der Adresse niemand@example.com.");
    expect(await runCli(["two-factor:reset"], { users, twoFactor, mailTest, dataExport }, io)).toBe(
      1,
    );
    expect(err.join("\n")).toContain("two-factor:reset braucht --email.");
    expect(twoFactor.resetByEmail).toHaveBeenCalledTimes(1);
  });
});

describe("pnpm cli admin:create (first admin by command)", () => {
  it("creates an administrator with a temporary password that must be changed", async () => {
    const { out, users, twoFactor, mailTest, dataExport, io } = setup();
    const code = await runCli(
      ["admin:create", "--email", "Chef@Example.com", "--name", "Anna Kern"],
      { users, twoFactor, mailTest, dataExport },
      io,
    );

    expect(code).toBe(0);
    expect(users.create).toHaveBeenCalledTimes(1);
    const input = vi.mocked(users.create).mock.calls[0]?.[0];
    expect(input).toMatchObject({
      email: "Chef@Example.com",
      name: "Anna Kern",
      role: "ADMIN",
      mustChangePassword: true,
    });
    expect(out.join("\n")).toContain("Anna Kern <chef@example.com>");
    // The printed password is exactly the one that was stored.
    expect(out.join("\n")).toContain(`Vorläufiges Passwort: ${input?.password}`);
  });

  it("needs both options and explains the usage", async () => {
    const { err, users, twoFactor, mailTest, dataExport, io } = setup();
    expect(
      await runCli(
        ["admin:create", "--email", "chef@example.com"],
        { users, twoFactor, mailTest, dataExport },
        io,
      ),
    ).toBe(1);
    expect(err.join("\n")).toContain("braucht --email und --name");
    expect(err.join("\n")).toContain("Aufruf: pnpm cli");
    expect(users.create).not.toHaveBeenCalled();
  });

  it("reports invalid input without a stack trace", async () => {
    const { err, users, twoFactor, mailTest, dataExport, io } = setup();
    expect(
      await runCli(
        ["admin:create", "--email", "keine-adresse", "--name", "X"],
        { users, twoFactor, mailTest, dataExport },
        io,
      ),
    ).toBe(1);
    expect(err).toEqual(["Die Angabe „E-Mail-Adresse“ ist ungültig."]);
  });

  it("reports an address that is already taken", async () => {
    const { err, users, twoFactor, mailTest, dataExport, io } = setup(() =>
      Promise.reject(
        new ApiError(409, "EMAIL_TAKEN", "A user with this e-mail address already exists"),
      ),
    );
    expect(
      await runCli(
        ["admin:create", "--email", "a@example.com", "--name", "A"],
        { users, twoFactor, mailTest, dataExport },
        io,
      ),
    ).toBe(1);
    expect(err).toEqual(["Es gibt schon ein Konto mit dieser E-Mail-Adresse."]);
  });

  it("rejects unknown commands and unknown options", async () => {
    const first = setup();
    expect(
      await runCli(
        ["users:delete-all"],
        {
          users: first.users,
          twoFactor: first.twoFactor,
          mailTest: first.mailTest,
          dataExport: first.dataExport,
        },
        first.io,
      ),
    ).toBe(1);
    expect(first.err[0]).toBe("Unbekannter Befehl: users:delete-all");

    const second = setup();
    expect(
      await runCli(
        ["admin:create", "--role", "x"],
        {
          users: second.users,
          twoFactor: second.twoFactor,
          mailTest: second.mailTest,
          dataExport: second.dataExport,
        },
        second.io,
      ),
    ).toBe(1);
    expect(second.users.create).not.toHaveBeenCalled();
    expect(second.err[0]).toBe("Unbekannte Option: --role");

    const third = setup();
    expect(
      await runCli(
        [],
        {
          users: third.users,
          twoFactor: third.twoFactor,
          mailTest: third.mailTest,
          dataExport: third.dataExport,
        },
        third.io,
      ),
    ).toBe(1);
    expect(third.err[0]).toBe("Kein Befehl angegeben.");
  });
});

describe("generateTemporaryPassword", () => {
  it("is long enough for the password rule, random and free of look-alike characters", () => {
    const passwords = new Set(Array.from({ length: 50 }, generateTemporaryPassword));
    expect(passwords.size).toBe(50);
    for (const password of passwords) {
      expect(password).toMatch(/^[A-HJ-NP-Za-km-z2-9]{20}$/);
    }
  });
});

describe("pnpm cli mail:test (D4)", () => {
  it("sends a test mail to the address and says so", async () => {
    const { out, users, twoFactor, mailTest, dataExport, io } = setup();
    expect(
      await runCli(
        ["mail:test", "chef@example.com"],
        { users, twoFactor, mailTest, dataExport },
        io,
      ),
    ).toBe(0);
    // From the command line no admin is counted against the limit.
    expect(mailTest.send).toHaveBeenCalledWith("chef@example.com");
    expect(out.join("\n")).toContain("Test-E-Mail an chef@example.com gesendet.");
  });

  it("needs exactly one valid address", async () => {
    const { err, users, twoFactor, mailTest, dataExport, io } = setup();
    for (const args of [
      ["mail:test"],
      ["mail:test", "keine-adresse"],
      ["mail:test", "a@b.at", "c@d.at"],
    ]) {
      expect(await runCli(args, { users, twoFactor, mailTest, dataExport }, io)).toBe(1);
    }
    expect(err.join("\n")).toContain("mail:test braucht genau eine gültige E-Mail-Adresse.");
    expect(mailTest.send).not.toHaveBeenCalled();
  });

  it("says in words why the mail did not go out", async () => {
    const { err, users, twoFactor, mailTest, dataExport, io } = setup();
    mailTest.send.mockRejectedValueOnce(
      new ApiError(502, "MAIL_TEST_FAILED", "The test mail did not go out", { reason: "SMTP 535" }),
    );
    expect(
      await runCli(
        ["mail:test", "chef@example.com"],
        { users, twoFactor, mailTest, dataExport },
        io,
      ),
    ).toBe(1);
    expect(err.join("\n")).toContain("Die Test-E-Mail ging nicht hinaus (SMTP 535).");
    mailTest.send.mockRejectedValueOnce(new ApiError(409, "MAIL_NOT_SET_UP", "No mail server"));
    expect(
      await runCli(
        ["mail:test", "chef@example.com"],
        { users, twoFactor, mailTest, dataExport },
        io,
      ),
    ).toBe(1);
    expect(err.join("\n")).toContain("Es ist noch kein E-Mail-Server eingerichtet.");
  });
});
