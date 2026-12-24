/** File size for people: "512 Byte", "340 kB", "2,4 MB" (in the given locale). */
export function formatBytes(bytes: number, locale: string): string {
  const [value, unit, digits] =
    bytes < 1024
      ? [bytes, "byte", 0]
      : bytes < 1024 * 1024
        ? [bytes / 1024, "kilobyte", 0]
        : [bytes / (1024 * 1024), "megabyte", 1];
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: digits,
  }).format(value);
}
