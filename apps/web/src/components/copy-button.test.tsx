import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Dialog } from "@/components/ui/dialog";

import { CopyButton } from "./copy-button";

// V15 and the review of step 4: "Kopieren" also works where the clipboard of the browser is
// missing (a plain http address in the internal network), and also inside a dialog.

describe("„Kopieren“", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies through a field inside the dialog when the browser has no clipboard, and keeps the focus", async () => {
    const user = userEvent.setup();
    // No clipboard of the browser, as on a plain http address.
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as unknown as Clipboard);
    let copiedFrom: { inDialog: boolean; value: string } | null = null;
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: vi.fn(() => {
        const field = document.activeElement;
        // The old way copies what is selected in the field that has the focus.
        copiedFrom = {
          inDialog: Boolean(field?.closest('[role="dialog"]')),
          value: field instanceof HTMLTextAreaElement ? field.value : "",
        };
        return true;
      }),
    });
    render(
      <Dialog open onOpenChange={() => undefined} title="Vorläufiges Passwort">
        <CopyButton value="Geheim123456" what="Passwort" />
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog", { name: "Vorläufiges Passwort" });
    const button = within(dialog).getByRole("button", { name: "Kopieren: Passwort" });
    await user.click(button);
    // The field stood inside the dialog (its focus trap lets it have the focus) and held the value.
    expect(copiedFrom).toEqual({ inDialog: true, value: "Geheim123456" });
    await waitFor(() => {
      expect(button).toHaveAccessibleName("Kopiert: Passwort");
    });
    // The helper field is gone, and the focus is back on the button.
    expect(dialog.querySelector("textarea")).toBeNull();
    expect(button).toHaveFocus();
  });
});
