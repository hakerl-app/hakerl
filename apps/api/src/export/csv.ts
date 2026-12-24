/**
 * Writes a table as CSV that Excel and LibreOffice open without questions: semicolons
 * between the cells (the list sign of German systems), every line ended with CR LF, UTF-8
 * with a byte order mark in front.
 *
 * A cell is put in quotes when it holds a semicolon, a quote or a line break; quotes inside
 * are doubled. A cell that begins like a formula (=, +, -, @, tab, carriage return) gets an
 * apostrophe in front: a spreadsheet shows it as text and runs nothing (CSV injection).
 */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return `\uFEFF${rows.map((row) => row.map(cell).join(";")).join("\r\n")}\r\n`;
}

function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
