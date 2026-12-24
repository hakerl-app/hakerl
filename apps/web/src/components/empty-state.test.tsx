import { render, screen } from "@testing-library/react";
import { InboxIcon } from "lucide-react";
import { describe, expect, it } from "vitest";

import { EmptyState } from "./empty-state";

describe("the empty state (V44)", () => {
  it("has a symbol in a tinted square, a heading of 16 px, one sentence and the action", () => {
    render(
      <EmptyState
        icon={InboxIcon}
        title="Die Liste ist leer"
        text="Hier landet, was du schnell notierst."
        action={<button type="button">Neue Aufgabe</button>}
      />,
    );
    const heading = screen.getByRole("heading", { level: 2, name: "Die Liste ist leer" });
    expect(heading).toHaveClass("text-md", "font-semibold");
    const block = heading.closest("[data-empty]");
    expect(block).not.toBeNull();
    // On the left, on the axis of the page: nothing is centred.
    expect(block).toHaveClass("items-start");
    expect(block?.className).not.toMatch(/text-center|mx-auto|items-center/);
    // The symbol says nothing to screen readers; the words do.
    const symbol = block?.querySelector("svg")?.parentElement;
    expect(symbol).toHaveAttribute("aria-hidden", "true");
    expect(symbol).toHaveClass(
      "size-10",
      "rounded-lg",
      "bg-secondary",
      "text-secondary-foreground",
    );
    expect(screen.getByText("Hier landet, was du schnell notierst.")).toHaveClass(
      "text-muted-foreground",
    );
    expect(screen.getByRole("button", { name: "Neue Aufgabe" })).toBeInTheDocument();
  });

  it("takes the level of its heading from the place it stands in, and needs neither sentence nor action", () => {
    render(<EmptyState icon={InboxIcon} level={3} title="Noch kein Ordner" />);
    expect(screen.getByRole("heading", { level: 3, name: "Noch kein Ordner" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(document.querySelectorAll("p")).toHaveLength(0);
  });
});
