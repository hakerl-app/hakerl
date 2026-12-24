import { readFileSync } from "node:fs";

import { DESCRIPTION_MAX, TASK_TITLE_MAX } from "@hakerl/shared";
import { simpleParser } from "mailparser";
import { describe, expect, it } from "vitest";

import {
  cut,
  descriptionOf,
  isAutomatic,
  isMailbox,
  keysOf,
  personalAddress,
  recipientsOf,
  sendersOf,
  titleOf,
} from "./mail-text.js";

// The plain rules of tasks by e-mail (F6, spec 4.21): subject, text, the personal
// address with its key and which mails count as automatic.

const fixture = (name: string) =>
  readFileSync(new URL(`../../test/fixtures/mail/${name}`, import.meta.url));
const parse = (raw: string | Buffer) => simpleParser(raw, { keepCidLinks: true });
const mail = (headers: readonly string[], body = "Text") =>
  parse([...headers, "Content-Type: text/plain; charset=utf-8", "", body].join("\r\n"));

describe("titleOf", () => {
  it("takes the subject without the prefixes of replies and forwards", () => {
    expect(titleOf("AW: WG: Angebot", "2026-12-18", "de")).toBe("Angebot");
    expect(titleOf("Re: Fwd: RE: Termin", "2026-12-18", "de")).toBe("Termin");
    expect(titleOf("FW: Antw: SV: VS: TR: Rechnung", "2026-12-18", "de")).toBe("Rechnung");
    expect(titleOf("Re[2]: AW (3): Frage", "2026-12-18", "de")).toBe("Frage");
    expect(titleOf("wg:Bericht", "2026-12-18", "de")).toBe("Bericht");
  });

  it("keeps words that only begin like a prefix", () => {
    expect(titleOf("Rechnung Dezember", "2026-12-18", "de")).toBe("Rechnung Dezember");
    expect(titleOf("Antwort fehlt noch", "2026-12-18", "de")).toBe("Antwort fehlt noch");
    expect(titleOf("Wegen Re: nichts", "2026-12-18", "de")).toBe("Wegen Re: nichts");
  });

  it("puts the subject on one line", () => {
    expect(titleOf("  Erste\tZeile\r\n zweite\u0007Zeile ", "2026-12-18", "de")).toBe(
      "Erste Zeile zweite Zeile",
    );
  });

  it("names the day when there is no subject", () => {
    expect(titleOf(undefined, "2026-12-18", "de")).toBe("E-Mail vom 18.12.2026");
    expect(titleOf("   ", "2026-01-05", "de")).toBe("E-Mail vom 05.01.2026");
    expect(titleOf("AW: ", "2026-12-18", "de")).toBe("E-Mail vom 18.12.2026");
  });

  it("cuts a long subject to the length of a title", () => {
    const title = titleOf("x".repeat(400), "2026-12-18", "de");
    expect(title).toHaveLength(TASK_TITLE_MAX);
  });

  it("does not split a character in two", () => {
    const title = titleOf(`${"x".repeat(TASK_TITLE_MAX - 1)}😀`, "2026-12-18", "de");
    expect(title).toBe("x".repeat(TASK_TITLE_MAX - 1));
    expect(cut("ab😀", 3)).toBe("ab");
    expect(cut("ab😀", 4)).toBe("ab😀");
  });
});

