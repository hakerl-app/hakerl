import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Einstellungen → Sicherheit, "Kurzbefehl fürs Handy" (H3). What the address does:
// apps/api/test/inbox-share.http.spec.ts; here the section itself.

describe("Einstellungen → Sicherheit → Kurzbefehl fürs Handy (H3)", () => {
  it("says how, shows the address to copy and warns not to hand it on", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    mockApi();
    renderApp("/settings/security");
    const section = within(await screen.findByRole("region", { name: "Kurzbefehl fürs Handy" }));
    expect(section.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Lege oben ein Token „Lesen und schreiben“ für dieses Handy an.",
      "Lege in der App „Kurzbefehle“ einen Kurzbefehl an, der das Geteilte mit dem Token an diese Adresse schickt.",
      "Schalte im Kurzbefehl „Im Share-Sheet anzeigen“ ein.",
    ]);
    const address = `${window.location.origin}/api/inbox/tasks`;
    expect(section.getByText(address)).toBeVisible();
    expect(
      section.getByText(/Gib den Kurzbefehl nie weiter: Das Token steht darin\./),
    ).toBeVisible();
    await user.click(section.getByRole("button", { name: "Kopieren: Adresse" }));
    expect(writeText).toHaveBeenCalledWith(address);
  });
});
