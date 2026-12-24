import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { syncBarColour, toHex } from "./bar-colour";
import { PageEdge } from "./page-edge";

afterEach(() => {
  document.head.replaceChildren();
});

describe("the colour of the system bars (V74)", () => {
  it("reads what the browser computes", () => {
    expect(toHex("rgb(255, 255, 255)")).toBe("#ffffff");
    expect(toHex("rgb(15 18 21)")).toBe("#0f1215");
    expect(toHex("color(srgb 0.965098 0.977647 0.996863)")).toBe("#f6f9fe");
    expect(toHex("color(srgb 1.0002 -0.0001 1e-7)")).toBe("#ff0000");
    expect(toHex("rgba(0, 0, 0, 0)")).toBeNull();
    expect(toHex("")).toBeNull();
  });

  it("gives both modes of the device the colour of the page", () => {
    document.head.innerHTML =
      '<meta name="theme-color" content="#FFFFFF" media="(prefers-color-scheme: light)" />' +
      '<meta name="theme-color" content="#0F1215" media="(prefers-color-scheme: dark)" />';
    const colours = () =>
      [...document.querySelectorAll("meta")].map((meta) => meta.getAttribute("content"));
    syncBarColour();
    expect(colours()).toEqual(["#FFFFFF", "#0F1215"]);

    const { container } = render(<PageEdge />);
    const edge = container.querySelector<HTMLElement>("[data-page-edge]");
    if (!edge) throw new Error("The edge is missing");
    expect(edge).toHaveAttribute("aria-hidden", "true");
    // Before the page: Safari takes the colour of what lies on top there (V77).
    expect(edge).toHaveClass("fixed", "z-30");
    edge.style.backgroundColor = "rgb(246, 249, 254)";
    syncBarColour();
    expect(colours()).toEqual(["#f6f9fe", "#f6f9fe"]);
  });
});
