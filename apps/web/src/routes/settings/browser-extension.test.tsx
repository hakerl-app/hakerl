import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Einstellungen → Sicherheit, "Browser-Erweiterung" (F7). The extension itself:
// apps/extension; installing and saving a page: e2e/tests/browser-extension.spec.ts.

describe("Einstellungen → Sicherheit → Browser-Erweiterung (F7)", () => {
  it("offers both files, says how to set it up and gives the address to copy", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    mockApi();
    renderApp("/settings/security");
    const section = within(await screen.findByRole("region", { name: "Browser-Erweiterung" }));

    const chromium = section.getByRole("link", { name: "Für Chrome und Edge herunterladen" });
    expect(chromium).toHaveAttribute("href", "/erweiterung/hakerl-chromium.zip");
    expect(chromium).toHaveAttribute("download");
    const firefox = section.getByRole("link", { name: "Für Firefox herunterladen" });
    expect(firefox).toHaveAttribute("href", "/erweiterung/hakerl-firefox.zip");
    expect(firefox).toHaveAttribute("download");
    expect(section.getByText(/chrome:\/\/extensions/)).toBeVisible();
    expect(section.getByText(/Temporäres Add-on laden/)).toBeVisible();

    expect(
      section
        .getAllByRole("listitem")
        .slice(2)
        .map((item) => item.textContent),
    ).toEqual([
      "Lade die Datei für deinen Browser herunter und installiere sie, wie oben beschrieben.",
      "Lege oben ein Token „Lesen und schreiben“ für diesen Browser an.",
      "Öffne die Einstellungen der Erweiterung und trag diese Adresse und das Token ein.",
    ]);
    expect(section.getByText(window.location.origin)).toBeVisible();
    await user.click(section.getByRole("button", { name: "Kopieren: Adresse von Hakerl" }));
    expect(writeText).toHaveBeenCalledWith(window.location.origin);
    expect(section.getByText(/Alt\+Umschalt\+H/)).toBeVisible();
  });
});
