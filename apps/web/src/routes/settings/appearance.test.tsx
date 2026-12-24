import { THEME_TEMPLATES } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

const root = document.documentElement;

async function openAppearance() {
  renderApp("/settings");
  await screen.findByRole("heading", { level: 2, name: "Darstellung" });
  return {
    user: userEvent.setup(),
    modes: screen.getByRole("group", { name: "Modus" }),
    templates: screen.getByRole("group", { name: "Farbtemplate" }),
  };
}

describe("Einstellungen → Darstellung (J1, J2)", () => {
  it("offers the mode as a triple choice with System selected by default", async () => {
    const { modes } = await openAppearance();
    const radios = within(modes).getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("value"))).toEqual(["system", "light", "dark"]);
    expect(within(modes).getByRole("radio", { name: "System" })).toBeChecked();
    expect(root).not.toHaveAttribute("data-mode");
  });

  it("applies and stores a mode immediately", async () => {
    const { user, modes } = await openAppearance();

    await user.click(within(modes).getByRole("radio", { name: "Dunkel" }));
    expect(root).toHaveAttribute("data-mode", "dark");
    expect(localStorage.getItem("hakerl.mode")).toBe("dark");

    await user.click(within(modes).getByRole("radio", { name: "Hell" }));
    expect(root).toHaveAttribute("data-mode", "light");

    await user.click(within(modes).getByRole("radio", { name: "System" }));
    expect(root).not.toHaveAttribute("data-mode");
    expect(localStorage.getItem("hakerl.mode")).toBe("system");
  });

  it("shows one tile per template from the token data", async () => {
    const { templates } = await openAppearance();
    const radios = within(templates).getAllByRole("radio");
    expect(radios).toHaveLength(7);
    expect(radios.map((radio) => radio.getAttribute("value"))).toEqual(
      THEME_TEMPLATES.map((template) => template.id),
    );
    // Every tile previews its own colours.
    for (const radio of radios) {
      expect(radio.closest("label")).toHaveAttribute("data-template", radio.getAttribute("value"));
    }
  });

  it("marks the selected template with text, not only with colour", async () => {
    const { user, templates } = await openAppearance();
    expect(within(templates).getByRole("radio", { name: /Stahlblau.*Ausgewählt/ })).toBeChecked();

    await user.click(within(templates).getByRole("radio", { name: /Petrol/ }));
    expect(within(templates).getByRole("radio", { name: /Petrol.*Ausgewählt/ })).toBeChecked();
    expect(within(templates).getAllByText("Ausgewählt")).toHaveLength(1);
    expect(root).toHaveAttribute("data-template", "petrol");
    expect(localStorage.getItem("hakerl.template")).toBe("petrol");
  });

  it("can be operated with the keyboard", async () => {
    const { user, modes } = await openAppearance();
    within(modes).getByRole("radio", { name: "System" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(within(modes).getByRole("radio", { name: "Hell" })).toBeChecked();
    expect(root).toHaveAttribute("data-mode", "light");
  });

  it("stores every change in the user's account", async () => {
    const { calls } = mockApi();
    const { user, modes, templates } = await openAppearance();
    await user.click(within(modes).getByRole("radio", { name: "Dunkel" }));
    await user.click(within(templates).getByRole("radio", { name: /Petrol/ }));
    const saves = calls.filter((call) => call.method === "PATCH" && call.path === "/profile");
    expect(saves.map((call) => call.body)).toEqual([
      { theme: { template: "stahlblau", mode: "dark", background: "waves", blur: "soft" } },
      { theme: { template: "petrol", mode: "dark", background: "waves", blur: "soft" } },
    ]);
  });

  it("offers the pictures behind the pages and stores the choice (V72)", async () => {
    const { calls } = mockApi();
    const { user } = await openAppearance();
    const group = screen.getByRole("group", { name: "Hintergrund" });
    expect(within(group).getAllByRole("radio")).toHaveLength(7);
    expect(within(group).getByRole("radio", { name: /Wellen.*Ausgewählt/ })).toBeChecked();
    expect(document.querySelector("[data-backdrop]")).toHaveAttribute("data-backdrop", "waves");
    await user.click(within(group).getByRole("radio", { name: "Berge" }));
    expect(document.querySelector("[data-backdrop]")).toHaveAttribute("data-backdrop", "mountains");
    await user.click(within(group).getByRole("radio", { name: "Ohne Bild" }));
    expect(document.querySelector("[data-backdrop]")).toBeNull();
    const saves = calls.filter((call) => call.method === "PATCH" && call.path === "/profile");
    expect(saves.map((call) => call.body)).toEqual([
      { theme: { template: "stahlblau", mode: "system", background: "mountains", blur: "soft" } },
      { theme: { template: "stahlblau", mode: "system", background: "none", blur: "soft" } },
    ]);
  });

  it("blurs the picture as chosen, and offers nothing without a picture (V76)", async () => {
    const { calls } = mockApi();
    const { user } = await openAppearance();
    const blur = screen.getByRole("group", { name: "Unschärfe des Hintergrunds" });
    expect(within(blur).getByRole("radio", { name: "Leicht" })).toBeChecked();
    expect(document.querySelector("[data-backdrop]")).toHaveAttribute("data-blur", "soft");
    await user.click(within(blur).getByRole("radio", { name: "Stark" }));
    expect(document.querySelector("[data-backdrop]")).toHaveAttribute("data-blur", "strong");
    const saves = calls.filter((call) => call.method === "PATCH" && call.path === "/profile");
    expect(saves.map((call) => call.body)).toEqual([
      { theme: { template: "stahlblau", mode: "system", background: "waves", blur: "strong" } },
    ]);
    await user.click(screen.getByRole("radio", { name: "Ohne Bild" }));
    expect(screen.queryByRole("group", { name: "Unschärfe des Hintergrunds" })).toBeNull();
  });

  it("says so when saving fails", async () => {
    mockApi({
      handler: (call) =>
        call.path === "/profile"
          ? { status: 500, body: { statusCode: 500, message: "boom" } }
          : undefined,
    });
    const { user, modes } = await openAppearance();
    await user.click(within(modes).getByRole("radio", { name: "Dunkel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Das hat nicht geklappt.");
  });

  it("starts with the appearance stored in the account, whatever the browser remembers", async () => {
    localStorage.setItem("hakerl.template", "graphit");
    localStorage.setItem("hakerl.mode", "light");
    mockApi({
      me: {
        ...TEST_USER,
        theme: { template: "beere", mode: "dark", background: "waves", blur: "soft" },
      },
    });
    const { modes, templates } = await openAppearance();
    expect(within(modes).getByRole("radio", { name: "Dunkel" })).toBeChecked();
    expect(within(templates).getByRole("radio", { name: /Beere/ })).toBeChecked();
    expect(root).toHaveAttribute("data-template", "beere");
    expect(root).toHaveAttribute("data-mode", "dark");
  });

  it("follows a change made in another tab", async () => {
    const { templates } = await openAppearance();
    localStorage.setItem("hakerl.template", "tanne");
    window.dispatchEvent(new StorageEvent("storage", { key: "hakerl.template" }));
    expect(
      await within(templates).findByRole("radio", { name: /Tanne.*Ausgewählt/ }),
    ).toBeChecked();
    // The page root follows in an effect, a moment after the radio buttons.
    await waitFor(() => {
      expect(root).toHaveAttribute("data-template", "tanne");
    });
  });
});
