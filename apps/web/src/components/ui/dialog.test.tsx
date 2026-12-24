import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Dialog, FormDialog } from "./dialog";

describe("the X of a dialog (V73)", () => {
  const onOpenChange = vi.fn();
  beforeEach(() => {
    onOpenChange.mockClear();
  });

  it("closes the dialog", async () => {
    const user = userEvent.setup();
    render(
      <Dialog open onOpenChange={onOpenChange} title="Titel">
        <input aria-label="Feld" />
      </Dialog>,
    );
    await user.click(screen.getByRole("button", { name: "Schließen" }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("leaves the focus to the content", () => {
    render(
      <Dialog open onOpenChange={onOpenChange} title="Titel">
        <input aria-label="Feld" />
      </Dialog>,
    );
    expect(screen.getByRole("textbox", { name: "Feld" })).toHaveFocus();
  });

  it("does not send a form, and waits while the form is on its way", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const form = (pending: boolean) => (
      <FormDialog
        open
        onOpenChange={onOpenChange}
        title="Titel"
        submitLabel="Anlegen"
        onSubmit={onSubmit}
        pending={pending}
      >
        <input aria-label="Feld" />
      </FormDialog>
    );
    const { rerender } = render(form(true));
    await user.click(screen.getByRole("button", { name: "Schließen" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    rerender(form(false));
    await user.click(screen.getByRole("button", { name: "Schließen" }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
