import { describe, expect, it } from "vitest";

import { cutText } from "./import.js";

describe("cutting texts of an import (F3)", () => {
  it("keeps short texts and cuts long ones to the limit, with an ellipsis", () => {
    expect(cutText("kurz", 10)).toEqual({ text: "kurz", cut: false });
    expect(cutText("x".repeat(11), 10)).toEqual({ text: `${"x".repeat(9)}…`, cut: true });
    expect(cutText("Wort und mehr", 10)).toEqual({ text: "Wort und…", cut: true });
  });

  it("never splits a character beyond the plane of most letters", () => {
    const { text } = cutText(`${"x".repeat(8)}🚀🚀`, 10);
    expect(text.length).toBeLessThanOrEqual(10);
    expect(text).toBe(`${"x".repeat(8)}…`);
    expect(text.isWellFormed()).toBe(true);
  });
});
