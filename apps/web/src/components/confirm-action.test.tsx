import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import "@/i18n";

import { ConfirmAction } from "./confirm-action";

function setup(pending = false) {
  const onConfirm = vi.fn();
  render(
    <>
      <button type="button">Davor</button>
      <ConfirmAction
        label="Löschen: Team Technik"
        confirmLabel="Wirklich löschen"
        pending={pending}
        onConfirm={onConfirm}
      >
        Löschen
      </ConfirmAction>
    </>,
  );
  return { onConfirm, user: userEvent.setup() };
}

describe("ConfirmAction: two steps that keep the keyboard focus", () => {
  it("asks first and acts only on the confirmation", async () => {
    const { onConfirm, user } = setup();
    await user.click(screen.getByRole("button", { name: "Löschen: Team Technik" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Löschen: Team Technik" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Wirklich löschen" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("moves the focus to the confirmation, so the keyboard can go on", async () => {
    const { onConfirm, user } = setup();
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Löschen: Team Technik" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Wirklich löschen" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("gives the focus back on Abbrechen and on Escape", async () => {
    const { onConfirm, user } = setup();
    await user.click(screen.getByRole("button", { name: "Löschen: Team Technik" }));
    await user.click(screen.getByRole("button", { name: "Abbrechen" }));
    expect(screen.getByRole("button", { name: "Löschen: Team Technik" })).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Wirklich löschen" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Löschen: Team Technik" })).toHaveFocus();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("does not take the focus on the first render", () => {
    setup();
    expect(document.body).toHaveFocus();
  });

  it("cannot be confirmed twice while the action runs", async () => {
    const { onConfirm, user } = setup(true);
    await user.click(screen.getByRole("button", { name: "Löschen: Team Technik" }));
    expect(screen.getByRole("button", { name: "Wirklich löschen" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Wirklich löschen" }));
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
