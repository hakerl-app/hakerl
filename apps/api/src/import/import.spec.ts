import { IMPORT_MAX_TASKS, IMPORT_PER_TASK, importPlanSchema } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { xlsx, zip } from "../../test/import-files.js";

import { ImportRefused } from "./notes.js";
import { dateOf, readPlanner } from "./planner.js";
import { readTrello } from "./trello.js";
import { CELL_TEXT_MAX, readFirstSheet, XlsxError } from "./xlsx.js";

// Reading the files of an import (F3, plan step 10): the .xlsx of Planner
// with an own small reader (no library, no XML parser), and the JSON of a Trello board.

/** Milliseconds a piece of work takes. */
const timed = (work: () => unknown) => {
  const started = performance.now();
  work();
  return performance.now() - started;
};

const refusal = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    if (error instanceof ImportRefused) return error.reason;
    if (error instanceof XlsxError) return `xlsx:${error.message}`;
    throw error;
  }
  return null;
};

describe("the reader of .xlsx files", () => {
  it("reads shared and inline texts, numbers, entities and empty rows", () => {
    const file = zip({
      "xl/sharedStrings.xml":
        "<sst><si><t>Angebot &amp; Vertrag</t></si><si><r><t>Teil </t></r><r><t>zwei</t></r></si></sst>",
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>46371</v></c></row>
        <row r="3"><c r="B3" t="inlineStr"><is><t>&lt;b&gt;&#228;&#x1F680;</t></is></c><c r="A3" t="s"><v>1</v></c></row>
      </sheetData></worksheet>`,
    });
    const rows = readFirstSheet(file);
    expect(rows).toHaveLength(3);
    expect(rows[0]?.[0]).toEqual({ text: "Angebot & Vertrag", number: false });
    expect(rows[0]?.[1]).toBeUndefined();
    expect(rows[0]?.[2]).toEqual({ text: "46371", number: true });
    expect(rows[1]).toEqual([]);
    expect(rows[2]?.[0]?.text).toBe("Teil zwei");
    expect(rows[2]?.[1]?.text).toBe("<b>ä🚀");
  });

  it("refuses what is no .xlsx, a DOCTYPE, and a ZIP bomb", () => {
    expect(refusal(() => readFirstSheet(Buffer.from("kein zip, nur text")))).toMatch(/^xlsx:/);
    expect(refusal(() => readFirstSheet(zip({ "readme.txt": "x" })))).toBe("xlsx:no sheet");
    const entity = zip({
      "xl/worksheets/sheet1.xml":
        '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&e;</t></is></c></row></sheetData></worksheet>',
    });
    expect(refusal(() => readFirstSheet(entity))).toBe("xlsx:doctype");
    // 64 MB of zeros pack to about 60 kB; the reader stops at its limit.
    const bomb = zip({ "xl/worksheets/sheet1.xml": Buffer.alloc(64 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(200_000);
    expect(refusal(() => readFirstSheet(bomb))).toBe("xlsx:entry too large");
    // A header that lies about the size does not help either.
    const liar = Buffer.from(bomb);
    const directory = liar.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    liar.writeUInt32LE(100, directory + 24);
    expect(refusal(() => readFirstSheet(liar))).toBe("xlsx:entry too large");
    // Stored, without packing, works as well.
    const stored = zip(
      {
        "xl/worksheets/sheet1.xml":
          '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>',
      },
      false,
    );
    expect(readFirstSheet(stored)[0]?.[0]?.text).toBe("1");
  });

  it("reads a crafted file in time that grows with its size only", () => {
    const sheet = (body: string) =>
      `<worksheet><sheetData><row r="1">${body}</row></sheetData></worksheet>`;
    const MB = 1024 * 1024;
    // Starts without their ends: a pattern that searches lazily to the end takes hours here.
    const crafted = {
      rows: { "xl/worksheets/sheet1.xml": "<row>".repeat((8 * MB) / 5) },
      cells: { "xl/worksheets/sheet1.xml": sheet("<c>".repeat((8 * MB) / 3)) },
      values: { "xl/worksheets/sheet1.xml": sheet(`<c>${"<v>".repeat((8 * MB) / 3)}</c>`) },
      shared: {
        "xl/sharedStrings.xml": "<si>".repeat((8 * MB) / 4),
        "xl/worksheets/sheet1.xml": sheet('<c t="s"><v>0</v></c>'),
      },
      texts: {
        "xl/sharedStrings.xml": `<si>${"<t>".repeat((8 * MB) / 3)}</si>`,
        "xl/worksheets/sheet1.xml": sheet('<c t="s"><v>0</v></c>'),
      },
      phonetics: {
        "xl/sharedStrings.xml": `<si>${"<rPh>".repeat((8 * MB) / 5)}</si>`,
        "xl/worksheets/sheet1.xml": sheet('<c t="s"><v>0</v></c>'),
      },
      workbook: {
        "xl/workbook.xml": "<sheet".repeat((8 * MB) / 6),
        "xl/worksheets/sheet1.xml": sheet("<c><v>1</v></c>"),
      },
      relations: {
        "xl/workbook.xml": '<sheet r:id="rId1"/>',
        "xl/_rels/workbook.xml.rels": '<Relationship Id="rId1"'.repeat(MB),
        "xl/worksheets/sheet1.xml": sheet("<c><v>1</v></c>"),
      },
      quotes: {
        "xl/worksheets/sheet1.xml": sheet(`<c ${'a="'.repeat(1300)}><v>1</v></c>`.repeat(5000)),
      },
    };
    for (const [name, entries] of Object.entries(crafted)) {
      const file = zip(entries);
      expect(file.length, name).toBeLessThan(10 * MB);
      // Linear, these take well under a second on a fast machine; the lazy patterns took hours.
      const took = timed(() => refusal(() => readFirstSheet(file)));
      expect(took, name).toBeLessThan(10_000);
    }
    // A tag beyond any real one is no sheet.
    const long = zip({ "xl/worksheets/sheet1.xml": `<row r="1" ${"a".repeat(5000)}></row>` });
    expect(refusal(() => readFirstSheet(long))).toBe("xlsx:tag too long");
  }, 120_000);

  it("cuts a cell to the length Excel allows, and refuses a sheet of too much text", () => {
    const long = "a".repeat(CELL_TEXT_MAX + 1000);
    const rows = readFirstSheet(
      zip({
        "xl/sharedStrings.xml": `<sst><si><t>${long}</t></si></sst>`,
        "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>${long}</t></is></c><c r="C1" t="str"><v>${long}</v></c></row></sheetData></worksheet>`,
      }),
    );
    expect(rows[0]?.map((cell) => cell?.text.length)).toEqual([
      CELL_TEXT_MAX,
      CELL_TEXT_MAX,
      CELL_TEXT_MAX,
    ]);
    // One long shared text in many cells: small as a file, but no export of a plan.
    const cells = '<c t="s"><v>0</v></c>'.repeat(100);
    const many = zip({
      "xl/sharedStrings.xml": `<sst><si><t>${"a;".repeat(16_000)}</t></si></sst>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${`<row>${cells}</row>`.repeat(100)}</sheetData></worksheet>`,
    });
    expect(many.length).toBeLessThan(1024 * 1024);
    expect(refusal(() => readFirstSheet(many))).toBe("xlsx:too much text");
  });
});

