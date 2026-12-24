import { describe, expect, it } from "vitest";

import { parseQuickEntry, parseTime, type QuickEntryContext } from "./quick-entry.js";

// Quick entry (B4): day, time, #Projekt, @Person and !Priorität in German, by fixed rules.
// Today is Monday, 30 November 2026, 10:00 on the clocks of the user.

const P1 = "018f0000-0000-7000-8000-000000000001";
const P2 = "018f0000-0000-7000-8000-000000000002";
const P3 = "018f0000-0000-7000-8000-000000000003";
const ANNA = "018f0000-0000-7000-8000-000000000011";
const MAX = "018f0000-0000-7000-8000-000000000012";
const LENA = "018f0000-0000-7000-8000-000000000013";

const context: QuickEntryContext = {
  today: "2026-11-30",
  now: "10:00",
  projects: [
    { id: P1, name: "KundeX" },
    { id: P2, name: "Kunden-Onboarding" },
    { id: P3, name: "Website Relaunch" },
  ],
  people: [
    { id: ANNA, name: "Anna Kern" },
    { id: MAX, name: "Max Steiner" },
    { id: LENA, name: "Lena Kerner" },
  ],
};
const read = (text: string, extra: Partial<QuickEntryContext> = {}) =>
  parseQuickEntry(text, { ...context, ...extra });

