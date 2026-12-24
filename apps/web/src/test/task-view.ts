import { fireEvent, screen, waitFor } from "@testing-library/react";

/** The word on the button of a detail that is empty, where it differs from its name. */
const ADD: Record<string, string> = { Labels: "Label", Erinnerungen: "Erinnerung" };

/**
 * The row or the button of a detail in the task view (U1, V32), e.g. "Fälligkeit". A detail
 * that is set is a row named after the detail and its value ("Zuständig: Anna Kern"); an
 * empty one is a button with a plus ("Label hinzufügen"). Due date, priority and customer are
 * the control itself: a date field or a select with the name of the detail.
 */
export function detailRow(name: string): Promise<HTMLElement> {
  return waitFor(() => {
    const direct = screen.queryByRole("combobox", {
      name: name === "Kunde" ? "Kunde der Aufgabe" : name,
    });
    if (direct) return direct;
    const row = screen.queryByRole("button", { name: new RegExp(`^${name}\\s*:`) });
    // What is empty waits behind one button (V69).
    const more = screen.queryByRole("button", { name: "Mehr hinzufügen", expanded: false });
    if (!row && more) fireEvent.click(more);
    return row ?? screen.getByRole("button", { name: `${ADD[name] ?? name} hinzufügen` });
  });
}

/**
 * Opens the popup of a detail and gives it: the people, the labels, the repetition, the
 * reminders, the place ("Projekt"). Due date, start and hard deadline have no popup with a form:
 * their row is the date field; for it the area around the row is given, with the row and what it says after
 * saving.
 */
export async function openDetail(name: string): Promise<HTMLElement> {
  const row = await detailRow(name);
  if (name === "Fälligkeit" || name === "Start" || name === "Harter Termin") {
    const area = row.closest<HTMLElement>("[data-detail]");
    if (!area) throw new Error(`${name} stands in no detail`);
    return area;
  }
  fireEvent.click(row);
  return screen.findByRole("dialog", { name });
}
