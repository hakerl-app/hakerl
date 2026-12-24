import { ZipError, ZipReader } from "./zip.js";

/**
 * Reads the first sheet of an .xlsx (F3) into rows of cells. No general XML parser: the few
 * elements of a sheet are found by a small scanner, entities other than the five of XML and
 * numeric ones stay as they are, and a file with a DOCTYPE is refused. So no entity of the file
 * is ever expanded or fetched (XXE). Limits keep a crafted file small: each part at most 30 MB
 * unpacked, at most 20,000 rows and 200 columns, a cell at most as long as Excel allows, and
 * all cells of the sheet together at most 32 million characters. Every search runs forward
 * only, so reading takes time in proportion to the file, whatever it holds.
 */
export class XlsxError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "XlsxError";
  }
}

/** A cell: its text, and whether it was a number (a date in Excel is a number of days). */
export interface Cell {
  readonly text: string;
  readonly number: boolean;
}
export type Row = readonly (Cell | undefined)[];

const PART_LIMIT = 30 * 1024 * 1024;
const MAX_ROWS = 20_000;
const MAX_COLUMNS = 200;
/** Excel holds at most so many characters in a cell; a longer text is cut to it. */
export const CELL_TEXT_MAX = 32_767;
/**
 * The texts of all cells of a sheet together. A shared text counts each time a cell uses it,
 * so a small file cannot make the import clean and split the same long text thousands of times.
 */
export const SHEET_TEXT_MAX = 32 * 1024 * 1024;
/** The attributes of one tag; those of a row or a cell take a few dozen characters. */
const TAG_MAX = 4096;

interface Element {
  readonly attributes: string;
  readonly body: string;
}

/**
 * The elements <name …>…</name> and <name …/> of a text, left to right. Each search goes on
 * from where the last one stopped and never back, so the time grows with the length of the text
 * only (a lazy pattern would search to the end again for every unclosed start). An element
 * without its end ends the scan; a tag longer than TAG_MAX makes the sheet unreadable. The
 * elements read here do not nest in themselves.
 */
function* elements(text: string, name: string): Generator<Element> {
  const open = `<${name}`;
  const close = `</${name}>`;
  let at = 0;
  for (;;) {
    const start = text.indexOf(open, at);
    if (start < 0) return;
    const after = start + open.length;
    const next = text.charAt(after);
    if (next === "") return;
    // "<row" is no "<rows", "<t" no "<tableParts".
    if (next !== ">" && next !== "/" && next.trim() !== "") {
      at = after;
      continue;
    }
    const end = text.indexOf(">", after);
    if (end < 0) return;
    if (end - after > TAG_MAX) throw new XlsxError("tag too long");
    if (text.charAt(end - 1) === "/") {
      yield { attributes: text.slice(after, end - 1), body: "" };
      at = end + 1;
      continue;
    }
    const finish = text.indexOf(close, end + 1);
    if (finish < 0) return;
    yield { attributes: text.slice(after, end), body: text.slice(end + 1, finish) };
    at = finish + close.length;
  }
}

/** The first element of a name, or undefined. */
function firstOf(text: string, name: string): Element | undefined {
  for (const element of elements(text, name)) return element;
  return undefined;
}

/** The five entities of XML and numeric references; anything else stays as written. */
export function decodeXml(text: string): string {
  return text.replace(
    /&(lt|gt|amp|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g,
    (whole, name: string) => {
      switch (name) {
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "amp":
          return "&";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          const code = name.startsWith("#x")
            ? Number.parseInt(name.slice(2), 16)
            : Number.parseInt(name.slice(1), 10);
          return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
        }
      }
    },
  );
}

/** The attributes name="value" of a tag, read forward only. */
function attributes(text: string): Map<string, string> {
  const found = new Map<string, string>();
  let at = 0;
  for (;;) {
    const equals = text.indexOf("=", at);
    if (equals < 0) break;
    const open = text.indexOf('"', equals + 1);
    if (open < 0) break;
    const close = text.indexOf('"', open + 1);
    if (close < 0) break;
    // The name is the run of name characters right before "=".
    const before = text.slice(at, equals).trimEnd();
    let begin = before.length;
    while (begin > 0 && /[\w:.-]/.test(before.charAt(begin - 1))) begin--;
    const name = before.slice(begin);
    if (name !== "" && text.slice(equals + 1, open).trim() === "") {
      found.set(name, decodeXml(text.slice(open + 1, close)));
    }
    at = close + 1;
  }
  return found;
}

