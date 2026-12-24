import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StarIcon } from "lucide-react";
import type { SyntheticEvent } from "react";
import { describe, expect, it, vi } from "vitest";

import { Button } from "./button";

const KINDS = ["primary", "secondary", "plain", "danger", "icon"] as const;
const classesOf = (element: HTMLElement) => element.className.split(/\s+/);

describe("the button (design guide, Gestaltung 2)", () => {
  it.each(KINDS)("as %s has no tinted area at rest: a tint means 'chosen' (V47)", (variant) => {
    render(
      <Button variant={variant} aria-label="Name">
        <StarIcon aria-hidden="true" />
      </Button>,
    );
    // The soft colour may answer the mouse (hover:…), it never is the look at rest.
    expect(classesOf(screen.getByRole("button", { name: "Name" }))).not.toContain("bg-secondary");
  });

  it.each(KINDS)("as %s looks the same when it is switched off (V1)", (variant) => {
    render(
      <Button variant={variant} disabled>
        Speichern
      </Button>,
    );
    const classes = classesOf(screen.getByRole("button", { name: "Speichern" }));
    expect(classes).toEqual(
      expect.arrayContaining([
        "disabled:bg-well",
        "disabled:text-muted-foreground",
        "disabled:inset-ring-0",
      ]),
    );
    // Not half transparent: that reads like "loading".
    expect(classes.some((name) => name.includes("opacity"))).toBe(false);
  });

  it("with a symbol alone has no frame and a quiet colour; chosen it takes the accent (V46)", () => {
    render(
      <Button variant="icon" aria-label="Wichtig" aria-pressed="true">
        <StarIcon aria-hidden="true" />
      </Button>,
    );
    const classes = classesOf(screen.getByRole("button", { name: "Wichtig" }));
    expect(classes).toEqual(
      expect.arrayContaining([
        "text-muted-foreground",
        "hover:bg-well",
        "aria-pressed:text-primary",
      ]),
    );
    expect(classes.some((name) => /^(border|inset-ring|ring)(-|$)/.test(name))).toBe(false);
  });

  it("is as high as every control and reaches 4 px beyond its form above and below (V3)", () => {
    render(<Button>Anlegen</Button>);
    expect(classesOf(screen.getByRole("button", { name: "Anlegen" }))).toEqual(
      expect.arrayContaining(["h-control", "before:absolute", "before:-inset-y-1"]),
    );
  });

  it("takes no click while it works when it is a link in the form of a button, too (review)", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn((event: SyntheticEvent) => {
      event.preventDefault();
    });
    render(
      <Button asChild loading>
        <a href="#weiter" onClick={onClick}>
          Weiter
        </a>
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Weiter" });
    expect(link).toHaveAttribute("aria-disabled", "true");
    expect(link).toHaveAttribute("aria-busy", "true");
    link.focus();
    await user.keyboard("{Enter}");
    await user.click(link);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("takes no second click while it works, by mouse or by keyboard, and keeps the focus", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const onSubmit = vi.fn((event: SyntheticEvent) => {
      event.preventDefault();
    });
    const { rerender } = render(
      <form onSubmit={onSubmit}>
        <input aria-label="Name" />
        <Button type="submit" onClick={onClick}>
          Projekt anlegen
        </Button>
      </form>,
    );
    const button = screen.getByRole("button", { name: "Projekt anlegen" });
    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    rerender(
      <form onSubmit={onSubmit}>
        <input aria-label="Name" />
        <Button type="submit" loading onClick={onClick}>
          Projekt anlegen
        </Button>
      </form>,
    );
    // The words stay; a turning circle says that it works.
    expect(button).toHaveAccessibleName("Projekt anlegen");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
    // Not switched off: the focus stays where it is.
    expect(button).toBeEnabled();
    expect(button).toHaveFocus();
    // Space on the button and Enter in a field of the form do nothing.
    await user.keyboard(" ");
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("textbox", { name: "Name" }));
    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
