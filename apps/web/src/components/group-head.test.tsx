import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { GroupHead } from "./group-head";

describe("the heading of a group (V42)", () => {
  it("has one look: the size of the text, semibold, text colour; the number is quiet", () => {
    render(
      <GroupHead count={3} countLabel="3 Aufgaben">
        Heute
      </GroupHead>,
    );
    const heading = screen.getByRole("heading", { level: 2, name: "Heute" });
    expect(heading).toHaveAttribute("data-group-heading");
    expect(heading).toHaveClass("font-semibold", "text-foreground");
    // No size of its own, no title font and no quiet colour.
    expect(heading.className).not.toMatch(/text-(2xs|xs|sm|md|lg|xl|muted)|font-heading/);
    const number = screen.getByText("3 Aufgaben").parentElement;
    expect(number).toHaveClass("text-sm", "text-muted-foreground", "font-normal");
    // Next to the heading, not in its name.
    expect(heading).not.toContainElement(number);
  });

  it("can carry the number and a mark in its name, for sections told apart by them", () => {
    render(
      <GroupHead level={3} count={1} countLabel="1 Aufgabe" countInName mark={<span>Marke</span>}>
        Erledigt
      </GroupHead>,
    );
    expect(
      screen.getByRole("heading", { level: 3, name: "Erledigt 1 Aufgabe Marke" }),
    ).toBeInTheDocument();
  });

  it("puts controls at the end of the line", () => {
    render(<GroupHead end={<button type="button">Mehr</button>}>Ordner</GroupHead>);
    const button = screen.getByRole("button", { name: "Mehr" });
    expect(button.parentElement).toHaveClass("ml-auto");
    expect(screen.getByRole("heading", { name: "Ordner" })).not.toContainElement(button);
  });
});
