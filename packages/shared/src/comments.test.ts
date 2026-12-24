import { describe, expect, it } from "vitest";

import { COMMENT_MAX, commentRequestSchema, splitMentions } from "./comments.js";

describe("splitMentions (A11)", () => {
  it("cuts a comment into text and mentions", () => {
    expect(splitMentions("Hallo @Max Steiner, bitte prüfen!", ["Max Steiner"])).toEqual([
      { text: "Hallo ", mention: false },
      { text: "@Max Steiner", mention: true },
      { text: ", bitte prüfen!", mention: false },
    ]);
  });

  it("prefers the longest name and finds every occurrence", () => {
    expect(splitMentions("@Max und @Max Steiner und @Max", ["Max", "Max Steiner"])).toEqual([
      { text: "@Max", mention: true },
      { text: " und ", mention: false },
      { text: "@Max Steiner", mention: true },
      { text: " und ", mention: false },
      { text: "@Max", mention: true },
    ]);
  });

  it("leaves text without known names alone", () => {
    expect(splitMentions("mail@example.com und @Unbekannt", ["Max Steiner"])).toEqual([
      { text: "mail@example.com und @Unbekannt", mention: false },
    ]);
    expect(splitMentions("ohne Namen", [])).toEqual([{ text: "ohne Namen", mention: false }]);
    expect(splitMentions("", ["Max"])).toEqual([]);
  });

  it("treats names with special characters as plain text", () => {
    expect(splitMentions("Danke @A. (B) [C]*", ["A. (B) [C]*"])).toEqual([
      { text: "Danke ", mention: false },
      { text: "@A. (B) [C]*", mention: true },
    ]);
  });
});

describe("commentRequestSchema (A11)", () => {
  it("trims the text and refuses empty or overlong comments", () => {
    expect(commentRequestSchema.parse({ body: "  Passt.  " })).toEqual({ body: "Passt." });
    expect(commentRequestSchema.safeParse({ body: "   " }).success).toBe(false);
    expect(commentRequestSchema.safeParse({ body: "x".repeat(COMMENT_MAX) }).success).toBe(true);
    expect(commentRequestSchema.safeParse({ body: "x".repeat(COMMENT_MAX + 1) }).success).toBe(
      false,
    );
    expect(commentRequestSchema.safeParse({ body: "x", mentionIds: ["kein-uuid"] }).success).toBe(
      false,
    );
    expect(commentRequestSchema.safeParse({ body: "x", author: "y" }).success).toBe(false);
  });
});
