import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// The information about the own data (I6) under Einstellungen → Sicherheit. What it holds and
// who may fetch it: apps/api/test/data-export.http.spec.ts.

describe("the information about the own data (I6)", () => {
  it("is a download under Sicherheit, after the last sign-ins", async () => {
    mockApi();
    renderApp("/settings/security");
    const section = await screen.findByRole("region", { name: "Auskunft über meine Daten" });
    const link = within(section).getByRole("link", { name: "Auskunft herunterladen" });
    expect(link).toHaveAttribute("href", "/api/me/data-export");
    expect(link).toHaveAttribute("download");
    expect(section).toHaveTextContent("nur die Kennung und die Zeit");
    // The last section of the page.
    const headings = screen.getAllByRole("heading", { level: 3 }).map((node) => node.textContent);
    expect(headings.at(-1)).toBe("Auskunft über meine Daten");
    expect(headings.indexOf("Letzte Anmeldungen")).toBe(headings.length - 2);
  });
});
