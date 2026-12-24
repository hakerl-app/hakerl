import { afterEach, describe, expect, it, vi } from "vitest";

import { giveFocus } from "./give-focus";

afterEach(() => {
  document.body.replaceChildren();
});

describe("giveFocus", () => {
  it("keeps the page where it is when the page itself gets the focus (V81)", () => {
    const main = document.createElement("main");
    main.id = "main";
    main.tabIndex = -1;
    document.body.append(main);
    const focus = vi.spyOn(main, "focus");
    giveFocus(main);
    expect(main).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("brings a control into sight, and does nothing without one", () => {
    const button = document.createElement("button");
    document.body.append(button);
    const focus = vi.spyOn(button, "focus");
    giveFocus(button);
    expect(focus).toHaveBeenCalledWith({ preventScroll: false });
    giveFocus(null);
    expect(button).toHaveFocus();
  });
});