describe("quick entry (B4)", () => {
  it("reads the example of the specification", () => {
    expect(read("morgen 9 Uhr Angebot schicken #KundeX !hoch")).toMatchObject({
      title: "Angebot schicken",
      due: { date: "2026-12-01", time: "09:00" },
      projectId: P1,
      priority: "HIGH",
      assigneeIds: [],
    });
  });

  it("names where each part stands, so that the interface can show it", () => {
    const { parts } = read("Angebot schicken morgen um 14:30 #kundenonboarding @anna !mittel");
    expect(parts.map((part) => [part.kind, part.text])).toEqual([
      ["day", "morgen"],
      ["time", "um 14:30"],
      ["project", "#kundenonboarding"],
      ["person", "@anna"],
      ["priority", "!mittel"],
    ]);
    const text = "Angebot schicken morgen um 14:30 #kundenonboarding @anna !mittel";
    for (const part of parts) expect(text.slice(part.start, part.end)).toBe(part.text);
  });

  it("knows the days in words", () => {
    const day = (text: string) => read(`Bericht ${text}`).due?.date;
    expect(day("heute")).toBe("2026-11-30");
    expect(day("morgen")).toBe("2026-12-01");
    expect(day("übermorgen")).toBe("2026-12-02");
    // Weekdays: the next one, today does not count (today is a Monday).
    expect(day("Freitag")).toBe("2026-12-04");
    expect(day("am Montag")).toBe("2026-12-07");
    expect(day("bis Mittwoch")).toBe("2026-12-02");
    expect(day("nächsten Dienstag")).toBe("2026-12-01");
    expect(day("diesen Freitag")).toBe("2026-12-04");
    expect(day("übernächsten Freitag")).toBe("2026-12-11");
    expect(day("zum 12.12.")).toBe("2026-12-12");
    // Short names only after "am": "Fr." is also "Frau".
    expect(day("am so")).toBe("2026-12-06");
    expect(day("am Fr.")).toBe("2026-12-04");
    // A weekday of next week.
    expect(day("Dienstag nächste Woche")).toBe("2026-12-08");
    expect(day("nächste Woche Freitag")).toBe("2026-12-11");
    expect(day("kommende Woche")).toBe("2026-12-07");
    expect(day("übernächste Woche")).toBe("2026-12-14");
    // "nächste Woche" is the Monday of next week, as in the date field.
    expect(day("nächste Woche")).toBe("2026-12-07");
    expect(day("in 3 Tagen")).toBe("2026-12-03");
    expect(day("in einer Woche")).toBe("2026-12-07");
    expect(day("in 2 Wochen")).toBe("2026-12-14");
  });

  it("knows dates with and without a year, and moves a past one to next year", () => {
    const day = (text: string) => read(`Rechnung ${text}`).due?.date;
    expect(day("12.12.")).toBe("2026-12-12");
    expect(day("12.12.2027")).toBe("2027-12-12");
    expect(day("1.3.27")).toBe("2027-03-01");
    expect(day("am 12. Dezember")).toBe("2026-12-12");
    expect(day("3. Jan.")).toBe("2027-01-03");
    expect(day("bis zum 15.1.")).toBe("2027-01-15");
    // A day that does not exist is no day.
    expect(day("30.2.")).toBeUndefined();
    expect(read("Rechnung 30.2.").title).toBe("Rechnung 30.2.");
    // 29 February only in a leap year.
    expect(day("29.2.2028")).toBe("2028-02-29");
    // Without a year: the next 29 February there is.
    expect(day("29.2.")).toBe("2028-02-29");
    expect(day("12. Dez. 27")).toBe("2027-12-12");
    // An hour after the month is no year (review): "12. Dezember 15 Uhr".
    expect(read("12. Dezember 15 Uhr Meeting")).toMatchObject({
      title: "Meeting",
      due: { date: "2026-12-12", time: "15:00" },
    });
    expect(read("3. März 10 Uhr Zahnarzt")).toMatchObject({
      title: "Zahnarzt",
      due: { date: "2027-03-03", time: "10:00" },
    });
  });

  it("knows times, and puts a time without a day on today or, past, on tomorrow", () => {
    expect(read("Anruf um 14").due).toEqual({ date: "2026-11-30", time: "14:00" });
    expect(read("Anruf 9:30").due).toEqual({ date: "2026-12-01", time: "09:30" });
    expect(read("Anruf um 14.30 Uhr").due).toEqual({ date: "2026-11-30", time: "14:30" });
    expect(read("Anruf 16uhr").due).toEqual({ date: "2026-11-30", time: "16:00" });
    expect(read("Freitag 8 Uhr Anruf").due).toEqual({ date: "2026-12-04", time: "08:00" });
    // A number alone is no time: "3 Angebote", "Version 2.10".
    expect(read("3 Angebote schreiben").due).toBeNull();
    expect(read("Version 2.10 testen").due).toBeNull();
    expect(read("Anruf um 25 Uhr").due).toBeNull();
    expect(read("Meeting 9 Uhr 30").due).toEqual({ date: "2026-12-01", time: "09:30" });
    expect(read("Meeting 9 Uhr 30").title).toBe("Meeting");
    expect(read("Anruf 16h").due?.time).toBe("16:00");
    expect(read("Anruf bis 15 Uhr").title).toBe("Anruf");
    // A part of the day after a day.
    expect(read("Anruf heute Abend").due).toEqual({ date: "2026-11-30", time: "18:00" });
    expect(read("Anruf morgen früh").due).toEqual({ date: "2026-12-01", time: "08:00" });
    expect(read("Anruf Montag morgen").due).toEqual({ date: "2026-12-07", time: "08:00" });
    // A time typed after the part of the day counts (review); "abends um 7" is 19:00.
    expect(read("heute Abend um 19 Uhr Essen")).toMatchObject({
      title: "Essen",
      due: { date: "2026-11-30", time: "19:00" },
    });
    expect(read("morgen früh um 9 Arzt")).toMatchObject({
      title: "Arzt",
      due: { date: "2026-12-01", time: "09:00" },
    });
    expect(read("Kino heute Abend um 8").due).toEqual({ date: "2026-11-30", time: "20:00" });
    expect(read("Freitag nachmittags um 15:30 Anruf").due).toEqual({
      date: "2026-12-04",
      time: "15:30",
    });
    expect(read("heute Abend um 19 Uhr Essen").parts.map((part) => part.text)).toEqual([
      "heute",
      "Abend um 19 Uhr",
    ]);
    // "um 8.10." at the end of a sentence is a time, not 8 October; past today, so tomorrow.
    expect(read("Treffen um 8.10.")).toMatchObject({
      title: "Treffen",
      due: { date: "2026-12-01", time: "08:10" },
    });
    expect(read("Rechnung bis 8.10.").due).toEqual({ date: "2027-10-08", time: null });
    // Second review: only after "um" is "DD.MM." surely a time.
    expect(read("Urlaub ab morgen bis 23.12.")).toMatchObject({
      title: "Urlaub ab bis 23.12.",
      due: { date: "2026-12-01", time: null },
    });
    expect(read("Lieferung gegen 15.12.").due).toEqual({ date: "2026-12-15", time: null });
    // A time with a colon at the end of a sentence, without "um".
    expect(read("Anruf morgen 9:30.")).toMatchObject({
      title: "Anruf",
      due: { date: "2026-12-01", time: "09:30" },
    });
    // Around noon and late in the evening.
    expect(read("heute Mittag um 1 Essen").due).toEqual({ date: "2026-11-30", time: "13:00" });
    expect(read("heute Abend um 12 Kino")).toMatchObject({
      title: "um 12 Kino",
      due: { date: "2026-11-30", time: "18:00" },
    });
  });

  it("takes no amount for a time: „um 10 Prozent“, „um 2 Tage“, „ab 18“", () => {
    expect(read("Preis um 10 Prozent senken")).toMatchObject({ due: null });
    expect(read("Termin um 2 Tage verschieben")).toMatchObject({ due: null });
    expect(read("Kunden ab 18 prüfen")).toMatchObject({ due: null });
    expect(read("ab 3 Personen bestellen")).toMatchObject({ due: null });
    expect(read("Termin ab 9 Uhr").due?.time).toBe("09:00");
  });

  it("takes no noun or name for a day: „am Morgen“, „Fr. Müller“, „Herrn Freitag“", () => {
    expect(read("am Morgen joggen")).toMatchObject({ due: null, title: "am Morgen joggen" });
    expect(read("jeden Morgen Zeitung lesen")).toMatchObject({ due: null });
    expect(read("Guten Morgen Mail schreiben")).toMatchObject({ due: null });
    expect(read("Fr. Müller anrufen")).toMatchObject({ due: null, title: "Fr. Müller anrufen" });
    expect(read("Termin mit Herrn Freitag")).toMatchObject({ due: null });
    expect(read("Mach es so.")).toMatchObject({ due: null });
  });

  it("reads whole sentences: a dot, a comma or brackets around a part go with it", () => {
    expect(read("Treffen am Freitag.")).toMatchObject({
      title: "Treffen",
      due: { date: "2026-12-04", time: null },
    });
    expect(read("Treffen morgen um 9 Uhr.")).toMatchObject({
      title: "Treffen",
      due: { date: "2026-12-01", time: "09:00" },
    });
    expect(read("morgen um 9. Bericht").due?.time).toBe("09:00");
    expect(read("Angebot morgen, schicken").title).toBe("Angebot schicken");
    expect(read("(bis Freitag) Bericht").title).toBe("Bericht");
    expect(read("Logo #KundeX, bitte").title).toBe("Logo bitte");
    expect(read("Server !hoch!").title).toBe("Server");
    expect(read("Freitag, 4.12. Meeting")).toMatchObject({
      title: "Meeting",
      due: { date: "2026-12-04", time: null },
    });
    expect(read("Freitag, 4.12. Meeting").parts.map((part) => part.text)).toEqual([
      "Freitag, 4.12.",
    ]);
    // Only punctuation left: nothing was understood.
    expect(read("Freitag!")).toMatchObject({ title: "Freitag!", parts: [] });
  });

  it("reads umlauts written in either form, and ß as ss", () => {
    const decomposed = "Bericht übermorgen".normalize("NFD");
    expect(read(decomposed).due?.date).toBe("2026-12-02");
    const people = [
      { id: ANNA, name: "Jörg Müller" },
      { id: MAX, name: "Hans-Peter Groß" },
    ];
    expect(read("Termin @mueller", { people }).assigneeIds).toEqual([ANNA]);
    expect(read("Termin @gross", { people }).assigneeIds).toEqual([MAX]);
    expect(read("Termin @peter", { people }).assigneeIds).toEqual([MAX]);
    expect(read("Logo #strasse", { projects: [{ id: P1, name: "Straße" }] }).projectId).toBe(P1);
  });

  it("finds a project by its name without spaces, or by the one name it begins", () => {
    expect(read("Logo #website").projectId).toBe(P3);
    expect(read("Logo #WebsiteRelaunch").projectId).toBe(P3);
    expect(read("Logo #kunden-onboarding").projectId).toBe(P2);
    // "#kunde" is exactly no name and begins two: it stays in the title.
    expect(read("Logo #kunde")).toMatchObject({ projectId: null, title: "Logo #kunde" });
    expect(read("Logo #shop")).toMatchObject({ projectId: null, title: "Logo #shop" });
    // A name with a space may go on in the next word.
    expect(read("Logo #Website Relaunch")).toMatchObject({ projectId: P3, title: "Logo" });
    // Numbers and single letters name no project: "#2" is a ticket.
    const projects = [
      { id: P1, name: "2027 Budget" },
      { id: P2, name: "Web" },
    ];
    expect(read("Bug #2 fixen", { projects })).toMatchObject({ projectId: null });
    expect(read("Logo #w", { projects })).toMatchObject({ projectId: null });
    expect(read("Logo #web", { projects }).projectId).toBe(P2);
    expect(read("Plan (#KundeX)").projectId).toBe(P1);
  });

  it("finds people by first or last name, and only one each", () => {
    expect(read("Termin @anna @steiner").assigneeIds).toEqual([ANNA, MAX]);
    // "@ker" begins Kern and Kerner: nobody.
    expect(read("Termin @ker")).toMatchObject({ assigneeIds: [], title: "Termin @ker" });
    expect(read("Termin @kerner").assigneeIds).toEqual([LENA]);
    expect(read("Termin @anna @anna").title).toBe("Termin @anna");
    // An exact first or last name wins over a name it begins.
    expect(read("Termin @kern").assigneeIds).toEqual([ANNA]);
    const people = [
      { id: MAX, name: "Max Steiner" },
      { id: LENA, name: "Maximilian Bauer" },
    ];
    expect(read("Termin @max", { people }).assigneeIds).toEqual([MAX]);
  });

  it("knows the priorities in words", () => {
    expect(read("Server !dringend").priority).toBe("HIGH");
    expect(read("Server !wichtig").priority).toBe("HIGH");
    expect(read("Server !niedrig").priority).toBe("LOW");
    expect(read("Server !!!").priority).toBe("HIGH");
    expect(read("Server !super")).toMatchObject({ priority: null, title: "Server !super" });
  });

  it("takes only whole words, and the first day and time", () => {
    expect(read("Montag-Meeting vorbereiten")).toMatchObject({
      due: null,
      title: "Montag-Meeting vorbereiten",
    });
    expect(read("so schnell wie möglich")).toMatchObject({ due: null });
    expect(read("morgen oder Freitag anrufen")).toMatchObject({
      title: "oder Freitag anrufen",
      due: { date: "2026-12-01", time: null },
    });
  });

  it("keeps a turned down time or part of the day turned down when more is typed (review)", () => {
    // "um 19 Uhr" was turned down, then "heute Abend" came before it.
    expect(read("Essen heute Abend um 19 Uhr", { keep: ["um 19 Uhr"] })).toMatchObject({
      title: "Essen um 19 Uhr",
      due: { date: "2026-11-30", time: "18:00" },
    });
    // "Abend" was turned down, then a time came after it.
    expect(read("Essen heute Abend um 19 Uhr", { keep: ["Abend"] })).toMatchObject({
      title: "Essen Abend",
      due: { date: "2026-11-30", time: "19:00" },
    });
  });

  it("leaves turned down parts in the title, all their words", () => {
    expect(read("morgen Angebot #website", { keep: ["morgen"] })).toMatchObject({
      title: "morgen Angebot",
      due: null,
      projectId: P3,
    });
    for (const words of ["am Freitag", "um 9 Uhr", "bis zum 12.12.", "nächsten Dienstag"]) {
      const result = read(`Bericht ${words}`, { keep: [words] });
      expect([words, result.title, result.due]).toEqual([words, `Bericht ${words}`, null]);
    }
  });

  it("understands nothing when nothing would be left of the title", () => {
    expect(read("morgen")).toEqual({
      title: "morgen",
      due: null,
      projectId: null,
      assigneeIds: [],
      priority: null,
      parts: [],
    });
  });

  it("reads a time as people type it", () => {
    expect(parseTime("9")).toBe("09:00");
    expect(parseTime("9:30")).toBe("09:30");
    expect(parseTime("14.30")).toBe("14:30");
    expect(parseTime("1430")).toBe("14:30");
    expect(parseTime("9 Uhr")).toBe("09:00");
    expect(parseTime("24")).toBeNull();
  });
});
