import { createServer } from "node:net";

import { MAILBOX_CANNOT_DELETE } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { imapFailure } from "./mail-inbox-fetch.service.js";
import type { MailboxConnection } from "./mail-inbox-settings.service.js";
import {
  drainFolder,
  ImapMailbox,
  imapOptions,
  type MailboxMail,
  MemoryMailbox,
  type OpenFolder,
} from "./mailbox.js";

// The way to the IMAP server (F6): the encryption the admin chose, never silently less, and
// short time limits. No test reaches a real mail server.

const CONNECTION: MailboxConnection = {
  host: "imap.firma.at",
  port: 993,
  security: "TLS",
  user: "aufgaben@firma.at",
  password: "geheim",
  folder: "INBOX",
};

describe("imapOptions", () => {
  it("uses TLS from the start", () => {
    expect(imapOptions(CONNECTION)).toMatchObject({
      host: "imap.firma.at",
      port: 993,
      secure: true,
      doSTARTTLS: false,
      auth: { user: "aufgaben@firma.at", pass: "geheim" },
      logger: false,
    });
  });

  it("requires STARTTLS instead of only trying it", () => {
    expect(imapOptions({ ...CONNECTION, port: 143, security: "STARTTLS" })).toMatchObject({
      secure: false,
      doSTARTTLS: true,
    });
  });

  it("goes without encryption only when told so", () => {
    expect(imapOptions({ ...CONNECTION, port: 143, security: "NONE" })).toMatchObject({
      secure: false,
      doSTARTTLS: false,
    });
  });

  it("gives up after 30 seconds", () => {
    expect(imapOptions(CONNECTION)).toMatchObject({
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: 30_000,
    });
  });
});

/** An open folder in memory; `canDelete` is what the server allows. */
function openFolder(mails: Record<number, string>, readOnly = false) {
  const left = new Map(Object.entries(mails).map(([uid, text]) => [Number(uid), text]));
  const state = { canDelete: true };
  const client = {
    get mailbox() {
      return { exists: left.size, readOnly, uidValidity: 7n };
    },
    fetchAll: () =>
      Promise.resolve([...left].map(([uid, text]) => ({ uid, size: text.length, seq: uid }))),
    fetchOne: (uid: string) => {
      const text = left.get(Number(uid));
      return Promise.resolve(text === undefined ? false : { source: Buffer.from(text) });
    },
    messageDelete: (uid: string) => {
      if (state.canDelete) left.delete(Number(uid));
      return Promise.resolve(state.canDelete);
    },
  } as unknown as OpenFolder;
  return { client, left, state };
}

describe("drainFolder", () => {
  const collect = () => {
    const seen: string[] = [];
    const handle = (mail: MailboxMail) => {
      seen.push(mail?.toString() ?? "too large");
      return Promise.resolve();
    };
    return { seen, handle };
  };

  it("handles the oldest mails and deletes each one", async () => {
    const { client, left } = openFolder({ 3: "a", 5: "b", 9: "c" });
    const { seen, handle } = collect();
    expect(await drainFolder(client, "x", 2, handle, new Set())).toBe(2);
    expect(seen).toEqual(["a", "b"]);
    expect([...left.keys()]).toEqual([9]);
  });

  it("asks an empty folder for nothing", async () => {
    const { client } = openFolder({});
    client.fetchAll = () => Promise.reject(new Error("BAD invalid range"));
    expect(await drainFolder(client, "x", 50, collect().handle, new Set())).toBe(0);
  });

  it("makes no second task of a mail that cannot be deleted", async () => {
    const { client, left, state } = openFolder({ 3: "a", 5: "b" });
    const { seen, handle } = collect();
    const undeleted = new Set<string>();
    state.canDelete = false;
    for (let run = 0; run < 3; run += 1) {
      await expect(drainFolder(client, "x", 50, handle, undeleted)).rejects.toThrow(
        MAILBOX_CANNOT_DELETE,
      );
    }
    expect(seen).toEqual(["a"]);

    state.canDelete = true;
    expect(await drainFolder(client, "x", 50, handle, undeleted)).toBe(1);
    expect(seen).toEqual(["a", "b"]);
    expect(left.size).toBe(0);
    expect(undeleted.size).toBe(0);
  });

  it("touches nothing in a folder that is read-only", async () => {
    const { client } = openFolder({ 3: "a" }, true);
    const { seen, handle } = collect();
    await expect(drainFolder(client, "x", 50, handle, new Set())).rejects.toThrow(
      MAILBOX_CANNOT_DELETE,
    );
    expect(seen).toEqual([]);
  });

  it("skips a mail that somebody else took away", async () => {
    const { client } = openFolder({ 3: "a", 5: "b" });
    const { seen, handle } = collect();
    const fetchOne = client.fetchOne.bind(client);
    client.fetchOne = (uid: string) => (uid === "3" ? Promise.resolve(false) : fetchOne(uid, {}));
    expect(await drainFolder(client, "x", 50, handle, new Set())).toBe(1);
    expect(seen).toEqual(["b"]);
  });

  it("leaves a mail whose handling fails for the next run", async () => {
    const { client, left } = openFolder({ 3: "a" });
    const undeleted = new Set<string>();
    await expect(
      drainFolder(client, "x", 50, () => Promise.reject(new Error("no database")), undeleted),
    ).rejects.toThrow("no database");
    expect(left.size).toBe(1);
    expect(undeleted.size).toBe(0);
  });
});

describe("ImapMailbox", () => {
  it("fails with the words of the network when nobody answers", async () => {
    // A port that was free a moment ago: nobody listens there.
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    await new Promise<void>((resolve) =>
      server.close(() => {
        resolve();
      }),
    );
    const error = await new ImapMailbox()
      .count({ ...CONNECTION, host: "127.0.0.1", port, security: "NONE" })
      .catch((caught: unknown) => caught);
    expect(imapFailure(error)).toMatch(/ECONNREFUSED/);
  });
});

describe("MemoryMailbox", () => {
  it("hands over the oldest mails first and keeps one whose handling fails", async () => {
    const mailbox = new MemoryMailbox();
    mailbox.put(Buffer.from("a"), null, Buffer.from("c"));
    const seen: (string | null)[] = [];
    await expect(
      mailbox.drain(CONNECTION, 10, (mail) => {
        seen.push(mail ? mail.toString() : null);
        return seen.length === 3 ? Promise.reject(new Error("kaputt")) : Promise.resolve();
      }),
    ).rejects.toThrow("kaputt");
    expect(seen).toEqual(["a", null, "c"]);
    expect(mailbox.mails).toHaveLength(1);
  });
});

describe("imapFailure", () => {
  it("prefers the answer of the server", () => {
    const error = Object.assign(new Error("Command failed"), {
      responseText: "Invalid credentials (Failure)",
    });
    expect(imapFailure(error)).toBe("Invalid credentials (Failure)");
    expect(imapFailure(Object.assign(new Error("Timeout"), { code: "ETIMEOUT" }))).toBe(
      "Timeout (ETIMEOUT)",
    );
    expect(imapFailure("weg")).toBe("weg");
  });
});
