import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

describe("app shell", () => {
  it("opens on Mein Tag with sidebar, header and main content", async () => {
    renderApp("/");

    expect(await screen.findByRole("heading", { level: 1, name: "Mein Tag" })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe("Mein Tag – Hakerl");
    });
    // No line above the title (V21): the header says the title and nothing about the path.
    const header = screen.getByRole("banner");
    expect(within(header).queryByText("Ansichten")).not.toBeInTheDocument();
    expect(header.querySelector("h1")?.previousElementSibling).toBeNull();

    const nav = screen.getByRole("navigation", { name: "Hauptmenü" });
    for (const name of ["Mein Tag", "Meine Aufgaben", "Geplant", "Wichtig", "Mir zugewiesen"]) {
      expect(within(nav).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(within(nav).getByRole("link", { name: "Mein Tag" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByRole("link", { name: "Meine Aufgaben" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(
      await screen.findByRole("heading", { name: "Für heute ist nichts geplant" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Zum Inhalt springen" })).toHaveAttribute(
      "href",
      "#main",
    );
  });

  it("moves the focus to the content with the skip link, without touching the address", async () => {
    // An address with "#main" would be a step in the history that the app did not make; the
    // question about unsaved text could not hold back "Zurück" over it (review of phase 5b).
    const user = userEvent.setup();
    const { router } = renderApp("/my-day");
    const before = window.location.hash;
    await user.click(await screen.findByRole("link", { name: "Zum Inhalt springen" }));
    expect(screen.getByRole("main")).toHaveFocus();
    expect(window.location.hash).toBe(before);
    expect(router.state.location.hash).toBe("");
  });

  it("shows no fake data: no counters and no projects", async () => {
    renderApp("/my-day");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    expect(await within(nav).findByText("Noch keine Projekte oder Listen.")).toBeInTheDocument();
    expect(nav).not.toHaveTextContent(/\d/);
  });

  it("shows the signed-in user and signs out", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi();
    renderApp("/my-day");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    expect(within(nav).getByText("Anna Kern")).toBeInTheDocument();
    expect(within(nav).getByText("AK")).toBeInTheDocument();

    // The name opens the menu of the user (V57); "Abmelden" is its last entry.
    const name = within(nav).getByRole("button", { name: "Menü von Anna Kern" });
    await user.click(name);
    let menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Profil", "Einstellungen", "Abmelden"]);
    // Closed with Escape, the keyboard is back on the name.
    await user.keyboard("{Escape}");
    expect(name).toHaveFocus();
    await user.click(name);
    menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitem", { name: "Abmelden" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeInTheDocument();
    expect(calls).toContainEqual({ method: "POST", path: "/auth/logout", body: undefined });
  });

  it("leads from the menu of the user to the profile", async () => {
    const user = userEvent.setup();
    mockApi();
    renderApp("/my-day");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    await user.click(within(nav).getByRole("button", { name: "Menü von Anna Kern" }));
    await user.click(await screen.findByRole("menuitem", { name: "Profil" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Einstellungen" }),
    ).toBeInTheDocument();
  });

  it("offers the new-task action", async () => {
    renderApp("/my-day");
    expect(await screen.findByRole("button", { name: "Neue Aufgabe" })).toBeEnabled();
  });

  it("navigates between views and to the settings", async () => {
    const user = userEvent.setup();
    renderApp("/my-day");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });

    await user.click(within(nav).getByRole("link", { name: "Meine Aufgaben" }));
    expect(screen.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe("Meine Aufgaben – Hakerl");
    });

    await user.click(within(nav).getByRole("link", { name: "Einstellungen" }));
    expect(
      await screen.findByRole("heading", { level: 2, name: "Darstellung" }),
    ).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Einstellungen" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("shows a not-found page inside the shell for unknown paths", async () => {
    renderApp("/gibt-es-nicht");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Seite nicht gefunden" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Zu „Mein Tag“" })).toHaveAttribute("href", "/my-day");
  });

  it("opens the navigation as a dialog on phones and closes it after a choice", async () => {
    const user = userEvent.setup();
    renderApp("/my-day");

    await user.click(await screen.findByRole("button", { name: "Menü öffnen" }));
    const drawer = await screen.findByRole("dialog", { name: "Hauptmenü" });
    expect(within(drawer).getByRole("button", { name: "Menü schließen" })).toBeInTheDocument();

    await user.click(within(drawer).getByRole("link", { name: "Geplant" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Geplant" })).toBeInTheDocument();
  });

  it("closes the drawer with Escape and returns focus to the menu button", async () => {
    const user = userEvent.setup();
    renderApp("/my-day");
    await user.click(await screen.findByRole("button", { name: "Menü öffnen" }));
    await screen.findByRole("dialog", { name: "Hauptmenü" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Menü öffnen" })).toHaveFocus();
  });
});