/** A piece without its phonetic runs (<rPh>), which hold a reading aid, not the text. */
function withoutPhonetics(piece: string): string {
  let plain = "";
  let at = 0;
  for (;;) {
    const start = piece.indexOf("<rPh", at);
    if (start < 0) break;
    const finish = piece.indexOf("</rPh>", start);
    if (finish < 0) break;
    plain += piece.slice(at, start);
    at = finish + "</rPh>".length;
  }
  return plain + piece.slice(at);
}

/** The text of all <t> elements of a piece, cut to the length of a cell. */
function texts(piece: string): string {
  let result = "";
  for (const { body } of elements(withoutPhonetics(piece), "t")) {
    result += decodeXml(body);
    if (result.length > CELL_TEXT_MAX) break;
  }
  return result.slice(0, CELL_TEXT_MAX);
}

function xmlOf(zip: ZipReader, name: string): string | null {
  const data = zip.read(name, PART_LIMIT);
  if (data === null) return null;
  const text = data.toString("utf8");
  if (/<!DOCTYPE/i.test(text)) throw new XlsxError("doctype");
  return text;
}

/** "AB12" → 27 (0-based column); -1 for what is no reference. */
function columnOf(reference: string): number {
  const letters = /^([A-Za-z]{1,3})\d*$/.exec(reference)?.[1];
  if (letters === undefined) return -1;
  let column = 0;
  for (const char of letters.toUpperCase()) column = column * 26 + char.charCodeAt(0) - 64;
  return column - 1;
}

/** Where the first sheet of the workbook lies, e.g. "xl/worksheets/sheet1.xml". */
function firstSheet(zip: ZipReader): string {
  const workbook = xmlOf(zip, "xl/workbook.xml");
  const relations = xmlOf(zip, "xl/_rels/workbook.xml.rels");
  const sheet = workbook ? firstOf(workbook, "sheet") : undefined;
  const id = sheet ? attributes(sheet.attributes).get("r:id") : undefined;
  if (id && relations) {
    for (const relation of elements(relations, "Relationship")) {
      const found = attributes(relation.attributes);
      if (found.get("Id") !== id) continue;
      const target = found.get("Target") ?? "";
      const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      // Only a sheet inside the package: no way out of it with "../".
      if (/^xl\/[\w/.-]+\.xml$/.test(path) && !path.includes("..")) return path;
    }
  }
  return "xl/worksheets/sheet1.xml";
}

/** The rows of the first sheet. Throws XlsxError for anything that is no readable .xlsx. */
export function readFirstSheet(data: Buffer): Row[] {
  let zip: ZipReader;
  try {
    zip = new ZipReader(data);
  } catch (error) {
    throw new XlsxError(error instanceof ZipError ? error.message : "no zip");
  }
  try {
    const shared: string[] = [];
    const strings = xmlOf(zip, "xl/sharedStrings.xml");
    if (strings) {
      for (const item of elements(strings, "si")) shared.push(texts(item.body));
    }
    const sheet = xmlOf(zip, firstSheet(zip));
    if (sheet === null) throw new XlsxError("no sheet");
    const rows: Row[] = [];
    let next = 1;
    let total = 0;
    for (const row of elements(sheet, "row")) {
      const number = Number(attributes(row.attributes).get("r") ?? next);
      if (!Number.isInteger(number) || number < next || number > MAX_ROWS) break;
      // Rows the sheet leaves out are empty rows.
      while (next < number) {
        rows.push([]);
        next++;
      }
      const cells: (Cell | undefined)[] = [];
      let position = 0;
      for (const cell of elements(row.body, "c")) {
        const found = attributes(cell.attributes);
        const reference = found.get("r");
        const column = reference ? columnOf(reference) : position;
        position = column + 1;
        if (column < 0 || column >= MAX_COLUMNS) continue;
        const type = found.get("t") ?? "n";
        const value = firstOf(cell.body, "v")?.body;
        let text: string;
        if (type === "s") text = shared[Number(value)] ?? "";
        else if (type === "inlineStr") text = texts(cell.body);
        else text = decodeXml(value ?? "").slice(0, CELL_TEXT_MAX);
        total += text.length;
        if (total > SHEET_TEXT_MAX) throw new XlsxError("too much text");
        cells[column] = { text, number: type === "n" && value !== undefined && text !== "" };
      }
      rows.push(cells);
      next++;
    }
    return rows;
  } catch (error) {
    if (error instanceof XlsxError) throw error;
    throw new XlsxError(error instanceof ZipError ? error.message : "broken sheet");
  }
}
