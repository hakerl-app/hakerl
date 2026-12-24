import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/**
 * Chooses an entry of a select (components/ui/select.tsx), as a person does: opens it and
 * clicks the row. The entry is given by its value or by the words on its row. Entries that
 * are still on their way from the server are waited for.
 */
export async function choose(
  user: UserEvent,
  select: HTMLElement,
  entry: string | RegExp,
): Promise<void> {
  await user.click(select);
  const list = await screen.findByRole("listbox");
  const row = await waitFor(() => {
    const rows = within(list).queryAllByRole("option");
    const found =
      typeof entry === "string"
        ? (rows.find((candidate) => candidate.dataset["value"] === entry) ??
          rows.find((candidate) => candidate.textContent.trim() === entry))
        : rows.find((candidate) => entry.test(candidate.textContent));
    if (!found) {
      throw new Error(
        `No entry ${String(entry)} among: ${rows.map((candidate) => candidate.textContent).join(", ")}`,
      );
    }
    return found;
  });
  await user.click(row);
}

/** The words on the rows of an open select, in their order. */
export function entriesOf(list: HTMLElement): string[] {
  return within(list)
    .queryAllByRole("option")
    .map((row) => row.textContent.trim());
}

/**
 * What a select offers: opens it, reads the words on its rows and closes it again. With
 * `until`, it first waits for an entry of that name, for lists that come from the server.
 */
export async function offered(
  user: UserEvent,
  select: HTMLElement,
  until?: string,
): Promise<string[]> {
  await user.click(select);
  const list = await screen.findByRole("listbox");
  if (until !== undefined) await within(list).findByRole("option", { name: until });
  const entries = entriesOf(list);
  await user.keyboard("{Escape}");
  return entries;
}