describe("descriptionOf", () => {
  it("tidies the line ends and blank lines", () => {
    expect(descriptionOf("Hallo  \r\n\r\n\r\n\r\nWelt\r", [], "de")).toBe("Hallo\n\nWelt");
  });

  it("drops control characters but keeps tabs", () => {
    expect(descriptionOf("a\u0000b\tc\u001bd", [], "de")).toBe("ab\tcd");
  });

  it("names files that were left out at the end", () => {
    expect(descriptionOf("Text", ["setup.exe", "Anhang ohne Namen"], "de")).toBe(
      "Text\n\nNicht übernommene Anhänge: setup.exe, Anhang ohne Namen.",
    );
    expect(descriptionOf("", ["a.exe"], "de")).toBe("Nicht übernommene Anhänge: a.exe.");
  });

  it("lists at most twenty names", () => {
    const names = Array.from({ length: 25 }, (_, index) => `f${String(index)}.exe`);
    expect(descriptionOf("", names, "de")).toMatch(/f19\.exe und 5 weitere\.$/);
  });

  it("stays within the length of a description, note included", () => {
    const long = descriptionOf("y".repeat(30_000), ["a.exe"], "de");
    expect(long.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(long).toMatch(/y…\n\nNicht übernommene Anhänge: a\.exe\.$/);
    expect(descriptionOf("z".repeat(30_000), [], "de").length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });

  it("is empty for a mail without text", () => {
    expect(descriptionOf(undefined, [], "de")).toBe("");
  });
});

describe("addresses", () => {
  it("builds the personal address in lower case", () => {
    expect(personalAddress("Aufgaben@Firma.at", "k3y8x2m4q7ab")).toBe(
      "aufgaben+k3y8x2m4q7ab@firma.at",
    );
  });

  it("finds the keys among the recipients of the mailbox only", () => {
    const recipients = [
      "aufgaben+abc@firma.at",
      "aufgaben@firma.at",
      "aufgaben+def@andere.at",
      "andere+ghi@firma.at",
      "aufgaben+@firma.at",
    ];
    expect(keysOf(recipients, "aufgaben@firma.at")).toEqual(["abc"]);
  });

  it("knows the mailbox with and without a key", () => {
    expect(isMailbox("aufgaben@firma.at", "Aufgaben@firma.at")).toBe(true);
    expect(isMailbox("aufgaben+x@firma.at", "aufgaben@firma.at")).toBe(true);
    expect(isMailbox("aufgaben2@firma.at", "aufgaben@firma.at")).toBe(false);
    expect(isMailbox("aufgaben@firma.com", "aufgaben@firma.at")).toBe(false);
  });

  it("reads the sender in lower case", async () => {
    const parsed = await parse(fixture("outlook-attachments.eml"));
    expect(sendersOf(parsed)).toEqual(["anna@example.com"]);
  });

  it("sees several senders and none", async () => {
    expect(sendersOf(await mail(["From: a@example.com, b@example.com"]))).toHaveLength(2);
    expect(sendersOf(await mail(["To: a@example.com"]))).toEqual([]);
    expect(sendersOf(await mail(["From: undisclosed-recipients:;"]))).toEqual([]);
  });

  it("collects the recipients from To, Cc, Delivered-To and X-Original-To", async () => {
    const parsed = await mail([
      "From: anna@example.com",
      "To: Gruppe: aufgaben+a@firma.at, b@x.at;",
      "Cc: aufgaben+b@firma.at",
      "Delivered-To: aufgaben+c@firma.at",
      "X-Original-To: aufgaben+d@firma.at",
      "Bcc: aufgaben+e@firma.at",
    ]);
    expect(keysOf(recipientsOf(parsed), "aufgaben@firma.at")).toEqual(["a", "b", "c", "d"]);
  });
});

describe("isAutomatic", () => {
  it("passes an ordinary mail", async () => {
    expect(isAutomatic(await parse(fixture("outlook-attachments.eml")))).toBe(false);
    expect(isAutomatic(await mail(["From: a@example.com", "Auto-Submitted: no"]))).toBe(false);
    expect(isAutomatic(await mail(["From: a@example.com", "Precedence: first-class"]))).toBe(false);
  });

  it("knows out-of-office replies, bounces and newsletters", async () => {
    expect(isAutomatic(await parse(fixture("auto-reply.eml")))).toBe(true);
    expect(isAutomatic(await parse(fixture("bounce.eml")))).toBe(true);
    expect(isAutomatic(await parse(fixture("newsletter.eml")))).toBe(true);
  });

  it.each([
    "Auto-Submitted: auto-generated",
    "Auto-Submitted: auto-replied; owner-email=a@example.com",
    "Precedence: bulk",
    "Precedence: JUNK",
    "Precedence: list",
    "Precedence: auto_reply",
    "List-Id: <x.example.com>",
    "List-Unsubscribe: <mailto:off@example.com>",
    "X-Autoreply: yes",
    "X-Autorespond: Abwesend",
  ])("knows %s", async (header) => {
    expect(isAutomatic(await mail(["From: a@example.com", header]))).toBe(true);
  });
});
