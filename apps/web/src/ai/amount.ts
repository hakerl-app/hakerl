/**
 * Reads a number typed by a person: "0,10" and "0.10" both mean ten cents. Blanks around it
 * are ignored. Returns null for anything that is no plain number of zero or more.
 */
export function parseAmount(text: string): number | null {
  const plain = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(plain)) return null;
  const value = Number(plain);
  return Number.isFinite(value) ? value : null;
}

/** A number as text for a field, with the decimal sign of the language. */
export function formatAmount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 6 }).format(
    value,
  );
}

/**
 * A small amount of US dollars to the last place the log keeps, e.g. "0,00035 $": the cost
 * of one call is often less than a cent.
 */
export function formatUsdExact(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(value);
}

/**
 * What something has cost: from one dollar on with cents ("3,42 $"), below that to the last
 * place the log keeps, so that a small sum does not read "0,00 $".
 */
export function formatCost(value: number, locale: string): string {
  return value >= 1 ? formatUsd(value, locale) : formatUsdExact(value, locale);
}

/** An amount of US dollars as people write it, e.g. "3,42 $". */
export function formatUsd(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(value);
}
