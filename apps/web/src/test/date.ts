import { waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** The open popup of a date field: the one the field itself points at. */
async function popupOf(user: UserEvent, field: HTMLElement): Promise<HTMLElement> {
  if (field.getAttribute("aria-expanded") !== "true") await user.click(field);
  return waitFor(() => {
    const popup = document.getElementById(field.getAttribute("aria-controls") ?? "");
    if (!popup) throw new Error("The popup of the date field is not open");
    return popup;
  });
}

/**
 * Sets the day of a date field (components/ui/date-field.tsx) as a person does: opens it,
 * pages to the month with the keyboard and clicks the day ("YYYY-MM-DD").
 */
export async function setDate(user: UserEvent, field: HTMLElement, day: string): Promise<void> {
  const popup = await popupOf(user, field);
  const shown = within(popup).getByRole("grid").dataset["month"] ?? "";
  const months =
    (Number(day.slice(0, 4)) - Number(shown.slice(0, 4))) * 12 +
    (Number(day.slice(5, 7)) - Number(shown.slice(5, 7)));
  const key = months < 0 ? "PageUp" : "PageDown";
  // The keys go to the day the keyboard stands on.
  if (months !== 0) popup.querySelector<HTMLElement>('[data-date][tabindex="0"]')?.focus();
  const years = Math.trunc(Math.abs(months) / 12);
  if (years > 0) await user.keyboard(`{Shift>}${`{${key}}`.repeat(years)}{/Shift}`);
  if (Math.abs(months) % 12 > 0) await user.keyboard(`{${key}}`.repeat(Math.abs(months) % 12));
  const cell = popup.querySelector<HTMLElement>(`[data-date="${day}"]`);
  if (!cell) throw new Error(`The calendar does not show ${day}`);
  await user.click(cell);
}

/** Sets the time of a date field that offers one; the day must be set already. */
export async function setTime(user: UserEvent, field: HTMLElement, time: string): Promise<void> {
  const popup = await popupOf(user, field);
  const add = within(popup).queryByRole("button", { name: "Uhrzeit hinzufügen" });
  if (add) await user.click(add);
  const input = within(popup).getByLabelText("Uhrzeit");
  await user.clear(input);
  await user.type(input, `${time}{Enter}`);
}

/** Removes the date with "Entfernen". */
export async function clearDate(user: UserEvent, field: HTMLElement): Promise<void> {
  const popup = await popupOf(user, field);
  await user.click(within(popup).getByRole("button", { name: "Entfernen" }));
}