describe("the export of Planner", () => {
  const GERMAN = [
    "Aufgaben-ID",
    "Aufgabenname",
    "Bucketname",
    "Fortschritt",
    "Priorität",
    "Zugewiesen an",
    "Startdatum",
    "Fälligkeitsdatum",
    "Ist wiederkehrend",
    "Abgeschlossen am",
    "Checklistenelemente",
    "Bezeichnungen",
    "Beschreibung",
  ];

  it("takes buckets, progress, priority, people, checklist, labels and dates (German)", () => {
    const rows = readFirstSheet(
      xlsx([
        ["Planname", "Kunden-Onboarding"],
        ["Exportiert am", "30.11.2026"],
        [],
        GERMAN,
        [
          "1",
          "Vertrag prüfen",
          "Offen",
          "Nicht begonnen",
          "Dringend",
          "Anna Kern; max@example.com",
          "01.12.2026",
          "15.12.2026",
          "Falsch",
          null,
          "Seite 1;Seite 2",
          "Recht;Kunden",
          "Erst lesen,\ndann unterschreiben",
        ],
        [
          "2",
          "Kick-off",
          "Erledigt",
          "Abgeschlossen",
          "Wichtig",
          null,
          null,
          46371,
          "Wahr",
          "02.12.2026",
          "Agenda",
          null,
          null,
        ],
        ["3", "", "Offen", null, null, null, null, null, null, null, null, null, null],
        [
          "4",
          "Ohne Bucket",
          null,
          "In Bearbeitung",
          "Niedrig",
          null,
          "31.12.2026",
          "01.12.2026",
          null,
          null,
          null,
          null,
          null,
        ],
        [],
      ]),
    );
    const plan = readPlanner(rows, "datei");
    expect(importPlanSchema.parse(plan)).toEqual(plan);
    expect(plan.name).toBe("Kunden-Onboarding");
    expect(plan.columns).toEqual(["Offen", "Erledigt", "Aufgaben"]);
    expect(plan.tasks.map((task) => task.title)).toEqual([
      "Vertrag prüfen",
      "Kick-off",
      "Ohne Bucket",
    ]);
    const [first, second, third] = plan.tasks;
    expect(first).toMatchObject({
      column: 0,
      done: false,
      priority: "HIGH",
      starred: true,
      start: "2026-12-01",
      due: { date: "2026-12-15", time: null },
      people: [
        { name: "Anna Kern", email: null },
        { name: null, email: "max@example.com" },
      ],
      subtasks: [
        { title: "Seite 1", done: false },
        { title: "Seite 2", done: false },
      ],
      description: "Erst lesen,\ndann unterschreiben",
    });
    expect(first?.labels.map((label) => label.name)).toEqual(["Recht", "Kunden"]);
    // An Excel number as date: 46371 is 15 December 2026.
    expect(second).toMatchObject({
      column: 1,
      done: true,
      priority: "HIGH",
      starred: false,
      due: { date: "2026-12-15", time: null },
      subtasks: [{ title: "Agenda", done: true }],
    });
    // A start after the due date goes; low priority.
    expect(third).toMatchObject({ column: 2, priority: "LOW", start: null });
    expect(plan.notes).toEqual(
      expect.arrayContaining([
        { code: "RECURRENCE_DROPPED", count: 1 },
        { code: "UNTITLED_SKIPPED", count: 1 },
        { code: "START_AFTER_DUE", count: 1 },
      ]),
    );
  });

  it("reads English headers and dates, and names the plan after the file without a name row", () => {
    const rows = readFirstSheet(
      xlsx([
        ["Task ID", "Task Name", "Bucket Name", "Progress", "Priority", "Due Date", "Labels"],
        ["1", "Ship it", "To do", "Completed", "Medium", "12/24/2026", "Release"],
        ["2", "Later", "To do", "Not started", "", "next week", null],
      ]),
    );
    const plan = readPlanner(rows, "Release-Plan");
    expect(plan.name).toBe("Release-Plan");
    expect(plan.tasks[0]).toMatchObject({
      done: true,
      priority: "MEDIUM",
      due: { date: "2026-12-24", time: null },
    });
    expect(plan.tasks[1]).toMatchObject({ done: false, priority: "NONE", due: null });
    expect(plan.notes).toEqual([{ code: "DATE_UNREADABLE", count: 1 }]);
  });

  it("refuses what is no Planner export, too many tasks, too many buckets, and nothing", () => {
    expect(refusal(() => readPlanner([[{ text: "Name", number: false }]], "x"))).toBe(
      "NOT_PLANNER",
    );
    const header = ["Task Name", "Bucket Name"];
    const many = Array.from({ length: IMPORT_MAX_TASKS + 1 }, (_, n) => [
      `Aufgabe ${String(n)}`,
      "Offen",
    ]);
    expect(refusal(() => readPlanner(readFirstSheet(xlsx([header, ...many])), "x"))).toBe(
      "TOO_MANY_TASKS",
    );
    const buckets = Array.from({ length: 20 }, (_, n) => [
      `Aufgabe ${String(n)}`,
      `Bucket ${String(n)}`,
    ]);
    expect(refusal(() => readPlanner(readFirstSheet(xlsx([header, ...buckets])), "x"))).toBe(
      "TOO_MANY_COLUMNS",
    );
    expect(refusal(() => readPlanner(readFirstSheet(xlsx([header])), "x"))).toBe("NO_TASKS");
  });

  it("cuts texts beyond the limits of Hakerl and says so", () => {
    const plan = readPlanner(
      readFirstSheet(
        xlsx([
          ["Task Name", "Bucket Name"],
          ["x".repeat(400), "b".repeat(80)],
        ]),
      ),
      "x",
    );
    expect(plan.tasks[0]?.title).toHaveLength(300);
    expect(plan.tasks[0]?.title.endsWith("…")).toBe(true);
    expect(plan.columns[0]).toHaveLength(60);
    expect(plan.notes).toEqual([{ code: "TEXT_SHORTENED", count: 2 }]);
  });

  it("takes a text with @ as a name when its address would be too long, also once lowered", () => {
    // "İ" becomes two characters when lowered: 302 characters grow to 602.
    const long = `${"İ".repeat(300)}@x`;
    const plan = readPlanner(
      readFirstSheet(
        xlsx([
          ["Task Name", "Bucket Name", "Assigned To"],
          ["Karte", "Offen", `${long};Max@Example.com`],
        ]),
      ),
      "x",
    );
    expect(importPlanSchema.parse(plan)).toEqual(plan);
    expect(plan.tasks[0]?.people).toEqual([
      { name: long.slice(0, 199) + "…", email: null },
      { name: null, email: "max@example.com" },
    ]);
  });

  it("reads dates in all their forms", () => {
    const cell = (text: string, number = false) => ({ text, number });
    expect(dateOf(cell("2026-12-15"))).toBe("2026-12-15");
    expect(dateOf(cell("15.12.26"))).toBe("2026-12-15");
    expect(dateOf(cell("1/5/2027 10:30 AM"))).toBe("2027-01-05");
    expect(dateOf(cell("46371", true))).toBe("2026-12-15");
    expect(dateOf(cell("46371.75", true))).toBe("2026-12-15");
    expect(dateOf(cell("31.02.2026"))).toBe(false);
    expect(dateOf(cell(""))).toBe(null);
    expect(dateOf(undefined)).toBe(null);
  });
});

