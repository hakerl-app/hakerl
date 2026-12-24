import {
  cutText,
  IMPORT_TEXT_LIMITS,
  type ImportNote,
  type ImportNoteCode,
  type ImportRefusal,
  LABEL_COLORS,
} from "@hakerl/shared";

/** A file the import cannot take, with the reason the preview names. */
export class ImportRefused extends Error {
  constructor(
    readonly reason: ImportRefusal,
    readonly details: Record<string, number | string> = {},
  ) {
    super(reason);
    this.name = "ImportRefused";
  }
}

/** Counts what was left out or changed while a file was read. */
export class Notes {
  private readonly counts = new Map<ImportNoteCode, number>();

  add(code: ImportNoteCode, count = 1): void {
    if (count <= 0) return;
    this.counts.set(code, (this.counts.get(code) ?? 0) + count);
  }

  /** A text cut to a limit of Hakerl, noted when it had to be cut. */
  cut(value: string, limit: keyof typeof IMPORT_TEXT_LIMITS): string {
    const { text, cut } = cutText(value, IMPORT_TEXT_LIMITS[limit]);
    if (cut) this.add("TEXT_SHORTENED");
    return text;
  }

  /** The first `max` of a list, the rest noted as left out. */
  keep<T>(items: readonly T[], max: number): T[] {
    if (items.length > max) this.add("ITEMS_DROPPED", items.length - max);
    return items.slice(0, max);
  }

  list(): ImportNote[] {
    return [...this.counts.entries()].map(([code, count]) => ({ code, count }));
  }
}

/** A colour of Hakerl for a label without one: always the same for the same name. */
export function colorFor(name: string): string {
  let hash = 0;
  for (const char of name.toLowerCase()) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return LABEL_COLORS[hash % LABEL_COLORS.length] ?? "blau";
}

/** Whitespace folded, ends trimmed: what a cell or a field of a file means. */
export const clean = (value: string | null | undefined) =>
  (value ?? "").replace(/\s+/g, " ").trim();