describe("the export of Trello", () => {
  const board = {
    name: "Website",
    lists: [
      { id: "l2", name: "Doing", pos: 2 },
      { id: "l1", name: "To do", pos: 1 },
      { id: "l3", name: "Alt", pos: 3, closed: true },
    ],
    labels: [
      { id: "lb1", name: "Design", color: "purple" },
      { id: "lb2", name: "", color: "green_dark" },
      { id: "lb3", name: null, color: null },
    ],
    members: [{ id: "m1", fullName: "Anna Kern", username: "anna" }],
    cards: [
      {
        id: "c1",
        name: "Startseite",
        desc: "Neues Layout",
        idList: "l1",
        pos: 2,
        due: "2026-07-01T07:30:00.000Z",
        start: "2026-06-20T22:30:00.000Z",
        dueComplete: true,
        idLabels: ["lb1", "lb2", "lb3"],
        idMembers: ["m1", "unbekannt"],
        attachments: [
          {
            name: "Entwurf.pdf",
            url: "https://trello.com/1/cards/c1/attachments/a/download/Entwurf.pdf",
            isUpload: true,
          },
          { name: "Figma", url: "https://figma.com/file/x", isUpload: false },
          { name: "Lokal", url: "file:///C:/x", isUpload: false },
        ],
      },
      { id: "c2", name: "Impressum", idList: "l1", pos: 1 },
      { id: "c3", name: "Alt", idList: "l2", closed: true },
      { id: "c4", name: "In alter Liste", idList: "l3" },
      { id: "c5", name: "Kontakt", idList: "l2", pos: 1 },
    ],
    checklists: [
      {
        idCard: "c1",
        pos: 1,
        checkItems: [
          { name: "Farben", state: "complete", pos: 2 },
          { name: "Logo", state: "incomplete", pos: 1 },
        ],
      },
    ],
    actions: [
      {
        type: "commentCard",
        date: "2026-06-02T10:00:00.000Z",
        data: { text: "Zweiter", card: { id: "c1" } },
        memberCreator: { fullName: "Max Steiner" },
      },
      {
        type: "commentCard",
        date: "2026-06-01T10:00:00.000Z",
        data: { text: "Erster", card: { id: "c1" } },
        memberCreator: { fullName: "Anna Kern" },
      },
      { type: "updateCard", date: "2026-06-03T10:00:00.000Z", data: { card: { id: "c1" } } },
    ],
  };

  it("takes lists, cards, checklists, labels, members, comments and links", () => {
    const plan = readTrello(board, "Europe/Vienna", "de");
    expect(importPlanSchema.parse(plan)).toEqual(plan);
    expect(plan.name).toBe("Website");
    expect(plan.columns).toEqual(["To do", "Doing"]);
    expect(plan.tasks.map((task) => [task.title, task.column])).toEqual([
      ["Impressum", 0],
      ["Startseite", 0],
      ["Kontakt", 1],
    ]);
    const card = plan.tasks[1];
    expect(card).toMatchObject({
      description: "Neues Layout",
      done: true,
      // 07:30 UTC is 09:30 in Vienna in summer; the start, 22:30 UTC, is the next day there.
      due: { date: "2026-07-01", time: "09:30" },
      start: "2026-06-21",
      people: [{ name: "Anna Kern", email: null }],
      subtasks: [
        { title: "Logo", done: false },
        { title: "Farben", done: true },
      ],
    });
    // A label without a name is named after its colour.
    expect(card?.labels).toEqual([
      { name: "Design", color: "violett" },
      { name: "Grün", color: "gruen" },
      { name: "Label", color: "blau" },
    ]);
    expect(card?.comments.map((comment) => [comment.author, comment.text])).toEqual([
      ["Anna Kern", "Erster"],
      ["Max Steiner", "Zweiter"],
    ]);
    expect(card?.links.map((link) => link.title)).toEqual(["Entwurf.pdf", "Figma"]);
    expect(plan.notes).toEqual(
      expect.arrayContaining([
        { code: "ARCHIVED_DROPPED", count: 2 },
        { code: "ATTACHMENTS_AS_LINKS", count: 1 },
        { code: "ITEMS_DROPPED", count: 1 },
      ]),
    );
  });

  it("takes blue, green, orange and purple as the colour of the project, and drops red with a note (C15)", () => {
    const colorOf = (background: string | null) =>
      readTrello(
        {
          name: "Farbe",
          prefs: { background },
          lists: [{ id: "a", name: "A" }],
          cards: [{ id: "x", name: "Karte", idList: "a" }],
        },
        "UTC",
        "de",
      );
    expect(colorOf("blue").color).toBe("blau");
    expect(colorOf("green").color).toBe("gruen");
    expect(colorOf("orange").color).toBe("bernstein");
    expect(colorOf("purple").color).toBe("violett");
    expect(colorOf(null).color).toBeNull();
    expect(colorOf(null).notes).toEqual([]);
    for (const background of ["red", "pink", "5f1a2b3c4d5e6f7a8b9c0d1e", "toString"]) {
      const plan = colorOf(background);
      expect(plan.color, background).toBeNull();
      expect(plan.notes).toEqual([{ code: "COLOR_DROPPED", count: 1 }]);
      expect(importPlanSchema.parse(plan)).toEqual(plan);
    }
  });

  it("takes the limit of a list of 1 to 99 along, and drops any other one with a note (C13)", () => {
    const plan = readTrello(
      {
        name: "Mit Grenzen",
        lists: [
          { id: "a", name: "A", softLimit: "3" },
          { id: "b", name: "B", softLimit: 5 },
          { id: "c", name: "C", softLimit: 150 },
          { id: "d", name: "D", softLimit: null },
          { id: "e", name: "E" },
        ],
        cards: [{ id: "x", name: "Karte", idList: "a" }],
      },
      "UTC",
      "de",
    );
    expect(importPlanSchema.parse(plan)).toEqual(plan);
    expect(plan.columnLimits).toEqual([3, 5, null, null, null]);
    expect(plan.notes).toEqual(expect.arrayContaining([{ code: "LIMIT_DROPPED", count: 1 }]));
  });

  it("drops links with too long an address and dates beyond 1900 to 2200", () => {
    const plan = readTrello(
      {
        name: "x",
        lists: [{ id: "l", name: "L" }],
        cards: [
          {
            id: "c",
            name: "Karte",
            idList: "l",
            due: "+010000-01-01T00:00:00.000Z",
            start: "1066-10-14T09:00:00.000Z",
            attachments: [
              { name: "Lang", url: `https://a.example/${"x".repeat(3000)}` },
              { name: "Kurz", url: "https://a.example/kurz" },
            ],
          },
        ],
      },
      "Europe/Vienna",
      "de",
    );
    expect(importPlanSchema.parse(plan)).toEqual(plan);
    expect(plan.tasks[0]).toMatchObject({ due: null, start: null });
    expect(plan.tasks[0]?.links.map((link) => link.title)).toEqual(["Kurz"]);
    expect(plan.notes).toEqual(
      expect.arrayContaining([
        { code: "DATE_UNREADABLE", count: 2 },
        { code: "ITEMS_DROPPED", count: 1 },
      ]),
    );
  });

  it("finds checklists and comments of each card without searching all of them each time", () => {
    // The same checklists and comments with 20 cards and with 2000: searching them for each
    // card would take a hundred times as long; looking up a group takes about as long.
    const board = (count: number) => ({
      name: "Groß",
      lists: [{ id: "l", name: "L" }],
      cards: Array.from({ length: count }, (_, n) => ({
        id: `c${String(n)}`,
        name: `Karte ${String(n)}`,
        idList: "l",
      })),
      checklists: Array.from({ length: 200_000 }, (_, n) => ({
        idCard: n % 2 ? "c1" : "z",
        checkItems: [],
      })),
      actions: Array.from({ length: 200_000 }, (_, n) => ({
        type: n % 2 ? "commentCard" : "x",
        data: { text: "Hallo", card: { id: n % 4 === 1 ? "c2" : "z" } },
      })),
    });
    const [few, many] = [board(20), board(2000)];
    readTrello(few, "UTC", "de");
    const small = timed(() => readTrello(few, "UTC", "de"));
    let plan: ReturnType<typeof readTrello> | undefined;
    const large = timed(() => (plan = readTrello(many, "UTC", "de")));
    expect(plan?.tasks).toHaveLength(2000);
    expect(plan?.tasks[2]?.comments).toHaveLength(IMPORT_PER_TASK.comments);
    expect(large).toBeLessThan(small * 5 + 500);
  }, 120_000);

  it("gives the checklists and comments of a card id once, also when the file repeats it", () => {
    // 20 or 2000 cards with the same id and one big checklist: taking the group again for
    // every card would take a hundred times as long.
    const board = (count: number) => ({
      name: "Doppelt",
      lists: [{ id: "l", name: "L" }],
      cards: Array.from({ length: count }, (_, n) => ({
        id: "x",
        name: `Karte ${String(n)}`,
        idList: "l",
      })),
      checklists: [
        {
          idCard: "x",
          checkItems: Array.from({ length: 250_000 }, (_, n) => ({ name: `P${String(n)}` })),
        },
      ],
      actions: Array.from({ length: 80_000 }, () => ({
        type: "commentCard",
        data: { text: "Hallo", card: { id: "x" } },
      })),
    });
    const [few, many] = [board(20), board(2000)];
    readTrello(few, "UTC", "de");
    const small = timed(() => readTrello(few, "UTC", "de"));
    let plan: ReturnType<typeof readTrello> | undefined;
    const large = timed(() => (plan = readTrello(many, "UTC", "de")));
    expect(plan?.tasks[0]?.subtasks).toHaveLength(IMPORT_PER_TASK.subtasks);
    expect(plan?.tasks[0]?.comments).toHaveLength(IMPORT_PER_TASK.comments);
    expect(
      plan?.tasks.slice(1).every((task) => task.subtasks.length + task.comments.length === 0),
    ).toBe(true);
    expect(large).toBeLessThan(small * 5 + 500);
  }, 120_000);

  it("refuses what is no board, too many lists, and a board without cards", () => {
    expect(refusal(() => readTrello({ name: "x" }, "UTC", "de"))).toBe("NOT_TRELLO");
    expect(refusal(() => readTrello([1, 2, 3], "UTC", "de"))).toBe("NOT_TRELLO");
    const lists = Array.from({ length: 20 }, (_, n) => ({
      id: `l${String(n)}`,
      name: `Liste ${String(n)}`,
    }));
    expect(refusal(() => readTrello({ name: "x", lists, cards: [] }, "UTC", "de"))).toBe(
      "TOO_MANY_COLUMNS",
    );
    expect(
      refusal(() =>
        readTrello({ name: "x", lists: [{ id: "a", name: "A" }], cards: [] }, "UTC", "de"),
      ),
    ).toBe("NO_TASKS");
  });
});
